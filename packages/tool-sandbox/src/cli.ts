#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { lstat, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertDockerCli } from "./docker-cli";
import {
  renderSandboxImageContext,
  resolveSandboxImageSpec,
  type SandboxImageFeature,
  type SandboxImageInput,
  type SandboxImageManifest,
  type SandboxImageRuntime,
  type SandboxImageVersions,
  unpinnedSandboxImagePackages,
} from "./image-builder";
import { desktopShellFiles } from "./desktop-shell";

interface CliOptions {
  command?: string;
  from?: string;
  name?: string;
  tag?: string;
  output?: string;
  runtimes: SandboxImageRuntime[];
  features: SandboxImageFeature[];
  apt: string[];
  npm: string[];
  uv: string[];
  versions: Partial<SandboxImageVersions>;
  dockerPath: string;
  build: boolean;
  buildExplicit: boolean;
  dryRun: boolean;
  force: boolean;
  help: boolean;
  version: boolean;
}

export interface SandboxImageCliIo {
  log(message: string): void;
  warn(message: string): void;
  error(message: string): void;
  stdout(chunk: Uint8Array): void;
  stderr(chunk: Uint8Array): void;
}

export interface SandboxImagePromptResult {
  name: string;
  runtimes: SandboxImageRuntime[];
  features: SandboxImageFeature[];
  apt: string[];
  npm: string[];
  uv: string[];
  tag?: string;
  output?: string;
  build: boolean;
}

export interface SandboxImageCliDependencies {
  isTTY?: boolean;
  packageVersion?: string;
  prompt?: (options: Readonly<CliOptions>) => Promise<SandboxImagePromptResult | undefined>;
  buildImage?: (input: {
    contextPath: string;
    tag: string;
    dockerPath: string;
    io: SandboxImageCliIo;
  }) => Promise<void>;
}

const generatedFileNames = new Set([
  ".dockerignore",
  "Dockerfile",
  "anvia-sandbox.json",
  "package.json",
  "pyproject.toml",
  ...desktopShellFiles.map((file) => file.name),
]);

const commonAptPackages = [
  { value: "git", label: "Git", hint: "Source control and repository operations" },
  { value: "curl", label: "curl", hint: "HTTP downloads and API debugging" },
  { value: "jq", label: "jq", hint: "JSON processing from the shell" },
  { value: "ffmpeg", label: "FFmpeg", hint: "Audio and video processing" },
  { value: "imagemagick", label: "ImageMagick", hint: "Image conversion and editing" },
  { value: "poppler-utils", label: "Poppler tools", hint: "PDF inspection and conversion" },
  { value: "libreoffice", label: "LibreOffice", hint: "Large; office document conversion" },
] as const;

const commonNpmPackages = [
  { value: "pdfkit@0.19.1", label: "PDFKit", hint: "Generate PDF documents" },
  { value: "sharp@0.35.3", label: "Sharp", hint: "Resize and transform images" },
  { value: "exceljs@4.4.0", label: "ExcelJS", hint: "Read and write Excel workbooks" },
  { value: "docx@9.7.1", label: "docx", hint: "Generate Word documents" },
  { value: "pptxgenjs@4.0.1", label: "PptxGenJS", hint: "Generate PowerPoint presentations" },
] as const;

const commonUvPackages = [
  { value: "httpx==0.28.1", label: "HTTPX", hint: "Modern HTTP client" },
  { value: "beautifulsoup4==4.15.0", label: "Beautiful Soup", hint: "HTML and XML parsing" },
  { value: "scipy==1.18.0", label: "SciPy", hint: "Scientific computing" },
  { value: "scikit-learn==1.9.0", label: "scikit-learn", hint: "Machine learning utilities" },
  { value: "polars==1.42.1", label: "Polars", hint: "Fast dataframe processing" },
] as const;

const defaultIo: SandboxImageCliIo = {
  log: console.log,
  warn: console.warn,
  error: console.error,
  stdout: (chunk) => process.stdout.write(chunk),
  stderr: (chunk) => process.stderr.write(chunk),
};

