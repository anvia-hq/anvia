---
"@anvia/extensions": patch
---

Fix file, shell, SQL, and retry tools:

- `grep` runs regular expressions in a worker with a time limit, so a slow pattern cannot freeze the process.
- `edit_file` edits CRLF files and keeps their line endings, `read_file` reads files over `maxFileBytes` in parts with `offset` and `limit`, and recursive `list_files` no longer fills up with the contents of `.git` and `node_modules`.
- `run_command` keeps the end of long output as well as the start, and a timeout also stops the processes the command started. On Windows it runs batch files such as `npm`, and shell mode handles quoted arguments.
- The read-only SQL guard rejects blocked functions written as quoted identifiers, such as `"pg_sleep"(10)`.
- `withToolRetry` no longer repeats calls that could take effect twice, such as `send_email`, unless you pass `retryOn`.
