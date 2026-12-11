import type {
  QuickJSContext,
  QuickJSDeferredPromise,
  QuickJSHandle,
  QuickJSWASMModule,
} from "quickjs-emscripten";
import { truncateText } from "../../internal/truncate";
import type {
  CodeModeBinding,
  CodeModeExecutionRequest,
  CodeModeExecutionResult,
  CodeModeExecutor,
  CodeModeLogEntry,
  CodeModeLogLevel,
} from "./types";

const DEFAULT_MEMORY_LIMIT_BYTES = 32 * 1024 * 1024;
const DEFAULT_MAX_STACK_SIZE_BYTES = 256 * 1024;
const MAX_SERIALIZE_DEPTH = 64;

export type QuickJsExecutorOptions = Readonly<{
  memoryLimitBytes?: number | undefined;
  maxStackSizeBytes?: number | undefined;
  isolatePerExecution?: boolean | undefined;
  module?: QuickJSWASMModule | undefined;
}>;

type QuickJsModulePackage = typeof import("quickjs-emscripten");

type BindingDescriptor = Readonly<{
  id: string;
  root: "mcp" | "tools";
  namespace?: string | undefined;
  methodName: string;
}>;

export function quickJsExecutor(options: QuickJsExecutorOptions = {}): CodeModeExecutor {
  const memoryLimitBytes = options.memoryLimitBytes ?? DEFAULT_MEMORY_LIMIT_BYTES;
  const maxStackSizeBytes = options.maxStackSizeBytes ?? DEFAULT_MAX_STACK_SIZE_BYTES;
  const isolatePerExecution = options.isolatePerExecution ?? false;

  if (!Number.isSafeInteger(memoryLimitBytes) || memoryLimitBytes <= 0) {
    throw new RangeError("quickJsExecutor memoryLimitBytes must be a positive safe integer.");
  }

  if (!Number.isSafeInteger(maxStackSizeBytes) || maxStackSizeBytes <= 0) {
    throw new RangeError("quickJsExecutor maxStackSizeBytes must be a positive safe integer.");
  }

  return {
    async execute(request: CodeModeExecutionRequest): Promise<CodeModeExecutionResult> {
      const startedAt = Date.now();
      const logs: CodeModeLogEntry[] = [];

      if (request.abortSignal?.aborted) {
        return {
          ok: false,
          error: "Execution aborted.",
          logs,
          durationMs: Date.now() - startedAt,
        };
      }

      const wasmModule = await resolveQuickJsModule(options.module, isolatePerExecution);
      const runtime = wasmModule.newRuntime();
      runtime.setMemoryLimit(memoryLimitBytes);
      runtime.setMaxStackSize(maxStackSizeBytes);

      const deadline = Date.now() + request.timeoutMs;
      let timedOut = false;
      let aborted = false;
      let trapped = false;
      let fatalBridgeError: string | undefined;

      runtime.setInterruptHandler(() => {
        if (request.abortSignal?.aborted) {
          aborted = true;
          return true;
        }

        if (Date.now() >= deadline) {
          timedOut = true;
          return true;
        }

        return false;
      });

      const vm = runtime.newContext();
      const activeDeferreds = new Set<QuickJSDeferredPromise>();
      let disposed = false;
      let inFlightHostCalls = 0;
      let wakeWaiter: (() => void) | undefined;

      const wake = () => {
        const current = wakeWaiter;
        wakeWaiter = undefined;
        current?.();
      };

      const onAbort = () => {
        aborted = true;
        wake();
      };

      request.abortSignal?.addEventListener("abort", onAbort, { once: true });

      const handlesToDispose: QuickJSHandle[] = [];

      try {
        const logFn = vm.newFunction("__anviaLog", (levelHandle, msgHandle) => {
          if (logs.length >= request.maxLogs) {
            return;
          }

          const rawLevel = vm.getString(levelHandle);
          const level: CodeModeLogLevel = isLogLevel(rawLevel) ? rawLevel : "log";
          const rawMessage = vm.getString(msgHandle);
          const clipped = truncateText(rawMessage, request.maxLogChars).text;
          logs.push({ level, message: clipped });
        });
        handlesToDispose.push(logFn);
        vm.setProp(vm.global, "__anviaLog", logFn);

        const callFn = vm.newFunction("__anviaCall", (idHandle, argsJsonHandle) => {
          const bindingId = vm.getString(idHandle);
          const argsJson = vm.getString(argsJsonHandle);
          const deferred = vm.newPromise();
          activeDeferreds.add(deferred);
          inFlightHostCalls += 1;

          void (async () => {
            let envelope: string;

            try {
              const parsedArgs: unknown = argsJson.length === 0 ? {} : JSON.parse(argsJson);
              const result = await request.invokeTool(bindingId, parsedArgs);
              envelope = JSON.stringify({
                ok: true,
                value: result === undefined ? null : result,
              });
            } catch (error) {
              envelope = JSON.stringify({
                ok: false,
                error: formatHostError(error),
              });
            } finally {
              inFlightHostCalls -= 1;
            }

            if (disposed || !vm.alive || !activeDeferreds.has(deferred)) {
              wake();
              return;
            }

            activeDeferreds.delete(deferred);

            try {
              const payloadHandle = vm.newString(envelope);

              try {
                deferred.resolve(payloadHandle);
              } finally {
                payloadHandle.dispose();
              }
            } catch (bridgeError) {
              fatalBridgeError ??= formatHostError(bridgeError);
            } finally {
              if (deferred.alive) {
                deferred.dispose();
              }

              wake();
            }
          })();

          return deferred.handle;
        });
        handlesToDispose.push(callFn);
        vm.setProp(vm.global, "__anviaCall", callFn);

        const descriptors: BindingDescriptor[] = request.bindings.map(toDescriptor);
        const bootstrapResult = vm.evalCode(
          buildBootstrapSource(descriptors),
          "anvia-codemode-bootstrap.js",
        );

        if (bootstrapResult.error) {
          const errDump = dumpAndDispose(vm, bootstrapResult.error);
          return buildFailureResult(errDump, {
            timedOut,
            aborted,
            timeoutMs: request.timeoutMs,
            logs,
            startedAt,
          });
        }

        const runnerFn = bootstrapResult.value;
        handlesToDispose.push(runnerFn);

        const codeHandle = vm.newString(request.code);
        handlesToDispose.push(codeHandle);

        const callResult = vm.callFunction(runnerFn, vm.undefined, codeHandle);

        if (callResult.error) {
          const errDump = dumpAndDispose(vm, callResult.error);
          return buildFailureResult(errDump, {
            timedOut,
            aborted,
            timeoutMs: request.timeoutMs,
            logs,
            startedAt,
          });
        }

        const promiseHandle = callResult.value;
        handlesToDispose.push(promiseHandle);

        while (true) {
          if (fatalBridgeError !== undefined) {
            return {
              ok: false,
              error: fatalBridgeError,
              logs,
              durationMs: Date.now() - startedAt,
            };
          }

          const jobsResult = runtime.executePendingJobs(-1);

          if (jobsResult.error) {
            const errDump = dumpAndDispose(vm, jobsResult.error);
            return buildFailureResult(errDump, {
              timedOut,
              aborted,
              timeoutMs: request.timeoutMs,
              logs,
              startedAt,
            });
          }

          if (aborted || request.abortSignal?.aborted) {
            return {
              ok: false,
              error: "Execution aborted.",
              logs,
              durationMs: Date.now() - startedAt,
            };
          }

          if (timedOut || Date.now() >= deadline) {
            return {
              ok: false,
              error: `Execution timed out after ${request.timeoutMs}ms.`,
              timedOut: true,
              logs,
              durationMs: Date.now() - startedAt,
            };
          }

          const state = vm.getPromiseState(promiseHandle);

          if (state.type === "fulfilled") {
            try {
              const envelopeText = vm.getString(state.value);
              return parseRunnerEnvelope(envelopeText, logs, startedAt);
            } finally {
              if (state.value.alive) {
                state.value.dispose();
              }
            }
          }

          if (state.type === "rejected") {
            const errDump = dumpAndDispose(vm, state.error);
            return buildFailureResult(errDump, {
              timedOut,
              aborted,
              timeoutMs: request.timeoutMs,
              logs,
              startedAt,
            });
          }

          if (inFlightHostCalls === 0 && !runtime.hasPendingJob()) {
            return {
              ok: false,
              error:
                "Script returned an unresolved promise with no pending tool calls. Ensure all awaited promises settle.",
              logs,
              durationMs: Date.now() - startedAt,
            };
          }

          const remainingMs = Math.max(1, deadline - Date.now());
          await waitForSignalOrTimeout(remainingMs, (resolve) => {
            wakeWaiter = resolve;
          });
        }
      } catch (error) {
        trapped = true;
        return {
          ok: false,
          error: formatHostError(error),
          logs,
          durationMs: Date.now() - startedAt,
        };
      } finally {
        disposed = true;
        request.abortSignal?.removeEventListener("abort", onAbort);
        wake();

        if (!trapped) {
          if (runtime.alive) {
            runtime.removeInterruptHandler();
          }

          for (const deferred of activeDeferreds) {
            if (deferred.alive) {
              deferred.dispose();
            }
          }

          activeDeferreds.clear();

          for (let index = handlesToDispose.length - 1; index >= 0; index -= 1) {
            const handle = handlesToDispose[index];

            if (handle !== undefined && handle.alive) {
              handle.dispose();
            }
          }

          if (vm.alive) {
            vm.dispose();
          }

          if (runtime.alive) {
            runtime.dispose();
          }
        } else {
          activeDeferreds.clear();
        }
      }
    },
  };
}

