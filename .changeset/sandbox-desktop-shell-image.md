---
"@anvia/sandbox": minor
---

Add a `desktop-shell` feature to `create-image`. It builds a desktop image with a dock, theme, terminal, file manager and a Docker-safe Chromium launcher, and uses `tini` as the entrypoint so desktop programs do not leave zombie processes.
