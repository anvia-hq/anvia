import { type KeyboardEvent, useEffect, useRef } from "react";
import { Textarea } from "../../components/ui/textarea";
import { isRecord } from "../shared/object";
import { SchemaArgumentEditor } from "../tools/schema-argument-editor";
import {
  decodeStringInput,
  encodeStringInput,
  isObjectSchema,
  isPlainStringSchema,
  unwrapValue,
  wrapSchema,
  wrapValue,
} from "./pipeline-input";

/** Typed input editor for a pipeline, tailored to its JSON Schema. */
export function PipelineInputEditor(props: {
  schema: unknown;
  value: string;
  disabled?: boolean;
  placeholder?: string;
  onChange: (value: string) => void;
  onSubmit?: () => void;
}) {
  const disabled = props.disabled === true;

  function handleContainerKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (
      props.onSubmit !== undefined &&
      !disabled &&
      (event.metaKey || event.ctrlKey) &&
      event.key === "Enter"
    ) {
      event.preventDefault();
      props.onSubmit();
    }
  }

  if (isPlainStringSchema(props.schema)) {
    const description =
      typeof props.schema.description === "string" && props.schema.description.length > 0
        ? props.schema.description
        : undefined;
    const placeholder =
      props.placeholder ??
      (typeof props.schema.default === "string" ? props.schema.default : undefined) ??
      description ??
      "Enter input text…";

    return (
      <StringPipelineInput
        description={description}
        disabled={disabled}
        placeholder={placeholder}
        value={decodeStringInput(props.value)}
        onChange={(next) => props.onChange(encodeStringInput(next))}
        onKeyDown={handleContainerKeyDown}
      />
    );
  }

  if (isObjectSchema(props.schema) || !isRecord(props.schema)) {
    return (
      <div className="min-w-0" onKeyDown={handleContainerKeyDown}>
        <SchemaArgumentEditor
          disabled={disabled}
          label={null}
          schema={props.schema}
          value={props.value}
          onChange={props.onChange}
        />
      </div>
    );
  }

  return (
    <div className="min-w-0" onKeyDown={handleContainerKeyDown}>
      <SchemaArgumentEditor
        disabled={disabled}
        label={null}
        lockForm
        schema={wrapSchema(props.schema)}
        value={wrapValue(props.value)}
        onChange={(wrapped) => props.onChange(unwrapValue(wrapped))}
      />
    </div>
  );
}

function StringPipelineInput(props: {
  value: string;
  placeholder: string;
  description?: string | undefined;
  disabled: boolean;
  onChange: (value: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
}) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const node = textareaRef.current;

    if (node === null) {
      return;
    }

    node.style.height = "auto";
    node.style.height = `${Math.min(Math.max(node.scrollHeight, 76), 220)}px`;
  }, [props.value]);

  return (
    <div className="grid gap-1.5">
      <Textarea
        ref={textareaRef}
        aria-label="Pipeline input"
        className="min-h-[76px] resize-none rounded-lg border-border bg-card/60 px-3 py-2.5 text-sm leading-6 text-foreground placeholder:text-muted-foreground/70 focus-visible:border-foreground/50 focus-visible:ring-2 focus-visible:ring-ring/30"
        disabled={props.disabled}
        placeholder={props.placeholder}
        rows={2}
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
        onKeyDown={props.onKeyDown}
      />
      {props.description !== undefined ? (
        <p className="m-0 text-xs leading-5 text-muted-foreground">{props.description}</p>
      ) : null}
    </div>
  );
}