function dumpAndDispose(vm: QuickJSContext, handle: QuickJSHandle): unknown {
  try {
    return vm.dump(handle);
  } finally {
    if (handle.alive) {
      handle.dispose();
    }
  }
}

async function resolveQuickJsModule(
  injected: QuickJSWASMModule | undefined,
  isolatePerExecution: boolean,
): Promise<QuickJSWASMModule> {
  if (injected !== undefined) {
    return injected;
  }

  let pkg: QuickJsModulePackage;

  try {
    pkg = await import("quickjs-emscripten");
  } catch (error) {
    throw new Error(
      'Failed to load optional peer dependency "quickjs-emscripten". Install it (for example `pnpm add quickjs-emscripten`) to use quickJsExecutor().',
      { cause: error },
    );
  }

  if (isolatePerExecution) {
    return pkg.newQuickJSWASMModule();
  }

  return pkg.getQuickJS();
}

function buildFailureResult(
  errDump: unknown,
  context: {
    timedOut: boolean;
    aborted: boolean;
    timeoutMs: number;
    logs: readonly CodeModeLogEntry[];
    startedAt: number;
  },
): CodeModeExecutionResult {
  const result: {
    ok: false;
    error: string;
    timedOut?: boolean;
    logs: readonly CodeModeLogEntry[];
    durationMs: number;
  } = {
    ok: false,
    error: formatQuickJsError(errDump, {
      timedOut: context.timedOut,
      aborted: context.aborted,
      timeoutMs: context.timeoutMs,
    }),
    logs: context.logs,
    durationMs: Date.now() - context.startedAt,
  };

  if (context.timedOut) {
    result.timedOut = true;
  }

  return result;
}

