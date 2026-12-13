# 0006: Generative UI surfaces, data bindings, progressive streaming, and A2UI v1.0 interop

Status: Accepted. Extends [0004: Generative UI as typed, tool-bound components](./0004-generative-ui-tools.md).

## Context

ADR 0004 established Anvia's typed, tool-bound generative UI foundation (`defineUITool`,
`createUITool`, `createToolUIRenderer`, `defineComposeUITool`, `createComposedUIRenderer`, and
`requiresResponse` / `tool-response`).

Comparing Anvia's implementation against Google's **A2UI v1.0** specification surfaced concrete gaps
where we can adopt the strongest declarative-UI ideas while preserving Anvia's end-to-end
TypeScript/Zod type safety, tool-backed persistence, and zero-protocol-churn guarantees:

1. **Design-system customization & crash isolation:** `ComposedUITree` hardcoded inline-styled layout
   components (`UIStack`, `UIGrid`, `UICard`, `UIText`) with no override hooks, and ADR 0004's error
   boundary requirement was not yet implemented.
2. **Progressive streaming:** During `input-streaming`, `compose_ui` showed only an empty skeleton
   until the full JSON payload completed, even though the flat `{ rootId, nodes }` format is
   naturally streamable.
3. **Token bloat & decoupled data:** Data-backed tools sent full UI payloads back into LLM history,
   and `compose_ui` could not reference prior tool outputs without copying rows through output tokens.
4. **Richer primitives & interactivity:** `compose_ui` had only 4 static primitives and no
   declarative actions, form controls, two-way bindings, or client-side validation checks; meanwhile
   `tool-response` lacked typed React ergonomics and Studio submission UI.
5. **Mutable in-place surfaces & interop:** Immutable tool parts cannot update a live dashboard in
   place, clients could not negotiate supported UI catalogs via request metadata, and there was no
   bridge to/from A2UI v1.0 wire messages.

## Decision

Keep Anvia's typed tool-bound architecture on `anvia.client.v3` as the primary model, and layer the
following additive capabilities across `@anvia/core/ui`, `@anvia/client`, `@anvia/react/ui`,
`@anvia/extensions`, and `@anvia/studio`:

1. **Model-vs-UI payload split (`formatModelOutput`):** Tools (and `createUITool`) accept an optional
   `formatModelOutput(output, args)` hook. `ToolCallExecutor` streams the full validated `output` on
   `tool_result` for UI rendering while feeding the compact formatted summary into the model's
   `ToolMessage` history.
2. **Data model, JSON Pointer bindings, and declarative validation (`@anvia/core/ui`):**
   - `compose_ui` supports an optional `data` object plus `{ $path }` (RFC 6901 JSON Pointer and
     scoped `@index`/relative item paths) and `{ $refToolCallId, path? }` references to prior tool
     outputs.
   - `evaluateFieldChecks` evaluates declarative client-side rules (`required`, `minLength`,
     `maxLength`, `min`, `max`, `pattern`, `email`).
3. **Expanded `compose_ui` primitives & interactive forms:** Add `metric`, `badge`, `divider`,
   `tabs`, `list` (template repetition over `itemsPath`), `button` (declarative `send_message`,
   `client_action`, `submit_form`), `input`, `select`, and `checkbox`. Allow `defineComposeUITool`
   to declare `outputSchema` and `createComposeUITool` to set `requiresResponse: true`.
4. **Progressive partial-JSON streaming:** `parsePartialComposedUITree` scans incomplete JSON during
   `input-streaming` to extract `rootId`, `data`, and completed node objects. `createComposedUIRenderer`
   renders partial trees live by default (`progressive: true`).
5. **Design-system overrides & error boundaries (`@anvia/react/ui`):**
   - Export `ToolUIErrorBoundary` and wire it into `createComposedUIRenderer` (default on) and
     `createToolUIRenderer` (opt-in via `errorBoundary` / `errorFallback`).
   - Add `layouts` overrides to `ComposedUITree` and `createComposedUIRenderer` so apps supply their
     own design system components.
6. **First-class `tool-response` React & Studio ergonomics:** Export `useToolUIResponse`,
   `HumanInputPrimitive.Responses` / `Response`, integrate responses into `HumanInputPrimitive.Panel`,
   and support `compose_ui` + interactive `tool-response` submission in Studio.
7. **Mutable UI Surfaces on existing `data` events:** Define `ANVIA_UI_SURFACE_EVENT`
   (`"anvia.ui.surface"`) with `create`, `update_components`, `update_data`, and `delete` ops,
   reduced in `@anvia/core/ui` + `@anvia/client` (`extractUISurfacesFromMessages`,
   `applyClientStreamEventToSurfaces`) and rendered via `useUISurfaces` + `UISurfaceRenderer`.
8. **Catalog negotiation & A2UI v1.0 bidirectional adapter:**
   - Advertise supported UI tools/capabilities via `createUICatalogMetadata` /
     `readUICatalogFromMetadata` / `filterToolsForUICatalog`.
   - Ship a zero-dependency A2UI v1.0 converter (`a2uiToAnviaSurfaceEvents`,
     `anviaSurfaceToA2UIMessages`, `a2uiComponentsToComposedNodes`, `composedNodesToA2UIComponents`,
     `applyA2UIMessages`) and `<A2UISurfaceRenderer>` in `@anvia/react/ui`.

## Consequences

- Zero breaking changes to `anvia.client.v3` and zero new runtime dependencies.
- Browser tree-shaking invariant for `defineUITool` (< 2 KB) is preserved by lazy schema
  construction and pure helper modules.
- Applications get A2UI-class streaming, decoupled data, mutable surfaces, client-side validation,
  design-system mapping, and A2UI v1.0 interoperability without sacrificing compile-time TypeScript
  safety.
