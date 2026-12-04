import { renderJson, renderPlanPreview, renderPlanResult } from "../../core/output";
import { installPackages, packageExecCommand } from "../../core/pkg-manager";
import { executePlan } from "../../core/plan";
import { CliUsageError } from "../../core/router";
import type { CommandContext, DomainDefinition, ParsedOptionValues } from "../../core/types";
import { missingSandboxPackages, planSandboxInit, type SandboxInitOptions } from "./actions";
import {
  defaultSandboxHubPort,
  defaultSandboxId,
  defaultSandboxImage,
  defaultSandboxVolume,
  isSandboxMode,
  isSandboxNetworkMode,
  isSandboxPullPolicy,
  isSandboxWorkspaceType,
  sandboxModeCatalog,
  sandboxModeNames,
  sandboxNetworkModes,
  sandboxPullPolicies,
  sandboxWorkspaceTypes,
  type SandboxMode,
  type SandboxNetworkMode,
  type SandboxPullPolicy,
  type SandboxWorkspaceType,
} from "./catalog";
import { checkSandboxSetup } from "./check";
import { resolveSandboxCliEntry, runSandboxCreateImageCli } from "./delegate";
import {
  defaultSandboxHelperPath,
  detectRecommendedSandboxMode,
  normalizeSandboxOutputPath,
  validateDockerImageRef,
  validateDockerVolumeName,
  validateHubPort,
  validateSandboxId,
} from "./detect";

export const sandboxDomain: DomainDefinition = {
  name: "sandbox",
  label: "Agent Sandboxes",
  description: "Configure Docker or remote sandboxes, build custom images, and verify Docker setup",
  commands: [
    {
      name: "init",
      description: "Scaffold and configure a local Docker or remote daemon Anvia sandbox",
      usage:
        "anvia sandbox init [docker|remote] [--output <path>] [--image <ref>] [--pull <never|if-missing|always>] [--workspace <ephemeral|docker-volume>] [--volume <name>] [--network <none|bridge>] [--hub-port <port>] [--sandbox-id <id>] [--desktop] [--approve-exec] [--no-install] [--force] [--dry-run]",
      options: {
        output: {
          type: "string",
          description: "Path for the generated sandbox helper file",
          valueName: "path",
        },
        image: {
          type: "string",
          description: "Docker image reference (docker mode)",
          valueName: "ref",
        },
        pull: {
          type: "string",
          description: "Docker image pull policy: never, if-missing, always (docker mode)",
          valueName: "policy",
        },
        workspace: {
          type: "string",
          description: "Workspace type: ephemeral or docker-volume (docker mode)",
          valueName: "type",
        },
        volume: {
          type: "string",
          description: "Docker volume name when --workspace docker-volume (docker mode)",
          valueName: "name",
        },
        network: {
          type: "string",
          description: "Container network mode: none or bridge (docker mode)",
          valueName: "mode",
        },
        "hub-port": {
          type: "string",
          description: "RemoteSandboxHub listening port (remote mode)",
          valueName: "port",
        },
        "sandbox-id": {
          type: "string",
          description: "Default remote sandbox ID (remote mode)",
          valueName: "id",
        },
        desktop: {
          type: "boolean",
          description: "Include desktopToolkit alongside sandboxToolkit (remote mode)",
        },
        "approve-exec": {
          type: "boolean",
          description: "Require approval before executing shell commands",
        },
        "no-install": {
          type: "boolean",
          description: "Skip installing npm packages",
        },
        force: {
          type: "boolean",
          description: "Overwrite an existing sandbox helper file",
        },
        "dry-run": {
          type: "boolean",
          description: "Preview planned changes without writing files or installing packages",
        },
      },
      run: runSandboxInit,
    },
    {
      name: "create-image",
      description:
        "Generate and optionally build a custom sandbox Dockerfile/context (forwards all options to @anvia/sandbox; pass `-- --help` for full image-builder flags)",
      usage:
        "anvia sandbox create-image [--name <slug>] [--runtime <node|bun|python>] [--feature <artifacts|desktop|desktop-shell|playwright>] [--apt <pkg>] [--npm <pkg>] [--uv <pkg>] [--from <dir|manifest>] [--tag <tag>] [--output <dir>] [--no-build] [--dry-run] [--force]",
      passthroughArgs: true,
      run: runSandboxCreateImage,
    },
    {
      name: "check",
      description: "Check @anvia/sandbox installation, Node version, Docker daemon, or remote env",
      usage: "anvia sandbox check [docker|remote] [--image <ref>] [--docker-path <path>]",
      options: {
        image: {
          type: "string",
          description: "Verify a specific Docker image exists locally (docker mode)",
          valueName: "ref",
        },
        "docker-path": {
          type: "string",
          description: "Custom Docker CLI path (default: docker)",
          valueName: "path",
        },
      },
      run: runSandboxCheck,
    },
  ],
};

