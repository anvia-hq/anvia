import { readFileSync } from "node:fs";

import { createCli, type CliRunOptions } from "./core/router";
import type { DomainDefinition } from "./core/types";
import { memoryDomain } from "./domains/memory/commands";
import { sandboxDomain } from "./domains/sandbox/commands";
import { skillsDomain } from "./domains/skills/commands";
import { uiDomain } from "./domains/ui/commands";

export const anviaCliDomains: DomainDefinition[] = [
  memoryDomain,
  sandboxDomain,
  uiDomain,
  skillsDomain,
];

export function cliPackageVersion(): string {
  const manifestUrl = new URL("../package.json", import.meta.url);
  const manifest = JSON.parse(readFileSync(manifestUrl, "utf8")) as { version?: unknown };

  return typeof manifest.version === "string" ? manifest.version : "0.0.0";
}

export function createAnviaCli(domains: DomainDefinition[] = anviaCliDomains) {
  return createCli({
    name: "anvia",
    version: cliPackageVersion(),
    description: "CLI and interactive wizards for the Anvia ecosystem.",
    domains,
  });
}

export async function runCli(args: string[], options: CliRunOptions = {}): Promise<void> {
  const cli = createAnviaCli();

  await cli.run(args, options);
}
