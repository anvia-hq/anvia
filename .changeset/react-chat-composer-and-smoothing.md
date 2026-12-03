---
"@anvia/react": patch
---

Allow custom `submitMessage` handlers and explicit `Composer.Input` `disabled` overrides while streaming, guard Enter key submission when a composer trigger menu is active, reconcile smoothed stream items by key, isolate scoped child agent events in `useChat`, and settle in-flight tool parts to `AbortError` on `useChat.stop()`.
