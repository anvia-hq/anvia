import { forwardRef } from "react";

import { useHumanInput } from "../contexts";
import { type PrimitiveProps, renderPrimitive } from "../primitives";
import { HumanInputApprovals, type HumanInputFilter } from "./approvals";
import { HumanInputQuestions } from "./questions";
import { HumanInputResponses } from "./responses";

type HumanInputPanelProps = PrimitiveProps<"div"> & {
  filter?: HumanInputFilter;
};

const HumanInputPanel = forwardRef<HTMLDivElement, HumanInputPanelProps>(function HumanInputPanel(
  { children, filter = "pending", ...props },
  ref,
) {
  const humanInput = useHumanInput();
  const approvals = filter === "all" ? humanInput.approvals.all : humanInput.approvals.pending;
  const questions = filter === "all" ? humanInput.questions.all : humanInput.questions.pending;
  const responses = filter === "all" ? humanInput.responses.all : humanInput.responses.pending;

  if (approvals.length === 0 && questions.length === 0 && responses.length === 0) {
    return null;
  }

  return renderPrimitive(
    "div",
    {
      ...props,
      children: children ?? (
        <>
          <HumanInputApprovals filter={filter} />
          <HumanInputQuestions filter={filter} />
          <HumanInputResponses filter={filter} />
        </>
      ),
    } as PrimitiveProps<"div">,
    ref,
  );
});

export { HumanInputPanel };