export async function runCli(
  argv: string[] = process.argv.slice(2),
  cwd = process.cwd(),
  io: SandboxImageCliIo = defaultIo,
  dependencies: SandboxImageCliDependencies = {},
): Promise<number> {
  let options: CliOptions;
  try {
    options = parseArgs(argv);
  } catch (error) {
    io.error(errorMessage(error));
    io.log(helpText());
    return 1;
  }

  if (options.version) {
    io.log(dependencies.packageVersion ?? (await readPackageVersion()));
    return 0;
  }

  if (options.help || options.command === undefined) {
    io.log(helpText());
    return 0;
  }

  if (options.command !== "create-image") {
    io.error(`Unknown command: ${options.command}`);
    io.log(helpText());
    return 1;
  }

  try {
    let input: SandboxImageInput;
    let defaultOutput: string | undefined;

    if (options.from !== undefined) {
      const loaded = await loadManifestFromPath(path.resolve(cwd, options.from));
      defaultOutput = loaded.directory;
      input = mergeManifestWithFlags(loaded.manifest, options);
    } else {
      const shouldPrompt =
        options.name === undefined ||
        (options.runtimes.length === 0 &&
          options.features.length === 0 &&
          options.npm.length === 0 &&
          options.uv.length === 0);

      if (shouldPrompt) {
        const isTTY = dependencies.isTTY ?? (process.stdin.isTTY && process.stdout.isTTY);

        if (!isTTY) {
          throw new Error(
            "Non-interactive create-image requires --name and at least one --runtime or --feature (or --from <dir|manifest>).",
          );
        }

        const prompt = dependencies.prompt ?? promptForImage;
        const result = await prompt(options);

        if (result === undefined) return 130;

        options = applyPromptResult(options, result);
      }

      input = {
        name: required(options.name, "Image name is required."),
        runtimes: options.runtimes,
        features: options.features,
        packages: {
          apt: options.apt,
          npm: options.npm,
          uv: options.uv,
        },
        versions: options.versions,
      };

      if (options.tag !== undefined) input.tag = options.tag;
    }

    const spec = resolveSandboxImageSpec(input);
    const packageVersion = dependencies.packageVersion ?? (await readPackageVersion());
    const context = renderSandboxImageContext(spec, packageVersion);
    const outputPath = path.resolve(
      cwd,
      options.output ?? defaultOutput ?? path.join(".anvia", "sandbox-images", spec.name),
    );
    const displayPath = relativeDisplayPath(cwd, outputPath);
    const unpinned = unpinnedSandboxImagePackages(spec);

    if (unpinned.length > 0) {
      io.warn(`Unpinned custom packages may change on rebuild: ${unpinned.join(", ")}`);
    }

    if (options.dryRun) {
      printDryRun(context.files, displayPath, spec.tag, io);
      return 0;
    }

    await writeImageContext(outputPath, context.manifest, context.files, options.force);
    io.log(`Created ${displayPath}`);

    if (!options.build) {
      io.log("");
      io.log("Build later:");
      io.log(`  ${shellCommand([options.dockerPath, "build", "--tag", spec.tag, displayPath])}`);
      printUsageSnippet(spec.tag, spec.features.includes("desktop"), io);
      return 0;
    }

    const buildImage = dependencies.buildImage ?? buildDockerImage;
    await buildImage({
      contextPath: outputPath,
      tag: spec.tag,
      dockerPath: options.dockerPath,
      io,
    });
    io.log(`Built ${spec.tag}`);
    printUsageSnippet(spec.tag, spec.features.includes("desktop"), io);
    return 0;
  } catch (error) {
    io.error(errorMessage(error));
    return 1;
  }
}

