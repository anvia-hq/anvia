import { resolve } from "node:path";
import { parseArgs } from "node:util";

import { detectProjectContext } from "./context";
import { createClackPrompts, createPlainPrompts } from "./prompts";
import type {
  CliRuntime,
  CommandDefinition,
  CommandOptionSpec,
  DomainDefinition,
  ParsedOptionValues,
} from "./types";

export class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliUsageError";
  }
}

export type CliConfig = {
  name: string;
  version: string;
  description: string;
  domains: DomainDefinition[];
};

export type CliRunOptions = {
  cwd?: string;
  interactive?: boolean;
  prompts?: CliRuntime["prompts"];
  writeStdout?: (line: string) => void;
  writeStderr?: (line: string) => void;
  setExitCode?: (code: number) => void;
};

type ExtractedGlobals = {
  cwd?: string;
  yes: boolean;
  json: boolean;
  help: boolean;
  version: boolean;
};

const globalOptions: Record<string, CommandOptionSpec> = {
  cwd: { type: "string", description: "Target project directory", valueName: "path" },
  yes: {
    type: "boolean",
    short: "y",
    description: "Disable interactive prompts (use defaults; update still requires --apply)",
  },
  json: { type: "boolean", description: "Emit machine-readable JSON output" },
  help: { type: "boolean", short: "h", description: "Show help" },
  version: { type: "boolean", short: "v", description: "Show CLI version" },
};

export function createCli(config: CliConfig) {
  return {
    config,
    async run(args: string[], options: CliRunOptions = {}): Promise<void> {
      const writeStdout = options.writeStdout ?? ((line: string) => console.log(line));
      const writeStderr = options.writeStderr ?? ((line: string) => console.error(line));
      const setExitCode =
        options.setExitCode ??
        ((code: number) => {
          process.exitCode = code;
        });
      const { globals, rest } = extractGlobalFlags(args);
      const baseInteractive =
        options.interactive ?? Boolean(process.stdin.isTTY && process.stdout.isTTY);
      const interactive = baseInteractive && !globals.yes && !globals.json;
      const prompts =
        options.prompts ??
        (interactive ? createClackPrompts() : createPlainPrompts(writeStdout, writeStderr));
      const baseCwd = resolve(options.cwd ?? process.cwd());
      const resolvedCwd = globals.cwd !== undefined ? resolve(baseCwd, globals.cwd) : baseCwd;

      if (globals.version) {
        writeStdout(config.version);
        return;
      }

      if (rest.length === 0) {
        if (globals.help || !interactive) {
          writeStdout(formatRootHelp(config));
          return;
        }

        await runRootWizard(config, {
          cwd: resolvedCwd,
          interactive: true,
          json: false,
          prompts,
          writeStdout,
          writeStderr,
          setExitCode,
        });
        return;
      }

      const [domainName, ...afterDomain] = rest;

      if (domainName === undefined || domainName.startsWith("-")) {
        throw new CliUsageError(
          `Unknown option "${domainName ?? ""}". Run \`${config.name} --help\`.`,
        );
      }

      const domain = config.domains.find((entry) => entry.name === domainName);

      if (domain === undefined) {
        throw new CliUsageError(`Unknown command "${domainName}". Run \`${config.name} --help\`.`);
      }

      if (afterDomain.length === 0) {
        if (globals.help || !interactive) {
          writeStdout(formatDomainHelp(config, domain));
          return;
        }

        await runDomainWizard(config, domain, {
          cwd: resolvedCwd,
          interactive: true,
          json: false,
          prompts,
          writeStdout,
          writeStderr,
          setExitCode,
        });
        return;
      }

      const [commandName, ...commandArgs] = afterDomain;

      if (commandName === undefined || commandName.startsWith("-")) {
        throw new CliUsageError(
          `Unknown option "${commandName ?? ""}". Run \`${config.name} ${domain.name} --help\`.`,
        );
      }

      const command = domain.commands.find((entry) => entry.name === commandName);

      if (command === undefined) {
        throw new CliUsageError(
          `Unknown command "${domain.name} ${commandName}". Run \`${config.name} ${domain.name} --help\`.`,
        );
      }

      if (globals.help) {
        writeStdout(formatCommandHelp(config, domain, command));
        return;
      }

      const parsed =
        command.passthroughArgs === true
          ? { positionals: stripLeadingDoubleDash(commandArgs), values: {} }
          : parseCommandArgs(config.name, domain, command, commandArgs);
      const runtime: CliRuntime = {
        cwd: resolvedCwd,
        interactive,
        json: globals.json,
        prompts,
        writeStdout,
        writeStderr,
        setExitCode,
      };
      const project = detectProjectContext(resolvedCwd);

      await command.run({
        runtime,
        project,
        positionals: parsed.positionals,
        values: parsed.values,
      });
    },
  };
}

function stripLeadingDoubleDash(args: string[]): string[] {
  const index = args.indexOf("--");

  if (index === -1) {
    return args;
  }

  return [...args.slice(0, index), ...args.slice(index + 1)];
}

