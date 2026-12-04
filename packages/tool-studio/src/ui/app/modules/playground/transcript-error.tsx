import { describeRunError } from "../../app-errors";

export function TranscriptError(props: { text: string }) {
  const { title, message } = describeRunError(props.text);
  return (
    <div className="grid gap-1 rounded-xl bg-destructive/10 px-4 py-3" role="alert">
      <p className="m-0 text-sm font-medium text-destructive">{title}</p>
      <p className="m-0 text-sm/relaxed text-muted-foreground [overflow-wrap:anywhere]">
        {message}
      </p>
    </div>
  );
}