async function runSandboxInit(context: CommandContext): Promise<void> {
  const { runtime, project, positionals, values } = context;

  if (positionals.length > 1) {
    throw new CliUsageError(`Choose at most one sandbox mode: ${sandboxModeNames.join(", ")}.`);
  }

  const mode = await resolveMode(runtime, positionals[0]);
  validateModeFlags(mode, values);

  const initOptions: SandboxInitOptions = {
    cwd: runtime.cwd,
    mode,
    force: values.force === true,
    quiet: runtime.json,
  };

  if (values["no-install"] === true) {
    initOptions.install = false;
  }

  if (mode === "docker") {
    await resolveDockerOptions(runtime, values, initOptions);
  } else {
    await resolveRemoteOptions(runtime, values, initOptions);
  }

  if (values["approve-exec"] === true) {
    initOptions.approveExec = true;
  } else if (runtime.interactive) {
    initOptions.approveExec = await runtime.prompts.confirm({
      message: "Require human approval for shell commands (`exec_command`)?",
      initialValue: true,
    });
  }

  const defaultOutput = defaultSandboxHelperPath(project);
  let outputPath = typeof values.output === "string" ? values.output : undefined;

  if (outputPath === undefined && runtime.interactive) {
    const answer = await runtime.prompts.text({
      message: "Where should the Anvia sandbox helper file be written?",
      defaultValue: defaultOutput,
      placeholder: defaultOutput,
      validate: toPromptValidator((input) =>
        normalizeSandboxOutputPath(runtime.cwd, input.trim() || defaultOutput),
      ),
    });
    outputPath = answer.trim() || defaultOutput;
  }

  if (outputPath !== undefined) {
    initOptions.outputPath = asUsageError(() =>
      normalizeSandboxOutputPath(runtime.cwd, outputPath),
    );
  }

  if (
    runtime.interactive &&
    initOptions.install === undefined &&
    project.hasPackageJson &&
    missingSandboxPackages(project).length > 0
  ) {
    initOptions.install = await runtime.prompts.confirm({
      message: `Install missing packages with ${project.packageManager}?`,
      initialValue: true,
    });
  }

  const planned = asUsageError(() => planSandboxInit(initOptions, project));

  if (values["dry-run"] === true) {
    renderPlanPreview(runtime, planned.plan, {
      cwd: runtime.cwd,
      emptyMessage: "Sandbox setup is already up to date.",
    });
    return;
  }

  if (runtime.interactive && planned.plan.hasChanges) {
    renderPlanPreview(runtime, planned.plan, { cwd: runtime.cwd });

    const confirmed = await runtime.prompts.confirm({
      message: `Apply ${sandboxModeCatalog[mode].label} sandbox setup?`,
      initialValue: true,
    });

    if (!confirmed) {
      runtime.prompts.info("No files were changed.");
      return;
    }
  }

  const result = await executePlan(planned.plan, {
    cwd: runtime.cwd,
    packageManager: project.packageManager,
    quiet: runtime.json,
  });

  if (runtime.json) {
    renderJson(runtime, {
      mode: "applied",
      sandboxMode: planned.mode,
      outputPath: planned.outputPath,
      created: result.created,
      updated: result.updated,
      skipped: result.skipped,
      installed: result.installed,
      ran: result.ran,
      nextSteps: planned.nextSteps,
    });
    return;
  }

  renderPlanResult(runtime, result, {
    cwd: runtime.cwd,
    emptyMessage: "Sandbox setup is already up to date.",
  });

  if (planned.nextSteps.length > 0) {
    runtime.prompts.note(planned.nextSteps.map((step) => `- ${step}`).join("\n"), "Next steps");
  }
}