function toDescriptor(binding: CodeModeBinding): BindingDescriptor {
  const descriptor: {
    id: string;
    root: "mcp" | "tools";
    namespace?: string;
    methodName: string;
  } = {
    id: binding.id,
    root: binding.root,
    methodName: binding.methodName,
  };

  if (binding.namespace !== undefined) {
    descriptor.namespace = binding.namespace;
  }

  return descriptor;
}

function buildBootstrapSource(descriptors: readonly BindingDescriptor[]): string {
  const descriptorsJson = JSON.stringify(descriptors);
  return `(() => {
  const rawCall = globalThis.__anviaCall;
  const rawLog = globalThis.__anviaLog;
  delete globalThis.__anviaCall;
  delete globalThis.__anviaLog;

  const jsonStringify = JSON.stringify;
  const jsonParse = JSON.parse;
  const NativeError = Error;
  const NativeDate = Date;
  const dateToISOString = Date.prototype.toISOString;
  const NativeSet = Set;
  const setHas = Set.prototype.has;
  const setAdd = Set.prototype.add;
  const setDelete = Set.prototype.delete;
  const freeze = Object.freeze;
  const createNull = Object.create;
  const objectKeys = Object.keys;
  const defineProp = Object.defineProperty;
  const isArray = Array.isArray;
  const isFiniteNum = Number.isFinite;
  const toStr = String;
  const strTrimEnd = String.prototype.trimEnd;
  const strStartsWith = String.prototype.startsWith;
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const MAX_DEPTH = ${MAX_SERIALIZE_DEPTH};

  const readErrorFields = (err) => {
    let name = "Error";
    let message = "";
    let stack = "";
    try {
      if (typeof err.name === "string" && err.name.length > 0) name = err.name;
    } catch {}
    try {
      if (typeof err.message === "string") message = err.message;
    } catch {}
    try {
      if (typeof err.stack === "string") stack = strTrimEnd.call(err.stack);
    } catch {}
    return { name, message, stack };
  };

  const normalizeValue = (value, ancestors, depth) => {
    if (value === null || value === undefined) return null;
    const t = typeof value;
    if (t === "boolean" || t === "string") return value;
    if (t === "number") return isFiniteNum(value) ? value : toStr(value);
    if (t === "bigint") return toStr(value);
    if (t === "function" || t === "symbol") return toStr(value);
    if (value instanceof NativeError) {
      const fields = readErrorFields(value);
      const errObj = createNull(null);
      errObj.name = fields.name;
      errObj.message = fields.message;
      return errObj;
    }
    if (value instanceof NativeDate) {
      try {
        return dateToISOString.call(value);
      } catch {
        return "Invalid Date";
      }
    }
    if (depth >= MAX_DEPTH) return "[MaxDepth]";
    if (setHas.call(ancestors, value)) return "[Circular]";
    setAdd.call(ancestors, value);
    try {
      if (isArray(value)) {
        const arr = [];
        defineProp(arr, "toJSON", { value: undefined });
        for (let i = 0; i < value.length; i += 1) {
          arr[i] = normalizeValue(value[i], ancestors, depth + 1);
        }
        return arr;
      }
      const out = createNull(null);
      const keys = objectKeys(value);
      for (let i = 0; i < keys.length; i += 1) {
        const key = keys[i];
        const entry = value[key];
        if (entry === undefined) continue;
        defineProp(out, key, {
          value: normalizeValue(entry, ancestors, depth + 1),
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
      return out;
    } finally {
      setDelete.call(ancestors, value);
    }
  };

  const safeSerialize = (value) => {
    const normalized = normalizeValue(value, new NativeSet(), 0);
    return jsonStringify(normalized);
  };

  const formatError = (err) => {
    if (err instanceof NativeError) {
      const fields = readErrorFields(err);
      const header = fields.message ? fields.name + ": " + fields.message : fields.name;
      if (fields.stack.length === 0) return header;
      return strStartsWith.call(fields.stack, header) ? fields.stack : header + "\\n" + fields.stack;
    }
    if (typeof err === "string") return err;
    try {
      return safeSerialize(err) || toStr(err);
    } catch {
      try {
        return toStr(err);
      } catch {
        return "Unknown error";
      }
    }
  };

  const formatArg = (arg) => {
    if (typeof arg === "string") return arg;
    if (arg instanceof NativeError) return formatError(arg);
    if (arg === undefined) return "undefined";
    try {
      const text = safeSerialize(arg);
      return text === undefined ? toStr(arg) : text;
    } catch {
      try {
        return toStr(arg);
      } catch {
        return "[Unprintable]";
      }
    }
  };

  const emitLog = (level) => (...args) => {
    let message = "";
    for (let i = 0; i < args.length; i += 1) {
      if (i > 0) message += " ";
      message += formatArg(args[i]);
    }
    rawLog(level, message);
  };

  const consoleObj = createNull(null);
  consoleObj.log = emitLog("log");
  consoleObj.info = emitLog("info");
  consoleObj.warn = emitLog("warn");
  consoleObj.error = emitLog("error");
  globalThis.console = freeze(consoleObj);

  const makeToolInvoker = (bindingId) => async (args) => {
    const payload = args === undefined ? "{}" : safeSerialize(args);
    const responseText = await rawCall(bindingId, payload === undefined ? "{}" : payload);
    const response = jsonParse(responseText);
    if (!response.ok) {
      throw new NativeError(response.error || "Tool invocation failed.");
    }
    return response.value;
  };

  const descriptors = ${descriptorsJson};
  const mcpRoot = createNull(null);
  const toolsRoot = createNull(null);

  for (let i = 0; i < descriptors.length; i += 1) {
    const item = descriptors[i];
    const fn = makeToolInvoker(item.id);
    if (item.root === "mcp" && item.namespace) {
      let ns = mcpRoot[item.namespace];
      if (!ns) {
        ns = createNull(null);
        mcpRoot[item.namespace] = ns;
      }
      ns[item.methodName] = fn;
    } else {
      toolsRoot[item.methodName] = fn;
    }
  }

  const mcpKeys = objectKeys(mcpRoot);
  for (let i = 0; i < mcpKeys.length; i += 1) {
    freeze(mcpRoot[mcpKeys[i]]);
  }
  freeze(mcpRoot);
  freeze(toolsRoot);

  globalThis.mcp = mcpRoot;
  globalThis.tools = toolsRoot;

  return (userCode) => {
    return (async () => {
      try {
        const fn = new AsyncFunction(userCode);
        const value = await fn();
        const envelope = createNull(null);
        envelope.ok = true;
        envelope.value = value === undefined ? null : value;
        return safeSerialize(envelope);
      } catch (err) {
        const envelope = createNull(null);
        envelope.ok = false;
        envelope.error = formatError(err);
        return safeSerialize(envelope);
      }
    })();
  };
})()`;
}

