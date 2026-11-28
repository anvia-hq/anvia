export const sandboxModeNames = ["docker", "remote"] as const;

export type SandboxMode = (typeof sandboxModeNames)[number];

export const sandboxWorkspaceTypes = ["ephemeral", "docker-volume"] as const;

export type SandboxWorkspaceType = (typeof sandboxWorkspaceTypes)[number];

export const sandboxNetworkModes = ["none", "bridge"] as const;

export type SandboxNetworkMode = (typeof sandboxNetworkModes)[number];

export const sandboxPullPolicies = ["never", "if-missing", "always"] as const;

export type SandboxPullPolicy = (typeof sandboxPullPolicies)[number];

export type SandboxModeCatalogEntry = {
  name: SandboxMode;
  label: string;
  description: string;
  entrypoint: string;
};

export const sandboxModeCatalog: Record<SandboxMode, SandboxModeCatalogEntry> = {
  docker: {
    name: "docker",
    label: "Local Docker",
    description: "Run isolated local containers via DockerSandboxClient and sandboxToolkit.",
    entrypoint: "@anvia/sandbox",
  },
  remote: {
    name: "remote",
    label: "Remote Daemon Hub",
    description:
      "Accept outbound WebSocket sandbox daemons via RemoteSandboxHub (supports virtual desktops).",
    entrypoint: "@anvia/sandbox/remote",
  },
};

export const defaultSandboxImage = "node:22-bookworm";
export const defaultSandboxVolume = "anvia-workspace";
export const defaultSandboxHubPort = 8787;
export const defaultSandboxId = "sandbox-1";

export function isSandboxMode(value: string): value is SandboxMode {
  return (sandboxModeNames as readonly string[]).includes(value);
}

export function isSandboxWorkspaceType(value: string): value is SandboxWorkspaceType {
  return (sandboxWorkspaceTypes as readonly string[]).includes(value);
}

export function isSandboxNetworkMode(value: string): value is SandboxNetworkMode {
  return (sandboxNetworkModes as readonly string[]).includes(value);
}

export function isSandboxPullPolicy(value: string): value is SandboxPullPolicy {
  return (sandboxPullPolicies as readonly string[]).includes(value);
}
