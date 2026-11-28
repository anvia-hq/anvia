import { cpSync, mkdirSync, readdirSync, rmSync } from "node:fs";

const source = new URL("../../../skills/", import.meta.url);
const destination = new URL("../dist/skills/", import.meta.url);
const excludedSkills = new Set(["release-notes"]);

rmSync(destination, { force: true, recursive: true });
mkdirSync(destination, { recursive: true });

for (const entry of readdirSync(source, { withFileTypes: true })) {
  if (entry.isDirectory() && !excludedSkills.has(entry.name)) {
    cpSync(new URL(`${entry.name}/`, source), new URL(`${entry.name}/`, destination), {
      recursive: true,
    });
  }
}
