---
"@anvia/sandbox": patch
---

Guard `readFile` and `listFiles` against symlink traversal across all path components, and avoid stopping/restarting already-running containers in `resumeSandbox`.
