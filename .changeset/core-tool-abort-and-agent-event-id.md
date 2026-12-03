---
"@anvia/core": patch
---

Race tool execution against `abortSignal` and propagate aborts instead of converting them to tool errors, and populate `toolCallId` on `agent_tool_event` payloads from `toolCall.toolCallId`.
