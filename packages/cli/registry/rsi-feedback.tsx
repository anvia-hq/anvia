"use client";

import type { RsiSignalRecord } from "@anvia/rsi";
import { RsiClientError, type RsiClient } from "@anvia/rsi/client";
import { useEffect, useRef, useState, type FormEvent } from "react";

const DEFAULT_NEGATIVE_LABELS = ["Inaccurate", "Incomplete", "Wrong format", "Too slow"] as const;

export type RsiFeedbackProps = {
  readonly client: RsiClient;
  readonly runId: string;
  readonly labels?: readonly string[] | undefined;
  readonly showCommentOnNegative?: boolean | undefined;
  readonly onSubmitted?: ((signal: RsiSignalRecord) => void) | undefined;
  readonly onError?: ((error: unknown) => void) | undefined;
  readonly className?: string | undefined;
};

type Vote = "positive" | "negative" | null;

function joinClasses(...classes: (string | false | undefined)[]): string {
  return classes.filter(Boolean).join(" ");
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function getErrorMessage(error: unknown): string {
  if (error instanceof RsiClientError && error.issues.length > 0) {
    return `${error.message} (${error.issues.join("; ")})`;
  }

  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }

  return "Could not submit feedback.";
}

export function RsiFeedback({
  client,
  runId,
  labels = DEFAULT_NEGATIVE_LABELS,
  showCommentOnNegative = true,
  onSubmitted,
  onError,
  className,
}: RsiFeedbackProps) {
  const [vote, setVote] = useState<Vote>(null);
  const [trayOpen, setTrayOpen] = useState(false);
  const [selectedLabel, setSelectedLabel] = useState<string | undefined>(undefined);
  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submittedVote, setSubmittedVote] = useState<Vote>(null);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);

  const generationRef = useRef(0);
  const submittingRef = useRef(false);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    generationRef.current += 1;
    controllerRef.current?.abort();
    controllerRef.current = null;
    submittingRef.current = false;

    setVote(null);
    setTrayOpen(false);
    setSelectedLabel(undefined);
    setComment("");
    setSubmitting(false);
    setSubmittedVote(null);
    setErrorMessage(undefined);

    return () => {
      generationRef.current += 1;
      controllerRef.current?.abort();
      controllerRef.current = null;
      submittingRef.current = false;
    };
  }, [runId]);

  const sendFeedback = async (nextVote: "positive" | "negative", label?: string, note?: string) => {
    if (submittingRef.current) return;

    const generation = generationRef.current;
    const previousVote = submittedVote;
    const controller = new AbortController();
    controllerRef.current?.abort();
    controllerRef.current = controller;
    submittingRef.current = true;

    setSubmitting(true);
    setErrorMessage(undefined);
    setVote(nextVote);

    try {
      const trimmedComment = note?.trim();
      const signal = await client.submitFeedback(
        runId,
        {
          score: nextVote === "positive" ? 1 : 0,
          label: label ?? (nextVote === "positive" ? "helpful" : "unhelpful"),
          comment:
            trimmedComment !== undefined && trimmedComment.length > 0 ? trimmedComment : undefined,
        },
        { signal: controller.signal },
      );

      if (generationRef.current !== generation || controller.signal.aborted) {
        return;
      }

      setSubmittedVote(nextVote);
      setTrayOpen(false);
      onSubmitted?.(signal);
    } catch (error) {
      if (
        generationRef.current !== generation ||
        controller.signal.aborted ||
        isAbortError(error)
      ) {
        return;
      }

      setVote(previousVote);
      setErrorMessage(getErrorMessage(error));
      onError?.(error);
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }

      if (generationRef.current === generation) {
        submittingRef.current = false;
        setSubmitting(false);
      }
    }
  };

  const handlePositiveClick = () => {
    if (submittingRef.current) return;

    setTrayOpen(false);
    setSelectedLabel(undefined);
    setComment("");
    void sendFeedback("positive");
  };

  const handleNegativeClick = () => {
    if (submittingRef.current) return;

    setErrorMessage(undefined);

    if (!showCommentOnNegative) {
      void sendFeedback("negative");
      return;
    }

    if (trayOpen) {
      setTrayOpen(false);
      setVote(submittedVote);
    } else {
      setVote("negative");
      setTrayOpen(true);
    }
  };

  const handleNegativeSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (submittingRef.current) return;

    void sendFeedback("negative", selectedLabel, comment);
  };

  return (
    <div className={joinClasses("inline-flex flex-col gap-2 text-xs", className)}>
      <div className="inline-flex items-center gap-1">
        <button
          type="button"
          disabled={submitting}
          aria-label="Mark response as helpful"
          aria-pressed={vote === "positive"}
          onClick={handlePositiveClick}
          className={joinClasses(
            "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50",
            vote === "positive"
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-3.5 w-3.5"
          >
            <path d="M5.5 7.25 7.9 2.9a1.2 1.2 0 0 1 2.2.85L9.65 6h2.8a1.3 1.3 0 0 1 1.27 1.57l-.72 3.6a1.5 1.5 0 0 1-1.47 1.21H5.5m0-5.13v5.13m0-5.13H3.2a.95.95 0 0 0-.95.95v3.23c0 .52.43.95.95.95H5.5" />
          </svg>
        </button>

        <button
          type="button"
          disabled={submitting}
          aria-label="Mark response as unhelpful"
          aria-pressed={vote === "negative"}
          aria-expanded={showCommentOnNegative ? trayOpen : undefined}
          onClick={handleNegativeClick}
          className={joinClasses(
            "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50",
            vote === "negative"
              ? "border-destructive/40 bg-destructive/10 text-destructive"
              : "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-3.5 w-3.5"
          >
            <path d="M10.5 8.75 8.1 13.1a1.2 1.2 0 0 1-2.2-.85L6.35 10h-2.8a1.3 1.3 0 0 1-1.27-1.57l.72-3.6A1.5 1.5 0 0 1 4.47 3.62H10.5m0 5.13V3.62m0 5.13h2.3c.52 0 .95-.43.95-.95V4.57a.95.95 0 0 0-.95-.95h-2.3" />
          </svg>
        </button>

        {submittedVote !== null && !trayOpen ? (
          <span role="status" className="pl-1 text-xs text-muted-foreground">
            Thanks for the feedback
          </span>
        ) : null}
      </div>

      {trayOpen ? (
        <form
          onSubmit={handleNegativeSubmit}
          className="grid max-w-sm gap-2 rounded-xl border bg-card p-3 text-card-foreground shadow-sm"
        >
          <p className="text-xs font-medium text-foreground">What went wrong?</p>

          {labels.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {labels.map((item) => {
                const active = selectedLabel === item;
                return (
                  <button
                    key={item}
                    type="button"
                    disabled={submitting}
                    aria-pressed={active}
                    onClick={() => setSelectedLabel(active ? undefined : item)}
                    className={joinClasses(
                      "rounded-full border px-2.5 py-0.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      active
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-background text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {item}
                  </button>
                );
              })}
            </div>
          ) : null}

          <textarea
            rows={2}
            value={comment}
            disabled={submitting}
            aria-label="Additional feedback details"
            onChange={(event) => setComment(event.target.value)}
            placeholder="Optional details to help improve future replies..."
            className="w-full resize-none rounded-lg border bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />

          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              disabled={submitting}
              onClick={() => {
                setTrayOpen(false);
                setVote(submittedVote);
              }}
              className="rounded-md px-2.5 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
            >
              {submitting ? "Sending..." : "Submit"}
            </button>
          </div>
        </form>
      ) : null}

      {errorMessage !== undefined ? (
        <p role="alert" className="text-xs text-destructive">
          {errorMessage}
        </p>
      ) : null}
    </div>
  );
}
