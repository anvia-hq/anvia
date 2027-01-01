import { createMemoryScopeKey } from "@anvia/core/memory";
import type { ToolCallContext } from "@anvia/core/tool";

const MAX_SESSIONS = 1_000;

/**
 * Keeps one in-memory state per session, or per run when the run has no session, so users of the
 * same agent never see each other's data. Calls made outside an agent run share one state. Beyond
 * `maxSessions` the least recently used state is dropped.
 */
export function createSessionState<State>(
  create: () => State,
  maxSessions = MAX_SESSIONS,
): (context: ToolCallContext) => State {
  const states = new Map<string, State>();

  return (context) => {
    const key = stateKey(context);
    const state = states.has(key) ? states.get(key)! : create();
    states.delete(key);
    states.set(key, state);

    if (states.size > maxSessions) {
      const [oldest] = states.keys();
      states.delete(oldest!);
    }

    return state;
  };
}

function stateKey(context: ToolCallContext): string {
  if (context.session !== undefined) {
    return `session:${createMemoryScopeKey({ scope: context.session })}`;
  }

  return context.originRunId === undefined ? "direct" : `run:${context.originRunId}`;
}
