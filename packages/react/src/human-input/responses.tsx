import type { ClientInteraction } from "@anvia/client";
import type { AgentToolResponseRequest } from "@anvia/core/agent/interactions";
import { forwardRef, Fragment, type ReactNode } from "react";
import { useHumanInput } from "../contexts";
import { type PrimitiveProps, renderPrimitive } from "../primitives";
import type { HumanInputFilter } from "./approvals";

export type ResponseInteraction = ClientInteraction & {
  request: AgentToolResponseRequest;
};

type ResponseChildren = ReactNode | ((interaction: ResponseInteraction) => ReactNode);

type HumanInputResponsesProps = PrimitiveProps<"div"> & {
  filter?: HumanInputFilter;
  keepMounted?: boolean;
  children?: ResponseChildren;
};

const HumanInputResponses = forwardRef<HTMLDivElement, HumanInputResponsesProps>(
  function HumanInputResponses(
    { children, filter = "pending", keepMounted = false, ...props },
    ref,
  ) {
    const humanInput = useHumanInput();
    const responses = filter === "all" ? humanInput.responses.all : humanInput.responses.pending;
    const empty = responses.length === 0;

    if (empty && !keepMounted) {
      return null;
    }

    return renderPrimitive(
      "div",
      {
        ...props,
        children: responses.map((interaction) => (
          <Fragment key={interaction.request.id}>
            {typeof children === "function"
              ? children(interaction)
              : (children ?? <HumanInputResponse interaction={interaction} />)}
          </Fragment>
        )),
        "data-state": empty ? "empty" : "populated",
      } as PrimitiveProps<"div">,
      ref,
    );
  },
);

type HumanInputResponseProps = PrimitiveProps<"div"> & {
  interaction: ResponseInteraction;
  children?: ReactNode;
};

const HumanInputResponse = forwardRef<HTMLDivElement, HumanInputResponseProps>(
  function HumanInputResponse({ interaction, children, ...props }, ref) {
    return renderPrimitive(
      "div",
      {
        ...props,
        children: children ?? (
          <div data-ui-slot="tool-response-pending">
            Waiting for response to {interaction.request.toolName}
          </div>
        ),
        "data-state": interaction.status,
        "data-tool-name": interaction.request.toolName,
      } as PrimitiveProps<"div">,
      ref,
    );
  },
);

export { HumanInputResponse, HumanInputResponses };
