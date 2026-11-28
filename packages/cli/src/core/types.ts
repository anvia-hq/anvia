export type PackageManager = "pnpm" | "npm" | "yarn" | "bun";

export type UiFramework = "next" | "vite" | "unknown";

export type ProjectContext = {
  cwd: string;
  packageManager: PackageManager;
  hasPackageJson: boolean;
  packageName?: string;
  framework: UiFramework;
  hasTypeScript: boolean;
  installedAnviaPackages: string[];
  dependencies: Record<string, string>;
};

export type PromptOption<Value extends string = string> = {
  value: Value;
  label: string;
  hint?: string;
};

export type PromptAdapter = {
  intro(title: string): void;
  outro(message: string): void;
  cancel(message: string): void;
  note(message: string, title?: string): void;
  info(message: string): void;
  success(message: string): void;
  warn(message: string): void;
  error(message: string): void;
  select<Value extends string>(options: {
    message: string;
    options: PromptOption<Value>[];
    initialValue?: Value;
  }): Promise<Value>;
  multiselect<Value extends string>(options: {
    message: string;
    options: PromptOption<Value>[];
    initialValues?: Value[];
    required?: boolean;
  }): Promise<Value[]>;
  confirm(options: { message: string; initialValue?: boolean }): Promise<boolean>;
  text(options: {
    message: string;
    placeholder?: string;
    defaultValue?: string;
    initialValue?: string;
    validate?: (value: string) => string | undefined;
  }): Promise<string>;
};

export type CliRuntime = {
  cwd: string;
  interactive: boolean;
  json: boolean;
  prompts: PromptAdapter;
  writeStdout(line: string): void;
  writeStderr(line: string): void;
  setExitCode(code: number): void;
};

export type CommandOptionSpec = {
  type: "boolean" | "string";
  short?: string;
  description: string;
  valueName?: string;
};

export type ParsedOptionValues = Record<string, string | boolean | undefined>;

export type CommandContext = {
  runtime: CliRuntime;
  project: ProjectContext;
  positionals: string[];
  values: ParsedOptionValues;
};

export type CommandDefinition = {
  name: string;
  description: string;
  usage?: string;
  options?: Record<string, CommandOptionSpec>;
  /** Forward raw command arguments directly as `positionals` without strict option parsing. */
  passthroughArgs?: boolean;
  run(context: CommandContext): Promise<void>;
};

export type DomainDefinition = {
  name: string;
  label: string;
  description: string;
  commands: CommandDefinition[];
};