async function promptForImage(
  options: Readonly<CliOptions>,
): Promise<SandboxImagePromptResult | undefined> {
  assertInteractiveNodeVersion();
  const prompts = await import("@clack/prompts");
  prompts.intro("Create an Anvia sandbox image");

  const nameResult =
    options.name ??
    (await prompts.text({
      message: "Image name",
      placeholder: "reports",
      validate: (value) =>
        /^[a-z0-9][a-z0-9-]{0,62}$/.test(value ?? "")
          ? undefined
          : "Use 1-63 lowercase letters, numbers, or hyphens.",
    }));

  if (prompts.isCancel(nameResult)) return cancelPrompt(prompts);

  const name = promptString(nameResult, "Image name");

  let runtimes = [...options.runtimes];
  let features = [...options.features];

  if (
    runtimes.length === 0 &&
    features.length === 0 &&
    options.npm.length === 0 &&
    options.uv.length === 0
  ) {
    while (true) {
      const capabilities = await prompts.multiselect<SandboxImageRuntime | SandboxImageFeature>({
        message: "Select runtimes and features",
        required: true,
        options: [
          { value: "node", label: "Node.js", hint: "Includes npm and pnpm" },
          { value: "bun", label: "Bun", hint: "Includes bun and bunx" },
          { value: "python", label: "Python", hint: "Includes uv and uvx" },
          {
            value: "artifacts",
            label: "Reporting and artifacts",
            hint: "Adds Python automatically",
          },
          {
            value: "desktop",
            label: "Remote desktop",
            hint: "Adds Node.js; runs the daemon for the remote runtime",
          },
          {
            value: "desktop-shell",
            label: "Remote desktop with dock, terminal and browser",
            hint: "Implies Remote desktop; adds a dock, Chromium, terminal and file manager",
          },
          {
            value: "playwright",
            label: "Playwright + Chromium",
            hint: "Adds Node.js automatically",
          },
        ],
      });

      if (prompts.isCancel(capabilities)) return cancelPrompt(prompts);

      if (
        (capabilities.includes("desktop") || capabilities.includes("desktop-shell")) &&
        capabilities.includes("playwright")
      ) {
        prompts.log.warn("The desktop feature cannot be combined with playwright. Choose one.");
        continue;
      }

      runtimes = capabilities.filter(isRuntime);
      features = capabilities.filter(isFeature);
      break;
    }
  }

  const aptResult = await selectCommonPackages(
    prompts,
    "Select common apt tools (optional)",
    commonAptPackages,
    options.apt,
  );

  if (aptResult === undefined) return cancelPrompt(prompts);

  const hasJsRuntime =
    runtimes.includes("node") ||
    runtimes.includes("bun") ||
    features.includes("playwright") ||
    features.includes("desktop") ||
    features.includes("desktop-shell") ||
    options.npm.length > 0;
  const npmResult = hasJsRuntime
    ? await selectCommonPackages(
        prompts,
        "Select common npm libraries (optional)",
        commonNpmPackages,
        options.npm,
      )
    : [...options.npm];

  if (npmResult === undefined) return cancelPrompt(prompts);

  const hasPythonRuntime =
    runtimes.includes("python") || features.includes("artifacts") || options.uv.length > 0;
  const uvResult = hasPythonRuntime
    ? await selectCommonPackages(
        prompts,
        "Select common Python libraries with uv (optional)",
        commonUvPackages,
        options.uv,
      )
    : [...options.uv];

  if (uvResult === undefined) return cancelPrompt(prompts);

  const tagResult =
    options.tag ??
    (await prompts.text({
      message: "Docker image tag",
      initialValue: `anvia-sandbox-${name}:latest`,
    }));

  if (prompts.isCancel(tagResult)) return cancelPrompt(prompts);

  const outputResult =
    options.output ??
    (await prompts.text({
      message: "Generated source directory",
      initialValue: path.join(".anvia", "sandbox-images", name),
    }));

  if (prompts.isCancel(outputResult)) return cancelPrompt(prompts);

  const buildResult = options.buildExplicit
    ? options.build
    : await prompts.confirm({ message: "Build the image now?", initialValue: true });

  if (prompts.isCancel(buildResult)) return cancelPrompt(prompts);

  const confirmed = await prompts.confirm({
    message: "Create this sandbox image?",
    initialValue: true,
  });

  if (prompts.isCancel(confirmed) || !confirmed) return cancelPrompt(prompts);

  prompts.outro("Configuration ready");
  return {
    name,
    runtimes,
    features,
    apt: aptResult,
    npm: npmResult,
    uv: uvResult,
    tag: promptString(tagResult, "Docker image tag"),
    output: promptString(outputResult, "Generated source directory"),
    build: promptBoolean(buildResult, "Build selection"),
  };
}

