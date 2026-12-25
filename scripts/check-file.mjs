import { statSync } from "node:fs";

if (!statSync(process.argv[2], { throwIfNoEntry: false })?.isFile()) process.exitCode = 1;