async function runSandboxCreateImage(context: CommandContext): Promise<void> {
  const { runtime, project, positionals } = context;
  let installed = false;

  try {
    resolveSandboxCliEntry(runtime.cwd);
    installed = true;
  } catch {
    installed = false;
  }

  if (!installed) {
    if (runtime.interactive && project.hasPackageJson) {
      const missing = missingSandboxPackages(project);
      const packagesToInstall = missing.length > 0 ? missing : ["@anvia/sandbox"];
      const shouldInstall = await runtime.prompts.confirm({
        message: `@anvia/sandbox is not installed in node_modules. Install ${packagesToInstall.join(", ")} with ${project.packageManager}?`,
        initialValue: true,
      });

      if (shouldInstall) {
        installPackages(runtime.cwd, project.packageManager, packagesToInstall, {
          quiet: runtime.json,
        });
        installed = true;
      }
    }

    if (!installed) {
      const directExec = packageExecCommand(project.packageManager, "@anvia/sandbox", [
        "create-image",
      ]);
      const directCmd = `${directExec.command} ${directExec.args.join(" ")}`;
      const hint = project.hasPackageJson
        ? `Run \`anvia sandbox init\` first or run \`${directCmd}\`.`
        : `Initialize package.json and install @anvia/sandbox, or run \`${directCmd}\` directly.`;

      throw new CliUsageError(`Could not locate @anvia/sandbox in ${runtime.cwd}. ${hint}`);
    }
  }

  const outcome = runSandboxCreateImageCli({
    cwd: runtime.cwd,
    args: positionals,
    quiet: runtime.json,
    interactive: runtime.interactive,
  });

  if (outcome.exitCode !== 0) {
    runtime.setExitCode(outcome.exitCode);
  }

  if (runtime.json) {
    renderJson(runtime, {
      command: "sandbox create-image",
      exitCode: outcome.exitCode,
      stdout: outcome.stdout,
      stderr: outcome.stderr,
    });
  }
}

async function runSandboxCheck(context: CommandContext): Promise<void> {
  const { runtime, positionals, values } = context;

  if (positionals.length > 1) {
    throw new CliUsageError(`Choose at most one sandbox mode: ${sandboxModeNames.join(", ")}.`);
  }

  const explicitMode = positionals[0] !== undefined ? parseMode(positionals[0]) : undefined;

  if (explicitMode === "remote" && typeof values.image === "string") {
    throw new CliUsageError("--image is only supported with `docker` mode.");
  }

  if (explicitMode === "remote" && typeof values["docker-path"] === "string") {
    throw new CliUsageError("--docker-path is only supported with `docker` mode.");
  }

  const checkOptions: Parameters<typeof checkSandboxSetup>[0] = {
    cwd: runtime.cwd,
  };

  if (explicitMode !== undefined) {
    checkOptions.mode = explicitMode;
  }

  if (typeof values.image === "string") {
    checkOptions.image = asUsageError(() => validateDockerImageRef(values.image as string));
  }

  if (typeof values["docker-path"] === "string") {
    const dockerPath = values["docker-path"].trim();

    if (dockerPath.length === 0) {
      throw new CliUsageError("--docker-path requires a non-empty path.");
    }

    checkOptions.dockerPath = dockerPath;
  }

  const report = checkSandboxSetup(checkOptions);

  if (!report.ok) {
    runtime.setExitCode(1);
  }

  if (runtime.json) {
    renderJson(runtime, report);
    return;
  }

  for (const check of report.checks) {
    const tag = formatCheckTag(check.status);
    runtime.writeStdout(`  ${tag} ${check.message}`);

    if (check.hint !== undefined) {
      runtime.writeStdout(`         ${check.hint}`);
    }
  }

  if (report.imageManifests.length > 0) {
    runtime.prompts.info(`Detected sandbox image contexts: ${report.imageManifests.join(", ")}`);
  }

  if (report.ok) {
    runtime.prompts.success("Sandbox checks passed.");
  } else {
    runtime.prompts.warn("One or more sandbox checks failed.");
  }
}

