import {
  assertIndependentVersioning,
  assertWorkspaceInternalDependencies,
  findPublicPackages,
  readReleasePlan,
  resolveChangesetBin,
  run,
} from "./release-train.mjs";

const root = process.cwd();
const packages = findPublicPackages(root);
assertIndependentVersioning(root, packages);
assertWorkspaceInternalDependencies(packages);
readReleasePlan(root);
run(process.execPath, [resolveChangesetBin(), "version"], root);
