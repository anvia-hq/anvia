import { join, resolve } from "node:path";

import { detectProjectContext } from "../../core/context";
import { packageExecCommand } from "../../core/pkg-manager";
import {
  evaluatePlan,
  executePlan,
  type ActionPlan,
  type PlanAction,
  type PlanExecutionResult,
} from "../../core/plan";
import type { ProjectContext } from "../../core/types";
import {
  defaultSandboxHubPort,
  defaultSandboxId,
  defaultSandboxImage,
  defaultSandboxVolume,
  type SandboxMode,
  type SandboxNetworkMode,
  type SandboxPullPolicy,
  type SandboxWorkspaceType,
} from "./catalog";
import {
  defaultSandboxHelperPath,
  normalizeSandboxOutputPath,
  validateDockerImageRef,
  validateDockerVolumeName,
  validateHubPort,
  validateSandboxId,
} from "./detect";
import {
  renderRemoteSandboxEnvSection,
  renderSandboxHelperFile,
  sandboxEnvSectionEnd,
  sandboxEnvSectionStart,
} from "./templates";

export type SandboxInitOptions = {
  cwd?: string;
  mode: SandboxMode;
  outputPath?: string;
  image?: string;
  pull?: SandboxPullPolicy;
  workspace?: SandboxWorkspaceType;
  volumeName?: string;
  network?: SandboxNetworkMode;
  approveExec?: boolean;
  hubPort?: number;
  sandboxId?: string;
  desktop?: boolean;
  install?: boolean;
  force?: boolean;
  quiet?: boolean;
};

export type SandboxPlanResult = {
  mode: SandboxMode;
  outputPath: string;
  packagesToInstall: string[];
  plan: ActionPlan;
  nextSteps: string[];
};

export function missingSandboxPackages(project: ProjectContext): string[] {
  const packages: string[] = [];

  if (!("@anvia/core" in project.dependencies)) {
    packages.push("@anvia/core");
  }

  if (!("@anvia/sandbox" in project.dependencies)) {
    packages.push("@anvia/sandbox");
  }

  return packages;
}

export function planSandboxInit(
  options: SandboxInitOptions,
  providedProject?: ProjectContext,
): SandboxPlanResult {
  const cwd = resolve(options.cwd ?? process.cwd());
  const project = providedProject ?? detectProjectContext(cwd);
  const outputRel = normalizeSandboxOutputPath(
    cwd,
    options.outputPath ?? defaultSandboxHelperPath(project),
  );
  const outputPath = join(cwd, outputRel);
  const shouldInstall = options.install !== false && project.hasPackageJson;
  const packagesToInstall = shouldInstall ? missingSandboxPackages(project) : [];
  const actions: PlanAction[] = [];

  if (packagesToInstall.length > 0) {
    actions.push({
      kind: "install-packages",
      packages: packagesToInstall,
      group: `sandbox:${options.mode}`,
    });
  }

  const nextSteps: string[] = [];

  if (options.install !== false && !project.hasPackageJson) {
    nextSteps.push("Initialize package.json first, then install @anvia/core and @anvia/sandbox.");
  }

  const createImageInvocation = packageExecCommand(project.packageManager, "@anvia/cli", [
    "sandbox",
    "create-image",
  ]);
  const createImageCmd = `${createImageInvocation.command} ${createImageInvocation.args.join(" ")}`;

  if (options.mode === "docker") {
    const image = validateDockerImageRef(options.image ?? defaultSandboxImage);
    const pull = options.pull ?? "if-missing";
    const workspace = options.workspace ?? "ephemeral";
    const volumeName =
      workspace === "docker-volume"
        ? validateDockerVolumeName(options.volumeName ?? defaultSandboxVolume)
        : undefined;
    const network = options.network ?? "none";

    const templateOptions: Parameters<typeof renderSandboxHelperFile>[0] = {
      mode: "docker",
      typescript: project.hasTypeScript,
      image,
      pull,
      workspace,
      network,
      approveExec: options.approveExec === true,
    };

    if (volumeName !== undefined) {
      templateOptions.volumeName = volumeName;
    }

    actions.push({
      kind: "write-file",
      path: outputPath,
      content: renderSandboxHelperFile(templateOptions),
      overwrite: options.force === true,
      group: "sandbox:docker",
      label: outputRel,
    });

    nextSteps.push("Ensure Docker is running (`anvia sandbox check docker`).");
    nextSteps.push(
      `Import createAgentSandbox from "./${outputRel}" and pass [toolkit] to new Agent({ tools: [toolkit] }) (auto-discovered by @anvia/studio).`,
    );
    nextSteps.push(`Build a custom sandbox image anytime with: ${createImageCmd}`);
  } else {
    const hubPort = validateHubPort(options.hubPort ?? defaultSandboxHubPort);
    const sandboxId = validateSandboxId(options.sandboxId ?? defaultSandboxId);
    const desktop = options.desktop === true;

    actions.push({
      kind: "write-file",
      path: outputPath,
      content: renderSandboxHelperFile({
        mode: "remote",
        typescript: project.hasTypeScript,
        hubPort,
        sandboxId,
        desktop,
        approveExec: options.approveExec === true,
      }),
      overwrite: options.force === true,
      group: "sandbox:remote",
      label: outputRel,
    });

    actions.push({
      kind: "patch-marked-section",
      path: join(cwd, ".env.example"),
      startMarker: sandboxEnvSectionStart,
      endMarker: sandboxEnvSectionEnd,
      section: renderRemoteSandboxEnvSection(hubPort),
      group: "sandbox:remote",
      label: ".env.example",
    });

    nextSteps.push(
      `Set ANVIA_SANDBOX_TOKEN (and ANVIA_CONTROL_URL=ws://127.0.0.1:${hubPort}/daemon on your container daemon).`,
    );
    nextSteps.push(
      `Import createRemoteSandboxHub from "./${outputRel}" and pass tools to new Agent({ tools }) (auto-discovered by @anvia/studio).`,
    );

    if (desktop) {
      nextSteps.push(
        `Build a desktop-enabled image with \`${createImageCmd} --feature desktop\` and run \`anvia-sandbox-daemon --check --require=desktop\` inside the container.`,
      );
    }
  }

  return {
    mode: options.mode,
    outputPath,
    packagesToInstall,
    plan: evaluatePlan(actions),
    nextSteps,
  };
}

export async function initSandbox(
  options: SandboxInitOptions & { dryRun?: boolean },
): Promise<SandboxPlanResult & { result?: PlanExecutionResult }> {
  const cwd = resolve(options.cwd ?? process.cwd());
  const project = detectProjectContext(cwd);
  const planned = planSandboxInit(options, project);

  if (options.dryRun === true) {
    return planned;
  }

  const executeOptions: Parameters<typeof executePlan>[1] = {
    cwd,
    packageManager: project.packageManager,
  };

  if (options.quiet !== undefined) {
    executeOptions.quiet = options.quiet;
  }

  const result = await executePlan(planned.plan, executeOptions);

  return {
    ...planned,
    result,
  };
}
