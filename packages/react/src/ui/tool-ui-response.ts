import type { ClientInteraction } from "@anvia/client";
import type { AgentToolResponseRequest } from "@anvia/core/agent/interactions";
import type { JsonValue } from "@anvia/core/completion";
import { useCallback, useMemo, useState } from "react";
import { useChatContext, useHumanInput } from "../contexts";
import {
  formatValidationError,
  type UIToolDeclaration,
  type UIToolSchema,
  type UIToolSchemaOutput,
} from "./tool-ui";

export type ToolResponseInteraction = ClientInteraction & {
  request: AgentToolResponseRequest;
};

export type UseToolUIResponseResult<Output> = {
  interaction: ToolResponseInteraction | undefined;
  status: ToolResponseInteraction["status"] | "none";
  isPending: boolean;
  isSubmitting: boolean;
  error: string | undefined;
  submit: (output: Output) => Promise<boolean>;
};

/**
 * Correlates a `requiresResponse` UI tool part (`toolCallId`) with the active chat's
 * `tool-response` interaction, validates submitted output against `definition.outputSchema`,
 * and submits it via `respondToInteraction`.
 */
export function useToolUIResponse<
  Name extends string,
  InputSchema extends UIToolSchema,
  OutputSchema extends UIToolSchema | undefined = undefined,
>(
  definition: UIToolDeclaration<Name, InputSchema, OutputSchema>,
  toolCallId: string,
): UseToolUIResponseResult<
  OutputSchema extends UIToolSchema ? UIToolSchemaOutput<OutputSchema> : JsonValue
> {
  type Output = OutputSchema extends UIToolSchema ? UIToolSchemaOutput<OutputSchema> : JsonValue;
  const chat = useChatContext();
  const { responses } = useHumanInput();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  const interaction = useMemo(() => {
    const matching = responses.all.filter((item) => item.request.toolCallId === toolCallId);
    return matching.find((item) => item.status === "pending") ?? matching.at(-1);
  }, [responses.all, toolCallId]);

  const submit = useCallback(
    async (output: Output): Promise<boolean> => {
      if (interaction === undefined || interaction.status !== "pending") {
        setError(`No pending response interaction for "${definition.name}".`);
        return false;
      }

      let validatedOutput: JsonValue = output as JsonValue;

      if (definition.outputSchema !== undefined) {
        const parsed = definition.outputSchema.safeParse(output);

        if (!parsed.success) {
          setError(formatValidationError(parsed.error, "output", definition.name).message);
          return false;
        }

        validatedOutput = parsed.data as JsonValue;
      }

      setError(undefined);
      setIsSubmitting(true);
      try {
        await chat.respondToInteraction({
          interactionId: interaction.request.id,
          response: {
            type: "tool-response",
            output: validatedOutput,
          },
        });
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        return false;
      } finally {
        setIsSubmitting(false);
      }
    },
    [chat, definition.name, definition.outputSchema, interaction],
  );

  return {
    interaction,
    status: interaction?.status ?? "none",
    isPending: interaction?.status === "pending",
    isSubmitting,
    error,
    submit,
  };
}