async function selectCommonPackages(
  prompts: typeof import("@clack/prompts"),
  message: string,
  options: readonly { value: string; label: string; hint: string }[],
  existing: readonly string[],
): Promise<string[] | undefined> {
  const commonValues = new Set(options.map((option) => option.value));
  const result = await prompts.multiselect<string>({
    message,
    required: false,
    options: [...options],
    initialValues: existing.filter((value) => commonValues.has(value)),
  });

  if (prompts.isCancel(result)) return undefined;

  return [...new Set([...existing, ...result])];
}

function cancelPrompt(prompts: typeof import("@clack/prompts")): undefined {
  prompts.cancel("Image creation cancelled.");
  return undefined;
}

async function buildDockerImage(input: {
  contextPath: string;
  tag: string;
  dockerPath: string;
  io: SandboxImageCliIo;
}): Promise<void> {
  await assertDockerCli(["build", "--tag", input.tag, input.contextPath], {
    dockerPath: input.dockerPath,
    onStdout: input.io.stdout,
    onStderr: input.io.stderr,
  });
}

async function writeImageContext(
  outputPath: string,
  manifest: SandboxImageManifest,
  files: ReadonlyMap<string, string>,
  force: boolean,
): Promise<void> {
  const outputStat = await safeLstat(outputPath);

  if (outputStat?.isSymbolicLink()) {
    throw new Error(`Refusing to write through symlink: ${outputPath}`);
  }

  if (outputStat !== undefined) {
    if (!outputStat.isDirectory()) throw new Error(`Output path is not a directory: ${outputPath}`);

    const previousManifest = await readGeneratedManifest(outputPath);

    if (previousManifest === undefined) {
      throw new Error(
        `Output directory already exists but was not generated by @anvia/sandbox: ${outputPath}`,
      );
    }

    if (!force) throw new Error(`Output directory already exists. Use --force to regenerate it.`);

    for (const filename of previousManifest.generatedFiles) {
      const target = path.join(outputPath, filename);
      const targetStat = await safeLstat(target);

      if (targetStat?.isSymbolicLink()) throw new Error(`Refusing to replace symlink: ${target}`);

      if (targetStat !== undefined) await rm(target);
    }
  } else {
    await mkdir(outputPath, { recursive: true });
  }

  for (const [filename, content] of files) {
    if (!generatedFileNames.has(filename))
      throw new Error(`Unexpected generated filename: ${filename}`);

    const target = path.join(outputPath, filename);
    const targetStat = await safeLstat(target);

    if (targetStat?.isSymbolicLink()) throw new Error(`Refusing to replace symlink: ${target}`);

    await writeFile(target, content, "utf8");
  }

  if (!files.has("anvia-sandbox.json") || manifest.generatedFiles.length !== files.size) {
    throw new Error("Generated image context manifest is inconsistent.");
  }
}

async function readGeneratedManifest(
  outputPath: string,
): Promise<SandboxImageManifest | undefined> {
  const manifestPath = path.join(outputPath, "anvia-sandbox.json");
  const stat = await safeLstat(manifestPath);

  if (stat === undefined) return undefined;

  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error(`Invalid generated manifest: ${manifestPath}`);
  }

  let value: unknown;
  try {
    value = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch (error) {
    throw new Error(`Unable to read generated manifest: ${manifestPath}`, { cause: error });
  }

  if (!isGeneratedManifest(value)) {
    throw new Error(
      `Output manifest is not recognized as an @anvia/sandbox manifest: ${manifestPath}`,
    );
  }

  return value;
}

