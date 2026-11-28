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

export const sandboxEnvSectionStart = "# anvia-sandbox:start";
export const sandboxEnvSectionEnd = "# anvia-sandbox:end";

export type SandboxTemplateOptions = {
  mode: SandboxMode;
  typescript: boolean;
  image?: string;
  pull?: SandboxPullPolicy;
  workspace?: SandboxWorkspaceType;
  volumeName?: string;
  network?: SandboxNetworkMode;
  approveExec?: boolean;
  hubPort?: number;
  sandboxId?: string;
  desktop?: boolean;
};

export function renderSandboxHelperFile(options: SandboxTemplateOptions): string {
  if (options.mode === "docker") {
    return renderDockerSandboxHelper(options);
  }

  return renderRemoteSandboxHelper(options);
}

export function renderRemoteSandboxEnvSection(hubPort: number): string {
  return [
    sandboxEnvSectionStart,
    `ANVIA_SANDBOX_HUB_PORT=${hubPort}`,
    `ANVIA_CONTROL_URL=ws://127.0.0.1:${hubPort}/daemon`,
    "ANVIA_SANDBOX_TOKEN=change-me-in-development",
    sandboxEnvSectionEnd,
  ].join("\n");
}

function renderDockerSandboxHelper(options: SandboxTemplateOptions): string {
  const image = options.image ?? defaultSandboxImage;
  const pull = options.pull ?? "if-missing";
  const workspace =
    options.workspace === "docker-volume"
      ? `{ type: "docker-volume" as const, name: ${JSON.stringify(options.volumeName ?? defaultSandboxVolume)} }`
      : '{ type: "ephemeral" as const }';
  const jsWorkspace =
    options.workspace === "docker-volume"
      ? `{ type: "docker-volume", name: ${JSON.stringify(options.volumeName ?? defaultSandboxVolume)} }`
      : '{ type: "ephemeral" }';
  const network = options.network ?? "none";
  const networkLiteral = options.typescript
    ? `{ mode: ${JSON.stringify(network)} as const }`
    : `{ mode: ${JSON.stringify(network)} }`;
  const pullLiteral = options.typescript
    ? `${JSON.stringify(pull)} as const`
    : JSON.stringify(pull);

  const toolkitLines = [
    "  const toolkit = sandboxToolkit({",
    "    sandbox,",
    '    include: ["exec_command", "read_file", "write_file", "list_files"],',
  ];

  if (options.approveExec === true) {
    toolkitLines.push("    requiresApproval: { exec_command: true },");
  }

  toolkitLines.push("  });");

  const sig = options.typescript
    ? "export async function createAgentSandbox(options: { image?: string } = {}) {"
    : "export async function createAgentSandbox(options = {}) {";

  return [
    'import { DockerSandboxClient, sandboxToolkit } from "@anvia/sandbox";',
    "",
    sig,
    "  const client = new DockerSandboxClient();",
    "  const sandbox = await client.createSandbox({",
    `    image: options.image ?? ${JSON.stringify(image)},`,
    `    pull: ${pullLiteral},`,
    `    workspace: ${options.typescript ? workspace : jsWorkspace},`,
    `    network: ${networkLiteral},`,
    "  });",
    "",
    ...toolkitLines,
    "",
    "  return { client, sandbox, toolkit };",
    "}",
    "",
  ].join("\n");
}

function renderRemoteSandboxHelper(options: SandboxTemplateOptions): string {
  const hubPort = options.hubPort ?? defaultSandboxHubPort;
  const sandboxId = options.sandboxId ?? defaultSandboxId;
  const desktop = options.desktop === true;

  const sandboxImports = desktop
    ? 'import { desktopToolkit, sandboxToolkit } from "@anvia/sandbox";'
    : 'import { sandboxToolkit } from "@anvia/sandbox";';

  const toolkitOptionsLines = [
    '      sandbox: hub.runtime(sandboxId, { workdir: "/workspace" }),',
    '      include: ["exec_command", "read_file", "write_file", "list_files"],',
  ];

  if (options.approveExec === true) {
    toolkitOptionsLines.push("      requiresApproval: { exec_command: true },");
  }

  const toolsEntries: string[] = [];

  if (desktop) {
    toolsEntries.push("    desktopToolkit({ sandbox: hub.desktop(sandboxId) }),");
  }

  toolsEntries.push("    sandboxToolkit({", ...toolkitOptionsLines, "    }),");

  const sig = options.typescript
    ? "export async function createRemoteSandboxHub(options: { token?: string; port?: number; sandboxId?: string } = {}) {"
    : "export async function createRemoteSandboxHub(options = {}) {";
  const resolvePortSig = options.typescript
    ? `function resolveHubPort(explicitPort: number | undefined): number {`
    : `function resolveHubPort(explicitPort) {`;
  const tokensMatchSig = options.typescript
    ? "function tokensMatch(candidate: string, expected: string): boolean {"
    : "function tokensMatch(candidate, expected) {";

  return [
    'import { timingSafeEqual } from "node:crypto";',
    sandboxImports,
    'import { RemoteSandboxHub } from "@anvia/sandbox/remote";',
    "",
    resolvePortSig,
    "  if (explicitPort !== undefined) {",
    "    return explicitPort;",
    "  }",
    "",
    "  const raw = process.env.ANVIA_SANDBOX_HUB_PORT?.trim();",
    "",
    "  if (!raw) {",
    `    return ${hubPort};`,
    "  }",
    "",
    "  const parsed = Number(raw);",
    "",
    "  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 65535) {",
    '    throw new Error(`Invalid ANVIA_SANDBOX_HUB_PORT "${raw}".`);',
    "  }",
    "",
    "  return parsed;",
    "}",
    "",
    tokensMatchSig,
    "  const left = Buffer.from(candidate);",
    "  const right = Buffer.from(expected);",
    "",
    "  return left.length === right.length && timingSafeEqual(left, right);",
    "}",
    "",
    sig,
    "  const token = options.token ?? process.env.ANVIA_SANDBOX_TOKEN;",
    "",
    "  if (!token) {",
    '    throw new Error("Missing ANVIA_SANDBOX_TOKEN environment variable for RemoteSandboxHub.");',
    "  }",
    "",
    "  const requestedPort = resolveHubPort(options.port);",
    `  const sandboxId = options.sandboxId ?? ${JSON.stringify(sandboxId)};`,
    "  const hub = new RemoteSandboxHub({",
    "    authorize: (candidate) => (tokensMatch(candidate, token) ? { sandboxId } : null),",
    "  });",
    "",
    '  const { port } = await hub.listen({ host: "127.0.0.1", port: requestedPort, path: "/daemon" });',
    "",
    "  const tools = [",
    ...toolsEntries,
    "  ];",
    "",
    "  return { hub, sandboxId, port, tools };",
    "}",
    "",
  ].join("\n");
}
