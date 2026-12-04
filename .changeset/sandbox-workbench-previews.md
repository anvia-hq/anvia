---
"@anvia/studio": minor
---

Redesign the Sandboxes page as a workbench with a files pane, a file preview and a bottom dock for processes, logs and ports. Directory listings now load without blanking the panel. File preview adds syntax highlighting, rendered markdown, HTML and SVG, inline PDF, audio and video, more image types, and text detection for files with unknown or missing extensions.

Sandbox view panels now name the view by its own label instead of "Browser", report a sandbox whose daemon has not connected as unavailable (HTTP 503) instead of an internal error, and show a "Sandbox not connected" message while waiting.

Run failures no longer raise the global error banner. They appear once, in the transcript, as a readable heading and message instead of raw serialized JSON.
