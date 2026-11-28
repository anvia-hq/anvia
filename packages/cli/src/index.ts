export { detectPackageManager, detectProjectContext } from "./core/context";
export { loadTsConfig, parseJsonc, stripJsonc, type ResolvedTsConfig } from "./core/jsonc";
export {
  formatDisplayPath,
  formatPlanLines,
  renderJson,
  renderPlanPreview,
  renderPlanResult,
} from "./core/output";
export {
  installPackages,
  packageExecCommand,
  packageInstallCommand,
  type CommandInvocation,
} from "./core/pkg-manager";
export {
  emptyPlanExecutionResult,
  evaluatePlan,
  executePlan,
  type ActionPlan,
  type EvaluatedPlanItem,
  type InstallPackagesAction,
  type PatchMarkedSectionAction,
  type PlanAction,
  type PlanExecutionResult,
  type PlannedActionStatus,
  type RunTaskAction,
  type WriteFileAction,
} from "./core/plan";
export { CliCancelError, createClackPrompts, createPlainPrompts } from "./core/prompts";
export {
  CliUsageError,
  createCli,
  formatCommandHelp,
  formatDomainHelp,
  formatRootHelp,
  type CliConfig,
  type CliRunOptions,
} from "./core/router";
export type {
  CliRuntime,
  CommandContext,
  CommandDefinition,
  CommandOptionSpec,
  DomainDefinition,
  PackageManager,
  ParsedOptionValues,
  ProjectContext,
  PromptAdapter,
  PromptOption,
  UiFramework,
} from "./core/types";

export {
  initSkills,
  inspectInstalledSkills,
  planSkillsSync,
  updateSkills,
  type SkillsPlanResult,
} from "./domains/skills/actions";
export { skillsDomain } from "./domains/skills/commands";
export {
  bundledSkillsDirectory,
  collectSkillFiles,
  detectInstalledSkillTargets,
  normalizeSkillsDir,
  skillDescription,
  skillNames,
  skillsTargetDirectory,
} from "./domains/skills/discovery";
export {
  isSkillsTarget,
  skillsTargetNames,
  type InstalledSkillFile,
  type InstalledSkillReport,
  type SkillFileStatus,
  type SkillsOptions,
  type SkillsTarget,
} from "./domains/skills/types";

export {
  inspectInstalledUiItems,
  planUiUpdate,
  updateUiItems,
  type InstalledFileStatus,
  type InstalledItemFile,
  type InstalledItemReport,
  type UiInspectOptions,
} from "./domains/ui/actions";
export {
  closestRegistryItemName,
  isRegistryItemName,
  registryCatalog,
  registryItemNames,
  type RegistryCatalogEntry,
  type RegistryCss,
  type RegistryItemName,
} from "./domains/ui/catalog";
export { uiDomain } from "./domains/ui/commands";
export {
  bundledRegistryDirectory,
  createRegistryItem,
  resolveComponentsDirectory,
  type AnviaRegistryItem,
  type RegistryFile,
} from "./domains/ui/registry";
export {
  addUiRegistryItem,
  initUiProject,
  type UiAddOptions,
  type UiInitOptions,
} from "./domains/ui/shadcn";

export { anviaCliDomains, cliPackageVersion, createAnviaCli, runCli } from "./program";
