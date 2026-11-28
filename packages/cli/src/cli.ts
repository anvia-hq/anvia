#!/usr/bin/env node
import { CliCancelError } from "./core/prompts";
import { runCli } from "./program";

try {
  await runCli(process.argv.slice(2));
} catch (error) {
  if (error instanceof CliCancelError) {
    process.exitCode = 130;
  } else {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
