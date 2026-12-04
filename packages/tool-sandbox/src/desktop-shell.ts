export interface DesktopShellFile {
  /** Name in the generated image context, which is a flat directory. */
  name: string;
  /** Where the Dockerfile installs it inside the image. */
  destination: string;
  mode: string;
  owner: "root" | "sandbox";
  content: string;
}

/**
 * Files for the `desktop-shell` image feature: a dock, theme, terminal and file manager, and a
 * Chromium launcher that works inside Docker. Mirrors `images/desktop`, the reference image, so
 * generated images and the published one look and behave the same. Keep the two in step.
 */
export const desktopShellFiles: readonly DesktopShellFile[] = [
  {
    name: "shell-anvia-chromium",
    destination: "/usr/local/bin/anvia-chromium",
    mode: "0555",
    owner: "root",
    content:
      '#!/bin/sh\n# Chromium for the sandbox desktop. Run it from a terminal or with xdotool; it draws on the\n# daemon\'s display.\n#\n# Chromium\'s own sandbox needs user namespaces, which Docker\'s default seccomp profile blocks. The\n# container is already the isolation boundary, so this starts Chromium with --no-sandbox. Set\n# ANVIA_CHROMIUM_SANDBOX=1 to keep Chromium\'s sandbox instead (run the container with a seccomp\n# profile that allows user namespaces, or with --cap-add SYS_ADMIN).\n#\n# --test-type hides the "unsupported command-line flag: --no-sandbox" banner, which would otherwise\n# sit at the top of every screenshot an agent takes.\nif [ "${ANVIA_CHROMIUM_SANDBOX:-0}" = "1" ]; then\n  sandbox_flags="--disable-setuid-sandbox"\nelse\n  sandbox_flags="--no-sandbox --test-type"\nfi\n# shellcheck disable=SC2086  # the flags are meant to be split\nexec chromium \\\n  --class=chromium \\\n  --no-first-run \\\n  --no-default-browser-check \\\n  --password-store=basic \\\n  --disable-dev-shm-usage \\\n  $sandbox_flags \\\n  --user-data-dir="${ANVIA_BROWSER_PROFILE:-$HOME/.chromium-profile}" \\\n  "$@"\n',
  },
  {
    name: "shell-anvia-terminal.desktop",
    destination: "/usr/share/applications/anvia-terminal.desktop",
    mode: "0644",
    owner: "root",
    content:
      "[Desktop Entry]\nType=Application\nName=Terminal\nExec=lxterminal\nIcon=utilities-terminal\nStartupWMClass=lxterminal\nCategories=System;TerminalEmulator;\n",
  },
  {
    name: "shell-plank-terminal.dockitem",
    destination: "/home/sandbox/.config/plank/dock1/launchers/anvia-terminal.dockitem",
    mode: "0644",
    owner: "sandbox",
    content:
      "[PlankDockItemPreferences]\nLauncher=file:///usr/share/applications/anvia-terminal.desktop\n",
  },
  {
    name: "shell-plank-chromium.dockitem",
    destination: "/home/sandbox/.config/plank/dock1/launchers/chromium.dockitem",
    mode: "0644",
    owner: "sandbox",
    content:
      "[PlankDockItemPreferences]\nLauncher=file:///usr/share/applications/chromium.desktop\n",
  },
  {
    name: "shell-plank-pcmanfm.dockitem",
    destination: "/home/sandbox/.config/plank/dock1/launchers/pcmanfm.dockitem",
    mode: "0644",
    owner: "sandbox",
    content:
      "[PlankDockItemPreferences]\nLauncher=file:///usr/share/applications/pcmanfm.desktop\n",
  },
  {
    name: "shell-glib-keyfile",
    destination: "/home/sandbox/.config/glib-2.0/settings/keyfile",
    mode: "0644",
    owner: "sandbox",
    content:
      "[net/launchpad/plank/docks/dock1]\nhide-mode='none'\ntheme='Transparent'\nicon-size=52\nzoom-enabled=true\nzoom-percent=130\n",
  },
  {
    name: "shell-openbox-autostart",
    destination: "/home/sandbox/.config/openbox/autostart",
    mode: "0644",
    owner: "sandbox",
    content:
      "# Run by openbox when the desktop starts: a wallpaper, a compositor (for the dock's rounded,\n# translucent look), and the dock, which also brings back a minimized window.\nfeh --bg-fill /usr/share/anvia/wallpaper.png &\npicom --backend xrender &\nGSETTINGS_BACKEND=keyfile dbus-launch plank &\n",
  },
  {
    name: "shell-gtk3-settings.ini",
    destination: "/home/sandbox/.config/gtk-3.0/settings.ini",
    mode: "0644",
    owner: "sandbox",
    content:
      "[Settings]\ngtk-theme-name=Yaru-dark\ngtk-icon-theme-name=Yaru-dark\ngtk-font-name=Inter 10\ngtk-application-prefer-dark-theme=1\n",
  },
  {
    name: "shell-lxterminal.conf",
    destination: "/home/sandbox/.config/lxterminal/lxterminal.conf",
    mode: "0644",
    owner: "sandbox",
    content:
      "[general]\nfontname=Monospace 11\nbgcolor=rgb(30,34,42)\nfgcolor=rgb(220,224,232)\nscrollback=1000\nhidemenubar=true\nhidescrollbar=true\n",
  },
  {
    name: "shell-gtkrc-2.0",
    destination: "/home/sandbox/.gtkrc-2.0",
    mode: "0644",
    owner: "sandbox",
    content:
      'gtk-theme-name = "Yaru-dark"\ngtk-icon-theme-name = "Yaru-dark"\ngtk-font-name = "Inter 10"\n',
  },
];
