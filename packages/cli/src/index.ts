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
  resolvePackageCliEntry,
  type CommandInvocation,
} from "./core/pkg-manager";
export { normalizeProjectRelativePath } from "./core/paths";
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
  type RegistryPackageKey,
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

export {
  initMemory,
  missingMemoryPackages,
  planMemoryInit,
  type MemoryInitOptions,
  type MemoryPlanResult,
} from "./domains/memory/actions";
export {
  isMemoryBackendName,
  memoryBackendCatalog,
  memoryBackendNames,
  type MemoryBackendCatalogEntry,
  type MemoryBackendName,
  type PrismaMajorVersion,
  type SchemaPlacementMode,
} from "./domains/memory/catalog";
export {
  checkMemorySetup,
  supportsUnflaggedNodeSqlite,
  type MemoryCheckItem,
  type MemoryCheckOptions,
  type MemoryCheckReport,
  type MemoryCheckStatus,
} from "./domains/memory/check";
export { memoryDomain } from "./domains/memory/commands";
export {
  buildDrizzleSchemaCliArgs,
  buildPrismaSchemaCliArgs,
  runDrizzleSchemaCli,
  runPrismaSchemaCli,
  type DrizzleSchemaCliOptions,
  type PrismaSchemaCliOptions,
} from "./domains/memory/delegate";
export {
  defaultMemoryHelperPath,
  detectDrizzleSchemaPath,
  detectInstalledMemoryBackends,
  detectPrismaContractPath,
  detectPrismaMajorVersion,
  detectPrismaSchemaPath,
  detectRecommendedMemoryBackend,
  hasDrizzleMemorySchema,
  hasPrisma7MemoryModels,
  hasPrisma8MemoryModels,
  validateEnvVarName,
  validatePrisma8ContractPath,
} from "./domains/memory/detect";
export {
  renderMemoryHelperFile,
  renderPostgresEnvSection,
  renderSqliteGitignoreSection,
  type MemoryTemplateOptions,
} from "./domains/memory/templates";

export {
  initSandbox,
  missingSandboxPackages,
  planSandboxInit,
  type SandboxInitOptions,
  type SandboxPlanResult,
} from "./domains/sandbox/actions";
export {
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
  type SandboxModeCatalogEntry,
  type SandboxNetworkMode,
  type SandboxPullPolicy,
  type SandboxWorkspaceType,
} from "./domains/sandbox/catalog";
export {
  checkSandboxSetup,
  supportsSandboxNodeVersion,
  type SandboxCheckItem,
  type SandboxCheckOptions,
  type SandboxCheckProbes,
  type SandboxCheckReport,
  type SandboxCheckStatus,
} from "./domains/sandbox/check";
export { sandboxDomain } from "./domains/sandbox/commands";
export {
  probeDockerCli,
  probeDockerDaemon,
  probeDockerImage,
  resolveSandboxCliEntry,
  runSandboxCreateImageCli,
  type DockerProbeResult,
  type SandboxImageCliOptions,
} from "./domains/sandbox/delegate";
export {
  defaultSandboxHelperPath,
  detectRecommendedSandboxMode,
  detectSandboxImageManifests,
  isSandboxInstalled,
  normalizeSandboxOutputPath,
  readSandboxEnvValues,
  validateDockerImageRef,
  validateDockerVolumeName,
  validateHubPort,
  validateSandboxId,
} from "./domains/sandbox/detect";
export {
  renderRemoteSandboxEnvSection,
  renderSandboxHelperFile,
  sandboxEnvSectionEnd,
  sandboxEnvSectionStart,
  type SandboxTemplateOptions,
} from "./domains/sandbox/templates";

export { anviaCliDomains, cliPackageVersion, createAnviaCli, runCli } from "./program";