function isGeneratedManifest(value: unknown): value is SandboxImageManifest {
  if (typeof value !== "object" || value === null) return false;

  const record = value as Record<string, unknown>;
  const generatedBy = record.generatedBy as Record<string, unknown> | undefined;
  const files = record.generatedFiles;
  return (
    record.schemaVersion === 1 &&
    generatedBy?.package === "@anvia/sandbox" &&
    Array.isArray(files) &&
    files.every((file) => typeof file === "string" && generatedFileNames.has(file))
  );
}

async function safeLstat(target: string) {
  try {
    return await lstat(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;

    throw error;
  }
}

function printDryRun(
  files: ReadonlyMap<string, string>,
  outputPath: string,
  tag: string,
  io: SandboxImageCliIo,
): void {
  io.log(`Would create ${outputPath}`);
  for (const [filename, content] of files) {
    io.log("");
    io.log(`--- ${filename}`);
    io.log(content.trimEnd());
  }
  io.log("");
  io.log(`Would build ${tag}`);
}

function printUsageSnippet(tag: string, desktop: boolean, io: SandboxImageCliIo): void {
  io.log("");

  if (desktop) {
    io.log("This image runs the Anvia daemon, which dials out to a RemoteSandboxHub:");
    io.log(`  docker run --rm -e ANVIA_CONTROL_URL=wss://hub.example.com/daemon \\`);
    io.log(`    -e ANVIA_SANDBOX_TOKEN=... ${tag}`);
    io.log(
      `Check it first with: docker run --rm ${tag} anvia-sandbox-daemon --check --require=desktop`,
    );
    return;
  }

  io.log("Use with @anvia/sandbox:");
  io.log('  import { DockerSandboxClient } from "@anvia/sandbox";');
  io.log("");
  io.log("  const client = new DockerSandboxClient();");
  io.log("  await using sandbox = await client.createSandbox({");
  io.log(`    image: ${JSON.stringify(tag)},`);
  io.log('    workspace: { type: "ephemeral" },');
  io.log('    network: { mode: "none" },');
  io.log("  });");
}

function applyPromptResult(options: CliOptions, result: SandboxImagePromptResult): CliOptions {
  const next: CliOptions = {
    ...options,
    name: result.name,
    runtimes: result.runtimes,
    features: result.features,
    apt: result.apt,
    npm: result.npm,
    uv: result.uv,
    build: result.build,
    buildExplicit: true,
  };

  if (result.tag !== undefined) next.tag = result.tag;

  if (result.output !== undefined) next.output = result.output;

  return next;
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    runtimes: [],
    features: [],
    apt: [],
    npm: [],
    uv: [],
    versions: {},
    dockerPath: "docker",
    build: true,
    buildExplicit: false,
    dryRun: false,
    force: false,
    help: false,
    version: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index] ?? "";

    if (!argument.startsWith("-")) {
      if (options.command !== undefined) throw new Error(`Unexpected argument: ${argument}`);

      options.command = argument;
      continue;
    }

    const [flag, inlineValue] = splitFlag(argument);
    const value = () => inlineValue ?? required(argv[++index], `${flag} requires a value.`);
    switch (flag) {
      case "-h":
      case "--help":
        rejectInlineValue(flag, inlineValue);
        options.help = true;
        break;
      case "-v":
      case "--version":
        rejectInlineValue(flag, inlineValue);
        options.version = true;
        break;
      case "--from":
        options.from = value();
        break;
      case "--name":
        options.name = value();
        break;
      case "--tag":
        options.tag = value();
        break;
      case "--output":
        options.output = value();
        break;
      case "--runtime":
        options.runtimes.push(parseRuntime(value()));
        break;
      case "--feature":
        options.features.push(parseFeature(value()));
        break;
      case "--apt":
        options.apt.push(value());
        break;
      case "--npm":
        options.npm.push(value());
        break;
      case "--uv":
        options.uv.push(value());
        break;
      case "--node-version":
        options.versions.node = value();
        break;
      case "--pnpm-version":
        options.versions.pnpm = value();
        break;
      case "--bun-version":
        options.versions.bun = value();
        break;
      case "--python-version":
        options.versions.python = value();
        break;
      case "--uv-version":
        options.versions.uv = value();
        break;
      case "--playwright-version":
        options.versions.playwright = value();
        break;
      case "--docker-path":
        options.dockerPath = value();
        break;
      case "--no-build":
        rejectInlineValue(flag, inlineValue);
        options.build = false;
        options.buildExplicit = true;
        break;
      case "--dry-run":
        rejectInlineValue(flag, inlineValue);
        options.dryRun = true;
        break;
      case "--force":
        rejectInlineValue(flag, inlineValue);
        options.force = true;
        break;
      default:
        throw new Error(`Unknown option: ${flag}`);
    }
  }
  return options;
}

