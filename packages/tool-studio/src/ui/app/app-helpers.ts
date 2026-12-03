import type { CreateUIAttachment } from "@anvia/client";
import type { Message, UserContentPart } from "@anvia/core/completion";
import type {
  AgentRunRequest,
  StudioModelRef,
  StudioModelSummary,
  StudioPipelineLogEntry,
  StudioSession,
  StudioTraceSummary,
} from "../../types";
import type { TranscriptEntry } from "./modules/shared/types";

export const studioModelMetadataKey = "studioModel";
export const studioControlsMetadataKey = "studioControls";
export const supportedAttachmentTypes = ".png,.jpg,.jpeg,.webp,.gif,.pdf,.txt,.md,.csv,.json";

export type PromptAttachment = {
  id: string;
  name: string;
  mediaType: string;
  kind: "image" | "document";
  data: string;
  size: number;
};

export type StudioAgentRunRequest = AgentRunRequest & { agentId: string };

export function studioModelRefFromKey(value: string): StudioModelRef {
  const separator = value.indexOf(":");

  if (separator <= 0 || separator === value.length - 1) {
    throw new TypeError(`Invalid Studio model ref: ${value}`);
  }

  return {
    providerId: value.slice(0, separator),
    modelId: value.slice(separator + 1),
  };
}

export function isPipelineLogEvent(event: unknown): event is {
  type: "pipeline_log";
  log: StudioPipelineLogEntry;
} {
  return isRecord(event) && event.type === "pipeline_log" && isRecord(event.log);
}

export function isPipelineFinalEvent(event: unknown): event is {
  type: "pipeline_final";
  output: unknown;
} {
  return isRecord(event) && event.type === "pipeline_final" && "output" in event;
}

export function isErrorStreamEvent(event: unknown): event is {
  type: "error";
  error: unknown;
} {
  return isRecord(event) && event.type === "error";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function enrichTranscriptWithTraceIds(
  transcript: TranscriptEntry[],
  traceSummaries: StudioTraceSummary[],
): TranscriptEntry[] {
  const sortedTraceIds = [...traceSummaries]
    .sort((left, right) => Date.parse(left.startedAt) - Date.parse(right.startedAt))
    .map((trace) => trace.id);
  let traceIndex = 0;
  let pendingTurnOpen = false;
  let pendingAssistantIndex: number | undefined;
  const next = [...transcript];

  function finalizePendingTurn() {
    if (!pendingTurnOpen && pendingAssistantIndex === undefined) {
      return;
    }

    const traceId = sortedTraceIds[traceIndex];
    traceIndex += 1;

    if (pendingAssistantIndex !== undefined) {
      const entry = next[pendingAssistantIndex];

      if (entry?.kind === "message" && entry.role === "assistant" && entry.traceId === undefined) {
        if (traceId !== undefined) {
          next[pendingAssistantIndex] = { ...entry, traceId };
        }
      }
    }

    pendingTurnOpen = false;
    pendingAssistantIndex = undefined;
  }

  for (const [index, entry] of next.entries()) {
    if (entry.kind === "message" && entry.role === "user") {
      finalizePendingTurn();
      pendingTurnOpen = true;
      continue;
    }

    if (entry.kind === "message" && entry.role === "assistant") {
      pendingAssistantIndex = index;
    }
  }
  finalizePendingTurn();

  return next;
}

export function sessionModelRef(session: StudioSession): string {
  const value = session.metadata?.[studioModelMetadataKey];
  return typeof value === "string" ? value : "";
}

export function sessionControls(session: StudioSession): Record<string, string> {
  const value = session.metadata?.[studioControlsMetadataKey];

  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};

  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

export function modelRefAvailable(models: StudioModelSummary[], ref: string): boolean {
  return ref.length > 0 && models.some((model) => model.ref === ref);
}

export function controlsForSelectedModel(
  selectedModelRef: string,
  selectedModel: StudioModelSummary | undefined,
  current: Record<string, string>,
): Record<string, string> {
  if (selectedModelRef.length === 0) return {};

  if (selectedModel === undefined) return current;

  const modelControls = selectedModel.controls;
  return Object.fromEntries(
    Object.entries(current).filter(
      ([id, value]) =>
        modelControls !== undefined &&
        Object.hasOwn(modelControls, id) &&
        modelControls[id]?.options.includes(value) === true,
    ),
  );
}

export function modelSelectLabel(model: StudioModelSummary): string {
  const provider = model.providerName ?? model.providerId;
  const name = model.name ?? model.id;
  const modalities = model.modalities?.input
    .filter((modality) => modality !== "text")
    .map((modality) => modality.slice(0, 3))
    .join("/");
  return modalities === undefined || modalities.length === 0
    ? `${provider} / ${name}`
    : `${provider} / ${name} (${modalities})`;
}

export async function fileToAttachment(file: File): Promise<PromptAttachment> {
  const mediaType = file.type || mediaTypeFromName(file.name);
  const kind = mediaType.startsWith("image/") ? "image" : "document";

  if (!isSupportedAttachment(mediaType, file.name)) {
    throw new Error(`Unsupported attachment type: ${file.name}`);
  }

  return {
    id: globalThis.crypto.randomUUID(),
    name: file.name,
    mediaType,
    kind,
    data: await fileToBase64(file),
    size: file.size,
  };
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error(`Failed to read ${file.name}`));
    reader.onload = () => {
      const value = reader.result;

      if (typeof value !== "string") {
        reject(new Error(`Failed to read ${file.name}`));
        return;
      }

      resolve(value.slice(value.indexOf(",") + 1));
    };
    reader.readAsDataURL(file);
  });
}