async function resolveMode(
  runtime: CommandContext["runtime"],
  positional: string | undefined,
): Promise<SandboxMode> {
  if (positional !== undefined) {
    return parseMode(positional);
  }

  const recommended = detectRecommendedSandboxMode(runtime.cwd);

  if (!runtime.interactive) {
    return recommended;
  }

  return runtime.prompts.select<SandboxMode>({
    message: "How do you want to run Anvia sandboxes?",
    initialValue: recommended,
    options: sandboxModeNames.map((name) => {
      const entry = sandboxModeCatalog[name];

      return {
        value: name,
        label: entry.label,
        hint: name === recommended ? `recommended — ${entry.description}` : entry.description,
      };
    }),
  });
}

function validateModeFlags(mode: SandboxMode, values: ParsedOptionValues): void {
  if (mode === "docker") {
    if (values["hub-port"] !== undefined) {
      throw new CliUsageError("--hub-port is only supported with `remote` mode.");
    }

    if (values["sandbox-id"] !== undefined) {
      throw new CliUsageError("--sandbox-id is only supported with `remote` mode.");
    }

    if (values.desktop === true) {
      throw new CliUsageError("--desktop is only supported with `remote` mode.");
    }

    return;
  }

  if (values.image !== undefined) {
    throw new CliUsageError("--image is only supported with `docker` mode.");
  }

  if (values.pull !== undefined) {
    throw new CliUsageError("--pull is only supported with `docker` mode.");
  }

  if (values.workspace !== undefined) {
    throw new CliUsageError("--workspace is only supported with `docker` mode.");
  }

  if (values.volume !== undefined) {
    throw new CliUsageError("--volume is only supported with `docker` mode.");
  }

  if (values.network !== undefined) {
    throw new CliUsageError("--network is only supported with `docker` mode.");
  }
}

async function resolveDockerOptions(
  runtime: CommandContext["runtime"],
  values: ParsedOptionValues,
  initOptions: SandboxInitOptions,
): Promise<void> {
  let image = typeof values.image === "string" ? values.image : undefined;

  if (image === undefined && runtime.interactive) {
    const answer = await runtime.prompts.text({
      message: "Base Docker image for the sandbox",
      defaultValue: defaultSandboxImage,
      placeholder: defaultSandboxImage,
      validate: toPromptValidator((input) =>
        validateDockerImageRef(input.trim() || defaultSandboxImage),
      ),
    });
    image = answer.trim() || defaultSandboxImage;
  }

  if (image !== undefined) {
    initOptions.image = asUsageError(() => validateDockerImageRef(image));
  }

  if (typeof values.pull === "string") {
    initOptions.pull = parsePullPolicy(values.pull);
  }

  let workspace: SandboxWorkspaceType | undefined;

  if (typeof values.workspace === "string") {
    workspace = parseWorkspaceType(values.workspace);
  } else if (typeof values.volume === "string") {
    workspace = "docker-volume";
  } else if (runtime.interactive) {
    workspace = await runtime.prompts.select<SandboxWorkspaceType>({
      message: "Choose sandbox workspace persistence",
      initialValue: "ephemeral",
      options: [
        {
          value: "ephemeral",
          label: "Ephemeral",
          hint: "Clean workspace destroyed when sandbox exits",
        },
        {
          value: "docker-volume",
          label: "Named Docker volume",
          hint: "Persist workspace files across sandbox restarts",
        },
      ],
    });
  }

  if (workspace !== undefined) {
    initOptions.workspace = workspace;
  }

  if (workspace === "ephemeral" && typeof values.volume === "string") {
    throw new CliUsageError("--volume requires --workspace docker-volume.");
  }

  if (workspace === "docker-volume") {
    let volumeName = typeof values.volume === "string" ? values.volume : undefined;

    if (volumeName === undefined && runtime.interactive) {
      const answer = await runtime.prompts.text({
        message: "Docker volume name",
        defaultValue: defaultSandboxVolume,
        placeholder: defaultSandboxVolume,
        validate: toPromptValidator((input) =>
          validateDockerVolumeName(input.trim() || defaultSandboxVolume),
        ),
      });
      volumeName = answer.trim() || defaultSandboxVolume;
    }

    initOptions.volumeName = asUsageError(() =>
      validateDockerVolumeName(volumeName ?? defaultSandboxVolume),
    );
  }

  let network: SandboxNetworkMode | undefined;

  if (typeof values.network === "string") {
    network = parseNetworkMode(values.network);
  } else if (runtime.interactive) {
    network = await runtime.prompts.select<SandboxNetworkMode>({
      message: "Choose container network policy",
      initialValue: "none",
      options: [
        {
          value: "none",
          label: "Isolated (none)",
          hint: "Recommended default — no outbound network access",
        },
        {
          value: "bridge",
          label: "Bridge",
          hint: "Allow outbound network access from the sandbox",
        },
      ],
    });
  }

  if (network !== undefined) {
    initOptions.network = network;
  }
}