function splitFlag(argument: string): [string, string | undefined] {
  const separator = argument.indexOf("=");
  return separator === -1
    ? [argument, undefined]
    : [argument.slice(0, separator), argument.slice(separator + 1)];
}

function rejectInlineValue(flag: string, value: string | undefined): void {
  if (value !== undefined) throw new Error(`${flag} does not accept a value.`);
}

function parseRuntime(value: string): SandboxImageRuntime {
  if (isRuntime(value)) return value;

  throw new Error(`Unknown runtime: ${value}. Expected node, bun, or python.`);
}

function parseFeature(value: string): SandboxImageFeature {
  if (isFeature(value)) return value;

  throw new Error(
    `Unknown feature: ${value}. Expected artifacts, desktop, desktop-shell, or playwright.`,
  );
}

function isRuntime(value: string): value is SandboxImageRuntime {
  return value === "node" || value === "bun" || value === "python";
}

function isFeature(value: string): value is SandboxImageFeature {
  return (
    value === "artifacts" ||
    value === "desktop" ||
    value === "desktop-shell" ||
    value === "playwright"
  );
}

function assertInteractiveNodeVersion(): void {
  const [major = 0, minor = 0] = process.versions.node.split(".").map(Number);

  if (major < 20 || (major === 20 && minor < 12)) {
    throw new Error("The interactive create-image wizard requires Node.js 20.12 or newer.");
  }
}

async function readPackageVersion(): Promise<string> {
  const packageJson = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url), "utf8"),
  ) as {
    version?: unknown;
  };
  return typeof packageJson.version === "string" ? packageJson.version : "unknown";
}

function relativeDisplayPath(cwd: string, target: string): string {
  const relative = path.relative(cwd, target);
  return relative && !relative.startsWith("..") ? relative.split(path.sep).join("/") : target;
}

function shellCommand(args: readonly string[]): string {
  return args.map(shellArgument).join(" ");
}

function shellArgument(value: string): string {
  if (/^[a-zA-Z0-9_./:@+-]+$/.test(value)) return value;

  return `'${value.replaceAll("'", `'"'"'`)}'`;
}

function required<T>(value: T | undefined, message: string): T {
  if (value === undefined || value === "") throw new Error(message);

  return value;
}

function promptString(value: unknown, name: string): string {
  if (typeof value !== "string") throw new TypeError(`${name} must be a string.`);

  return value;
}

function promptBoolean(value: unknown, name: string): boolean {
  if (typeof value !== "boolean") throw new TypeError(`${name} must be a boolean.`);

  return value;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown sandbox CLI error";
}

