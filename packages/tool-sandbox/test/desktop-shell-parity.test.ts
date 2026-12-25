import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { desktopShellFiles } from "../src/desktop-shell";

const reference = new Map([
  ["shell-anvia-chromium", "anvia-chromium"],
  ["shell-anvia-terminal.desktop", "anvia-terminal.desktop"],
  ["shell-plank-terminal.dockitem", "plank/dock1/launchers/anvia-terminal.dockitem"],
  ["shell-plank-chromium.dockitem", "plank/dock1/launchers/chromium.dockitem"],
  ["shell-plank-pcmanfm.dockitem", "plank/dock1/launchers/pcmanfm.dockitem"],
  ["shell-glib-keyfile", "glib/keyfile"],
  ["shell-openbox-autostart", "openbox/autostart"],
  ["shell-gtk3-settings.ini", "gtk/settings.ini"],
  ["shell-lxterminal.conf", "lxterminal/lxterminal.conf"],
  ["shell-gtkrc-2.0", "gtk/gtkrc-2.0"],
]);

describe("desktop-shell files", () => {
  it("match the reference image they mirror", () => {
    expect(new Set(desktopShellFiles.map((file) => file.name))).toEqual(new Set(reference.keys()));

    for (const file of desktopShellFiles) {
      const source = new URL(`../images/desktop/${reference.get(file.name)}`, import.meta.url);
      expect(file.content, file.name).toBe(
        readFileSync(fileURLToPath(source), "utf8").replaceAll("\r\n", "\n"),
      );
    }
  });
});