export function userMessageWithAttachments(text: string, attachments: PromptAttachment[]): Message {
  return { role: "user", content: userContentWithAttachments(text, attachments) };
}

function userContentWithAttachments(
  text: string,
  attachments: PromptAttachment[],
): UserContentPart[] {
  const content: UserContentPart[] = [];

  if (text.length > 0) {
    content.push({ type: "text", text });
  }

  for (const attachment of attachments) {
    if (attachment.kind === "image") {
      content.push({
        type: "image",
        image: { type: "data", data: attachment.data },
        mediaType: attachment.mediaType,
      });
      continue;
    }

    content.push({
      type: "file",
      data: { type: "data", data: attachment.data },
      mediaType: attachment.mediaType,
      filename: attachment.name,
    });
  }
  return content;
}

export function uiAttachmentsForPrompt(attachments: PromptAttachment[]): CreateUIAttachment[] {
  return attachments.map((attachment) => ({
    id: attachment.id,
    type: attachment.kind,
    name: attachment.name,
    mediaType: attachment.mediaType,
    data: attachment.data,
  }));
}

export function transcriptAttachmentsForPrompt(
  attachments: PromptAttachment[],
): NonNullable<Extract<TranscriptEntry, { kind: "message" }>["attachments"]> {
  return attachments.map((attachment) => ({
    kind: attachment.kind,
    name: attachment.name,
    mediaType: attachment.mediaType,
    data: attachment.data,
  }));
}

function isSupportedAttachment(mediaType: string, name: string): boolean {
  return (
    mediaType.startsWith("image/") ||
    mediaType === "application/pdf" ||
    mediaType.startsWith("text/") ||
    ["application/json", "text/markdown", "text/csv"].includes(mediaType) ||
    /\.(md|csv|json|txt)$/i.test(name)
  );
}

function mediaTypeFromName(name: string): string {
  if (/\.png$/i.test(name)) return "image/png";

  if (/\.jpe?g$/i.test(name)) return "image/jpeg";

  if (/\.webp$/i.test(name)) return "image/webp";

  if (/\.gif$/i.test(name)) return "image/gif";

  if (/\.pdf$/i.test(name)) return "application/pdf";

  if (/\.md$/i.test(name)) return "text/markdown";

  if (/\.csv$/i.test(name)) return "text/csv";

  if (/\.json$/i.test(name)) return "application/json";

  return "text/plain";
}