async function loadManifestFromPath(
  sourcePath: string,
): Promise<{ directory: string; manifest: SandboxImageManifest }> {
  const stat = await safeLstat(sourcePath);

  if (stat === undefined) throw new Error(`Manifest path does not exist: ${sourcePath}`);

  if (stat.isSymbolicLink())
    throw new Error(`Refusing to read manifest through symlink: ${sourcePath}`);

  const directory = stat.isDirectory() ? sourcePath : path.dirname(sourcePath);
  const manifestPath = stat.isDirectory()
    ? path.join(sourcePath, "anvia-sandbox.json")
    : sourcePath;
  const manifestStat = await safeLstat(manifestPath);

  if (manifestStat === undefined) {
    throw new Error(`Manifest file not found: ${manifestPath}`);
  }

  if (manifestStat.isSymbolicLink() || !manifestStat.isFile()) {
    throw new Error(`Invalid generated manifest: ${manifestPath}`);
  }

  let value: unknown;
  try {
    value = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch (error) {
    throw new Error(`Unable to read generated manifest: ${manifestPath}`, { cause: error });
  }

  if (!isGeneratedManifest(value)) {
    throw new Error(
      `Output manifest is not recognized as an @anvia/sandbox manifest: ${manifestPath}`,
    );
  }

  return { directory, manifest: value };
}

function mergeManifestWithFlags(
  manifest: SandboxImageManifest,
  options: CliOptions,
): SandboxImageInput {
  const manifestPackages =
    typeof manifest.packages === "object" && manifest.packages !== null
      ? manifest.packages
      : undefined;
  const input: SandboxImageInput = {
    name: options.name ?? manifest.name,
    runtimes: [...(manifest.runtimes ?? []), ...options.runtimes],
    features: [...(manifest.features ?? []), ...options.features],
    packages: {
      apt: [...(manifestPackages?.apt ?? []), ...options.apt],
      npm: [...(manifestPackages?.npm ?? []), ...options.npm],
      uv: [...(manifestPackages?.uv ?? []), ...options.uv],
    },
    versions: {
      ...manifest.versions,
      ...options.versions,
    },
  };

  if (options.tag !== undefined) input.tag = options.tag;
  else if (typeof manifest.tag === "string" && manifest.tag.length > 0) input.tag = manifest.tag;

  return input;
}

function helpText(): string {
  return `Usage:
  pnpm dlx @anvia/sandbox create-image [options]

Options:
  --from <dir|manifest>          Regenerate from an existing anvia-sandbox.json manifest
  --name <slug>                  Image profile name
  --runtime <node|bun|python>    Runtime to include; repeatable
  --feature <artifacts|desktop|desktop-shell|playwright>
                                 Curated feature to include; repeatable
  --apt <package>                Additional apt package; repeatable
  --npm <package[@version]>      Additional npm package; repeatable
  --uv <requirement>             Additional Python package installed with uv; repeatable
  --tag <tag>                    Local image tag
  --output <directory>           Generated context directory
  --node-version <version>       Override Node.js version
  --pnpm-version <version>       Override pnpm version
  --bun-version <version>        Override Bun version
  --python-version <version>     Override Python version
  --uv-version <version>         Override uv version
  --playwright-version <version> Override Playwright and browser image version
  --docker-path <path>           Docker CLI path (default: docker)
  --no-build                     Generate files without building
  --dry-run                      Print generated files without writing or building
  --force                        Regenerate a context previously created by this CLI
  -v, --version                  Show package version
  -h, --help                     Show this help

Examples:
  pnpm dlx @anvia/sandbox create-image
  pnpm dlx @anvia/sandbox create-image --name reports --feature artifacts
  pnpm dlx @anvia/sandbox create-image --from .anvia/sandbox-images/reports --force
  pnpm dlx @anvia/sandbox create-image --name browser --runtime bun --feature playwright`;
}

export function isCliEntryPoint(moduleUrl: string, invokedPath: string | undefined): boolean {
  if (invokedPath === undefined) return false;

  try {
    return realpathSync(path.resolve(invokedPath)) === realpathSync(fileURLToPath(moduleUrl));
  } catch {
    return false;
  }
}

if (isCliEntryPoint(import.meta.url, process.argv[1])) {
  runCli().then((code) => {
    process.exitCode = code;
  });
}