async function resolveRemoteOptions(
  runtime: CommandContext["runtime"],
  values: ParsedOptionValues,
  initOptions: SandboxInitOptions,
): Promise<void> {
  let rawPort = typeof values["hub-port"] === "string" ? values["hub-port"] : undefined;

  if (rawPort === undefined && runtime.interactive) {
    const defaultPort = String(defaultSandboxHubPort);
    const answer = await runtime.prompts.text({
      message: "Port for RemoteSandboxHub WebSocket listener",
      defaultValue: defaultPort,
      placeholder: defaultPort,
      validate: toPromptValidator((input) => validateHubPort(input.trim() || defaultPort)),
    });
    rawPort = answer.trim() || defaultPort;
  }

  if (rawPort !== undefined) {
    initOptions.hubPort = asUsageError(() => validateHubPort(rawPort));
  }

  let sandboxId = typeof values["sandbox-id"] === "string" ? values["sandbox-id"] : undefined;

  if (sandboxId === undefined && runtime.interactive) {
    const answer = await runtime.prompts.text({
      message: "Default sandbox ID",
      defaultValue: defaultSandboxId,
      placeholder: defaultSandboxId,
      validate: toPromptValidator((input) => validateSandboxId(input.trim() || defaultSandboxId)),
    });
    sandboxId = answer.trim() || defaultSandboxId;
  }

  if (sandboxId !== undefined) {
    initOptions.sandboxId = asUsageError(() => validateSandboxId(sandboxId));
  }

  if (values.desktop === true) {
    initOptions.desktop = true;
  } else if (runtime.interactive) {
    initOptions.desktop = await runtime.prompts.confirm({
      message: "Include virtual desktop tools (`desktopToolkit`)?",
      initialValue: false,
    });
  }
}

function parseMode(value: string): SandboxMode {
  if (isSandboxMode(value)) {
    return value;
  }

  throw new CliUsageError(
    `Unknown sandbox mode "${value}". Choose from: ${sandboxModeNames.join(", ")}.`,
  );
}

function parseWorkspaceType(value: string): SandboxWorkspaceType {
  if (isSandboxWorkspaceType(value)) {
    return value;
  }

  throw new CliUsageError(
    `Unknown workspace type "${value}". Choose from: ${sandboxWorkspaceTypes.join(", ")}.`,
  );
}

function parseNetworkMode(value: string): SandboxNetworkMode {
  if (isSandboxNetworkMode(value)) {
    return value;
  }

  throw new CliUsageError(
    `Unknown network mode "${value}". Choose from: ${sandboxNetworkModes.join(", ")}.`,
  );
}

function parsePullPolicy(value: string): SandboxPullPolicy {
  if (isSandboxPullPolicy(value)) {
    return value;
  }

  throw new CliUsageError(
    `Unknown pull policy "${value}". Choose from: ${sandboxPullPolicies.join(", ")}.`,
  );
}

function toPromptValidator(fn: (value: string) => unknown): (value: string) => string | undefined {
  return (value) => {
    try {
      fn(value);
      return undefined;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  };
}

function asUsageError<Result>(fn: () => Result): Result {
  try {
    return fn();
  } catch (error) {
    throw new CliUsageError(error instanceof Error ? error.message : String(error));
  }
}

function formatCheckTag(status: "pass" | "warn" | "fail"): string {
  if (status === "pass") {
    return "[pass]";
  }

  if (status === "warn") {
    return "[warn]";
  }

  return "[fail]";
}
