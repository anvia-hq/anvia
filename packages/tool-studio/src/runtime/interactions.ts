import {
  type AgentContinuation,
  type AgentInteractionResponse,
  assertAgentInteractionResponse,
} from "@anvia/core/agent/interactions";

const DEFAULT_MAX_PENDING = 1_000;
const DEFAULT_MAX_CLAIMED = 2_000;

export type StudioContinuationRegistration<Context> = Readonly<{
  agentId: string;
  sessionId?: string;
  continuation: AgentContinuation;
  context: Context;
}>;

export type StudioContinuationRegistry<Context> = {
  register(registration: StudioContinuationRegistration<Context>): void;
  peek(
    interactionId: string,
    agentId: string,
  ):
    | Readonly<{ status: "missing" }>
    | Readonly<{ status: "claimed" }>
    | Readonly<{
        status: "pending";
        registration: StudioContinuationRegistration<Context>;
      }>;
  take(
    interactionId: string,
    agentId: string,
    response: AgentInteractionResponse,
  ):
    | Readonly<{ status: "missing" }>
    | Readonly<{ status: "claimed" }>
    | Readonly<{ status: "invalid"; error: TypeError }>
    | Readonly<{
        status: "ready";
        registration: StudioContinuationRegistration<Context>;
      }>;
  deleteBySession(sessionId: string): void;
  clear(): void;
};

export function createStudioContinuationRegistry<Context>(options?: {
  maxPending?: number;
  maxClaimed?: number;
}): StudioContinuationRegistry<Context> {
  const maxPending = options?.maxPending ?? DEFAULT_MAX_PENDING;
  const maxClaimed = options?.maxClaimed ?? DEFAULT_MAX_CLAIMED;
  const pending = new Map<string, StudioContinuationRegistration<Context>>();
  const claimed = new Set<string>();

  const evictOldest = <K>(collection: Map<K, unknown> | Set<K>, maxSize: number) => {
    while (collection.size >= maxSize) {
      const oldest = collection.keys().next();

      if (oldest.done === true) break;

      collection.delete(oldest.value);
    }
  };

  return {
    register(registration) {
      const id = registration.continuation.interaction.id;

      if (pending.has(id) || claimed.has(id)) {
        throw new TypeError(`Duplicate Studio interaction ID "${id}".`);
      }

      evictOldest(pending, maxPending);
      pending.set(id, registration);
    },
    peek(interactionId, agentId) {
      if (claimed.has(interactionId)) return { status: "claimed" };

      const registration = pending.get(interactionId);

      if (registration === undefined || registration.agentId !== agentId) {
        return { status: "missing" };
      }

      return { status: "pending", registration };
    },
    take(interactionId, agentId, response) {
      if (claimed.has(interactionId)) return { status: "claimed" };

      const registration = pending.get(interactionId);

      if (registration === undefined || registration.agentId !== agentId) {
        return { status: "missing" };
      }

      const request = registration.continuation.interaction;
      try {
        assertAgentInteractionResponse(request, response);
      } catch (error) {
        return {
          status: "invalid",
          error: error instanceof TypeError ? error : new TypeError(String(error)),
        };
      }
      pending.delete(interactionId);
      evictOldest(claimed, maxClaimed);
      claimed.add(interactionId);
      return { status: "ready", registration };
    },
    deleteBySession(sessionId) {
      for (const [id, registration] of pending) {
        if (registration.sessionId === sessionId) {
          pending.delete(id);
        }
      }
    },
    clear() {
      pending.clear();
      claimed.clear();
    },
  };
}
