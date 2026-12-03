import type { ReactNode } from "react";
import { AnviaLensLogo } from "../../components/anvia-lens-logo";

export function AssistantAvatar() {
  return (
    <div
      aria-hidden="true"
      className="mt-0.5 flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-md border border-hair bg-foreground text-background [&>span]:size-6 [&>span]:rounded-none [&>span]:bg-transparent [&>span]:text-current [&_svg]:h-3"
    >
      <AnviaLensLogo />
    </div>
  );
}

/** One assistant reply: a single avatar beside its tool calls and text. */
export function AssistantTurn(props: { children: ReactNode }) {
  return (
    <article
      className="flex w-full items-start gap-3 justify-self-start self-start text-foreground"
      data-entry-kind="turn"
    >
      <AssistantAvatar />
      <div className="grid min-w-0 flex-1 gap-4 [&>[data-entry-kind=tool]+[data-entry-kind=tool]]:-mt-2">
        {props.children}
      </div>
    </article>
  );
}