function parseRunnerEnvelope(
  envelopeText: string,
  logs: readonly CodeModeLogEntry[],
  startedAt: number,
): CodeModeExecutionResult {
  try {
    const parsed: unknown = JSON.parse(envelopeText);

    if (typeof parsed === "object" && parsed !== null && "ok" in parsed) {
      const record = parsed as { ok: unknown; value?: unknown; error?: unknown };

      if (record.ok === true) {
        return {
          ok: true,
          value: record.value ?? null,
          logs,
          durationMs: Date.now() - startedAt,
        };
      }

      return {
        ok: false,
        error: typeof record.error === "string" ? record.error : "Script execution failed.",
        logs,
        durationMs: Date.now() - startedAt,
      };
    }
  } catch {}

  return {
    ok: false,
    error: "Failed to decode sandbox execution result.",
    logs,
    durationMs: Date.now() - startedAt,
  };
}

function waitForSignalOrTimeout(
  ms: number,
  registerWake: (resolve: () => void) => void,
): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;

      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    registerWake(finish);
  });
}

function isLogLevel(value: string): value is CodeModeLogLevel {
  return value === "log" || value === "info" || value === "warn" || value === "error";
}

function formatHostError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

function formatQuickJsError(
  dumped: unknown,
  flags: { timedOut: boolean; aborted: boolean; timeoutMs: number },
): string {
  if (flags.aborted) {
    return "Execution aborted.";
  }

  if (flags.timedOut) {
    return `Execution timed out after ${flags.timeoutMs}ms.`;
  }

  if (typeof dumped === "string") {
    return dumped;
  }

  if (typeof dumped === "object" && dumped !== null) {
    const record = dumped as { name?: unknown; message?: unknown; stack?: unknown };
    const name = typeof record.name === "string" ? record.name : "Error";
    const header =
      typeof record.message === "string" && record.message.length > 0
        ? `${name}: ${record.message}`
        : name;

    if (typeof record.stack === "string" && record.stack.trim().length > 0) {
      const stack = record.stack.trimEnd();
      return stack.startsWith(header) ? stack : `${header}\n${stack}`;
    }

    if (typeof record.message === "string") {
      return header;
    }
  }

  return String(dumped);
}
