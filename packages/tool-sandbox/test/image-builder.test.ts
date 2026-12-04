import { describe, expect, it } from "vitest";
import {
  renderSandboxImageContext,
  resolveSandboxImageSpec,
  unpinnedSandboxImagePackages,
} from "../src/image-builder";

describe("sandbox image builder", () => {
  it("normalizes composable features and their runtime dependencies", () => {
    const spec = resolveSandboxImageSpec({
      name: "creative-suite",
      runtimes: ["bun"],
      features: ["playwright", "artifacts"],
      packages: {
        apt: ["imagemagick=8:7.1.1.43+dfsg1-1"],
        npm: ["sharp@0.34.4"],
        uv: ["scipy==1.17.0"],
      },
    });

    expect(spec.runtimes).toEqual(["node", "bun", "python"]);
    expect(spec.features).toEqual(["artifacts", "playwright"]);
    expect(spec.tag).toBe("anvia-sandbox-creative-suite:latest");
  });

  it("renders a combined context with pinned dependencies", () => {
    const spec = resolveSandboxImageSpec({
      name: "reports",
      features: ["artifacts", "playwright"],
    });
    const context = renderSandboxImageContext(spec, "0.5.0");
    const dockerfile = context.files.get("Dockerfile");
    const pythonProject = context.files.get("pyproject.toml");
    const packageJson = JSON.parse(context.files.get("package.json") ?? "{}") as {
      dependencies?: Record<string, string>;
    };

    expect(dockerfile).toContain("FROM node:24.18.0-bookworm-slim AS node-runtime");
    expect(dockerfile).toContain("FROM python:3.13.14-slim-bookworm AS python-runtime");
    expect(dockerfile).toContain("mcr.microsoft.com/playwright:v1.62.1-noble");
    expect(dockerfile).toContain("COPY --from=uv-runtime /uv /uvx /usr/local/bin/");
    expect(dockerfile).toContain("uv sync --no-dev --no-cache --no-install-project");
    expect(dockerfile).toContain("ENV VIRTUAL_ENV=/opt/anvia-python/.venv");
    expect(dockerfile).toContain("ENV PATH=/opt/anvia-python/.venv/bin:$PATH");
    expect(dockerfile).toContain("WORKDIR /workspace");
    expect(dockerfile).toContain("ENTRYPOINT []");
    expect(pythonProject).toContain('"matplotlib==3.11.1"');
    expect(pythonProject).toContain('"python-docx==1.2.0"');
    expect(packageJson.dependencies).toEqual({ playwright: "1.62.1" });
    expect(context.manifest).toMatchObject({
      schemaVersion: 1,
      generatedBy: { package: "@anvia/sandbox", version: "0.5.0" },
      runtimes: ["node", "python"],
    });
    expect(context.manifest.generatedFiles).toEqual([
      ".dockerignore",
      "Dockerfile",
      "anvia-sandbox.json",
      "package.json",
      "pyproject.toml",
    ]);
  });

  it("uses Bun to install npm-registry packages when Node is absent", () => {
    const spec = resolveSandboxImageSpec({
      name: "bun-tools",
      runtimes: ["bun"],
      packages: { npm: ["prettier@3.8.2"] },
    });
    const context = renderSandboxImageContext(spec, "0.5.0");

    expect(spec.runtimes).toEqual(["bun"]);
    expect(context.files.get("Dockerfile")).toContain("cd /opt/anvia-js");
    expect(context.files.get("Dockerfile")).toContain("bun install --production --no-save");
    expect(context.files.get("Dockerfile")).toContain(
      "ENV PATH=/opt/anvia-js/node_modules/.bin:$PATH",
    );
    expect(context.files.get("Dockerfile")).not.toContain("FROM node:");
  });

  it("adds a runtime for runtime-specific custom packages", () => {
    expect(
      resolveSandboxImageSpec({ name: "python-extra", packages: { uv: ["rich==14.3.3"] } })
        .runtimes,
    ).toEqual(["python"]);
    expect(
      resolveSandboxImageSpec({ name: "node-extra", packages: { npm: ["tsx@4.21.0"] } }).runtimes,
    ).toEqual(["node"]);
  });

  it("rejects unsafe or ambiguous inputs", () => {
    expect(() => resolveSandboxImageSpec({ name: "Invalid", runtimes: ["node"] })).toThrow(
      "Image name",
    );
    expect(() =>
      resolveSandboxImageSpec({
        name: "bad-apt",
        runtimes: ["node"],
        packages: { apt: ["git curl"] },
      }),
    ).toThrow("Invalid apt package");
    expect(() =>
      resolveSandboxImageSpec({
        name: "bad-npm",
        runtimes: ["node"],
        packages: { npm: ["package@1.0.0;rm"] },
      }),
    ).toThrow("Invalid npm package version");
    expect(() => resolveSandboxImageSpec({ name: "empty", runtimes: [], features: [] })).toThrow(
      "Select at least one",
    );
  });

  it("renders a desktop image that runs the daemon as a non-root user", () => {
    const spec = resolveSandboxImageSpec({
      name: "desk",
      features: ["desktop"],
      packages: { apt: ["chromium"] },
    });
    const dockerfile = renderSandboxImageContext(spec, "1.4.0").files.get("Dockerfile") ?? "";

    expect(spec.runtimes).toEqual(["node"]);
    expect(spec.features).toEqual(["desktop"]);
    for (const name of ["tigervnc-standalone-server", "xdotool", "imagemagick", "chromium"]) {
      expect(dockerfile).toContain(`'${name}'`);
    }
    expect(dockerfile).toContain("'python3'");
    expect(dockerfile).toContain("'@anvia/sandbox@1.4.0' 'node-pty@^1.1.0'");
    expect(dockerfile).toContain(
      "ln -sf /opt/anvia-daemon/node_modules/.bin/anvia-sandbox-daemon /usr/local/bin/anvia-sandbox-daemon",
    );
    expect(dockerfile).toContain("USER sandbox");
    expect(dockerfile).toContain('CMD ["anvia-sandbox-daemon"]');
    expect(dockerfile).not.toContain("sleep 3600");
  });

  it("renders the desktop shell with a dock, launchers, theme and an init process", () => {
    const spec = resolveSandboxImageSpec({ name: "shell", features: ["desktop-shell"] });
    const { files } = renderSandboxImageContext(spec, "1.4.0");
    const dockerfile = files.get("Dockerfile") ?? "";

    expect(spec.features).toEqual(["desktop", "desktop-shell"]);
    expect(spec.runtimes).toEqual(["node"]);
    for (const name of ["plank", "picom", "lxterminal", "pcmanfm", "chromium", "tini"]) {
      expect(dockerfile).toContain(`'${name}'`);
    }
    expect(dockerfile).toContain("COPY shell-* /tmp/desktop-shell/");
    expect(dockerfile).toContain(
      "install -D -m 0555 -o root -g root /tmp/desktop-shell/shell-anvia-chromium /usr/local/bin/anvia-chromium",
    );
    expect(dockerfile).toContain("/home/sandbox/.config/plank/dock1/launchers/chromium.dockitem");
    expect(dockerfile).toContain("chown -R sandbox:sandbox /home/sandbox");
    expect(dockerfile).toContain('ENTRYPOINT ["tini", "--"]');
    expect(dockerfile.indexOf("/tmp/desktop-shell/")).toBeLessThan(
      dockerfile.indexOf("USER sandbox"),
    );
    expect(files.get("shell-anvia-chromium")).toContain("--no-sandbox");
    expect(files.get("shell-openbox-autostart")).toContain("plank");
    expect(files.get(".dockerignore")).toContain("!shell-*");
    expect(files.get("anvia-sandbox.json")).toContain("shell-gtkrc-2.0");
    expect([...files.keys()].every((name) => !name.includes("/"))).toBe(true);
  });

  it("does not combine the desktop shell with Playwright", () => {
    expect(() =>
      resolveSandboxImageSpec({ name: "x", features: ["desktop-shell", "playwright"] }),
    ).toThrow("cannot be combined with playwright");
  });

  it("leaves a plain desktop without the shell or an init process", () => {
    const spec = resolveSandboxImageSpec({ name: "desk", features: ["desktop"] });
    const { files } = renderSandboxImageContext(spec, "1.4.0");

    expect(files.get("Dockerfile")).toContain("ENTRYPOINT []");
    expect(files.has("shell-anvia-chromium")).toBe(false);
  });

  it("leaves the idle command alone for images without the desktop", () => {
    const spec = resolveSandboxImageSpec({ name: "plain", runtimes: ["node"] });
    const dockerfile = renderSandboxImageContext(spec, "1.4.0").files.get("Dockerfile") ?? "";

    expect(dockerfile).toContain("sleep 3600");
    expect(dockerfile).not.toContain("anvia-daemon");
    expect(dockerfile).not.toContain("USER sandbox");
  });

  it("builds the desktop on Python without a second python3", () => {
    const spec = resolveSandboxImageSpec({ name: "desk", features: ["desktop", "artifacts"] });
    const dockerfile = renderSandboxImageContext(spec, "1.4.0").files.get("Dockerfile") ?? "";

    expect(spec.runtimes).toEqual(["node", "python"]);
    expect(dockerfile).toContain("FROM python-runtime AS final");
    expect(dockerfile).not.toContain("'python3'");
  });

  it("does not combine the desktop with Playwright", () => {
    expect(() =>
      resolveSandboxImageSpec({ name: "x", features: ["desktop", "playwright"] }),
    ).toThrow("cannot be combined with playwright");
  });

  it("reports custom packages whose versions can drift", () => {
    const spec = resolveSandboxImageSpec({
      name: "unpinned",
      runtimes: ["node"],
      packages: {
        apt: ["git", "curl=8.0"],
        npm: ["prettier", "tsx@4.21.0"],
        uv: ["rich", "pydantic==2.12.5"],
      },
    });

    expect(unpinnedSandboxImagePackages(spec)).toEqual(["prettier", "rich"]);
  });
});