function extractGlobalFlags(args: string[]): { globals: ExtractedGlobals; rest: string[] } {
  const globals: ExtractedGlobals = {
    yes: false,
    json: false,
    help: false,
    version: false,
  };
  const rest: string[] = [];
  let afterDoubleDash = false;

  for (let index = 0; index < args.length; index += 1) {
    const token = args[index]!;

    if (afterDoubleDash) {
      rest.push(token);
      continue;
    }

    if (token === "--") {
      afterDoubleDash = true;
      rest.push(token);
      continue;
    }

    if (token === "--yes" || token === "-y") {
      globals.yes = true;
      continue;
    }

    if (token === "--json") {
      globals.json = true;
      continue;
    }

    if (token === "--help" || token === "-h") {
      globals.help = true;
      continue;
    }

    if (token === "--version" || token === "-v") {
      globals.version = true;
      continue;
    }

    if (token === "--cwd") {
      const value = args[index + 1];

      if (value === undefined || value.trim().length === 0 || value.startsWith("-")) {
        throw new CliUsageError("--cwd requires a non-empty path.");
      }

      globals.cwd = value;
      index += 1;
      continue;
    }

    if (token.startsWith("--cwd=")) {
      const value = token.slice("--cwd=".length);

      if (value.trim().length === 0) {
        throw new CliUsageError("--cwd requires a non-empty path.");
      }

      globals.cwd = value;
      continue;
    }

    rest.push(token);
  }

  return { globals, rest };
}

async function runRootWizard(config: CliConfig, runtime: CliRuntime): Promise<void> {
  runtime.prompts.intro(`${config.name} v${config.version}`);

  const domainName = await runtime.prompts.select({
    message: "What would you like to configure?",
    options: config.domains.map((domain) => ({
      value: domain.name,
      label: domain.label,
      hint: domain.description,
    })),
  });
  const domain = config.domains.find((entry) => entry.name === domainName);

  if (domain === undefined) {
    return;
  }

  await runDomainWizard(config, domain, runtime, { skipIntro: true });
}

async function runDomainWizard(
  config: CliConfig,
  domain: DomainDefinition,
  runtime: CliRuntime,
  options: { skipIntro?: boolean } = {},
): Promise<void> {
  if (options.skipIntro !== true) {
    runtime.prompts.intro(`${config.name} ${domain.name}`);
  }

  const actionName = await runtime.prompts.select({
    message: `Choose a ${domain.label.toLowerCase()} action`,
    options: domain.commands.map((command) => ({
      value: command.name,
      label: command.name,
      hint: command.description,
    })),
  });
  const command = domain.commands.find((entry) => entry.name === actionName);

  if (command === undefined) {
    return;
  }

  const project = detectProjectContext(runtime.cwd);

  await command.run({
    runtime,
    project,
    positionals: [],
    values: {},
  });

  runtime.prompts.outro("Done.");
}

function parseCommandArgs(
  cliName: string,
  domain: DomainDefinition,
  command: CommandDefinition,
  args: string[],
): { positionals: string[]; values: ParsedOptionValues } {
  const parseConfig: Record<string, { type: "boolean" | "string"; short?: string }> = {};

  for (const [name, spec] of Object.entries(command.options ?? {})) {
    const entry: { type: "boolean" | "string"; short?: string } = { type: spec.type };

    if (spec.short !== undefined) {
      entry.short = spec.short;
    }

    parseConfig[name] = entry;
  }

  try {
    const result = parseArgs({
      args,
      options: parseConfig,
      allowPositionals: true,
      strict: true,
    });
    const values: ParsedOptionValues = {};

    for (const [key, value] of Object.entries(result.values)) {
      if (typeof value === "string" || typeof value === "boolean") {
        values[key] = value;
      }
    }

    return {
      positionals: result.positionals,
      values,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new CliUsageError(`${message} Run \`${cliName} ${domain.name} ${command.name} --help\`.`);
  }
}

export function formatRootHelp(config: CliConfig): string {
  const domainLines = config.domains.map(
    (domain) => `  ${domain.name.padEnd(12)} ${domain.description}`,
  );

  return [
    `${config.name} v${config.version} — ${config.description}`,
    "",
    "Usage:",
    `  ${config.name}                         Launch interactive wizard`,
    `  ${config.name} <domain> <command>      Run a domain command`,
    "",
    "Domains:",
    ...domainLines,
    "",
    "Global options:",
    formatOptionsList(globalOptions),
    "",
    `Run \`${config.name} <domain> --help\` for domain commands.`,
  ].join("\n");
}

export function formatDomainHelp(config: CliConfig, domain: DomainDefinition): string {
  const commandLines = domain.commands.map(
    (command) => `  ${command.name.padEnd(12)} ${command.description}`,
  );

  return [
    `${config.name} ${domain.name} — ${domain.description}`,
    "",
    "Usage:",
    `  ${config.name} ${domain.name} <command> [options]`,
    "",
    "Commands:",
    ...commandLines,
    "",
    "Global options:",
    formatOptionsList(globalOptions),
    "",
    `Run \`${config.name} ${domain.name} <command> --help\` for command options.`,
  ].join("\n");
}

export function formatCommandHelp(
  config: CliConfig,
  domain: DomainDefinition,
  command: CommandDefinition,
): string {
  const usage = command.usage ?? `${config.name} ${domain.name} ${command.name} [options]`;
  const lines = [
    `${config.name} ${domain.name} ${command.name} — ${command.description}`,
    "",
    "Usage:",
    `  ${usage}`,
  ];

  if (command.options !== undefined && Object.keys(command.options).length > 0) {
    lines.push("", "Options:", formatOptionsList(command.options));
  }

  lines.push("", "Global options:", formatOptionsList(globalOptions));

  return lines.join("\n");
}

function formatOptionsList(specs: Record<string, CommandOptionSpec>): string {
  return Object.entries(specs)
    .map(([name, spec]) => {
      const shortPrefix = spec.short !== undefined ? `-${spec.short}, ` : "    ";
      const valueSuffix = spec.type === "string" ? ` <${spec.valueName ?? "value"}>` : "";
      const flag = `${shortPrefix}--${name}${valueSuffix}`;

      return `  ${flag.padEnd(26)} ${spec.description}`;
    })
    .join("\n");
}
