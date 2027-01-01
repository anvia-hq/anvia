import type { AnyTool, Toolkit } from "@anvia/core/tool";

type RepeatCheck = (args: unknown) => boolean;

/** Keyed by tool object because toolkit options rebuild tools without their custom properties. */
const nonRepeatableTools = new WeakMap<object, RepeatCheck>();

/**
 * Marks tools whose effect would happen twice if a failed call ran again, such as sending an email.
 * Names are the toolkit's own names, before `prefix`.
 */
export function markNonRepeatable(
  toolkit: Toolkit,
  names: readonly string[],
  prefix = "",
  isNonRepeatable: RepeatCheck = () => true,
): Toolkit {
  const marked = new Set(names.map((name) => `${prefix}${name}`));

  for (const tool of toolkit.tools) {
    if (marked.has(tool.name)) nonRepeatableTools.set(tool, isNonRepeatable);
  }

  return toolkit;
}

export function copyNonRepeatable(source: object, target: object): void {
  const check = nonRepeatableTools.get(source);

  if (check !== undefined) nonRepeatableTools.set(target, check);
}

/** Tools that ask for approval count too: a person approved one call, not several. */
export function isNonRepeatableCall(tool: AnyTool, args: unknown): boolean {
  if (tool.requiresApproval !== undefined && tool.requiresApproval !== false) return true;

  return nonRepeatableTools.get(tool)?.(args) ?? false;
}
