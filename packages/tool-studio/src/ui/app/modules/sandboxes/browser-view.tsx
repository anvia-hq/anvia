import { ArrowClockwise, X } from "@phosphor-icons/react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { StudioSandboxViewConnection, StudioSandboxViewSummary } from "../../../../types";
import { Button } from "../../components/ui/button";
import { StudioIcon } from "../../components/ui/icon";
import { StudioStatusBadge, StudioSurface } from "../../components/ui/studio";
import { cn } from "../../lib/utils";
import { RequestError, requestJson } from "../shared/request";

type BrowserControlLeaseResponse = {
  id: string;
  ownerId: string;
  expiresAt: string;
};

type BrowserControlStateResponse = {
  mode: "agent" | "human";
  ownerId?: string;
  expiresAt?: string;
};

function isSandboxUnavailable(error: unknown): error is RequestError {
  return error instanceof RequestError && error.status === 503;
}

type ViewerStatus = "connecting" | "connected" | "disconnected" | "error";

export function StudioBrowserView(props: {
  sandboxRef: string;
  view: StudioSandboxViewSummary;
  className?: string;
  onClose?: () => void;
  onError: (error: unknown) => void;
}) {
  const ownerId = useRef(crypto.randomUUID());
  const onErrorRef = useRef(props.onError);
  onErrorRef.current = props.onError;
  const targetRef = useRef<HTMLDivElement | null>(null);
  const rfbRef = useRef<InstanceType<typeof import("@novnc/novnc").default> | undefined>(undefined);
  const [lease, setLease] = useState<BrowserControlLeaseResponse | undefined>();
  const leaseRef = useRef<BrowserControlLeaseResponse | undefined>(undefined);
  const viewEpochRef = useRef(0);
  const controlSeqRef = useRef(0);
  const mutationAbortRef = useRef<AbortController | undefined>(undefined);
  const [control, setControl] = useState<BrowserControlStateResponse>({ mode: "agent" });
  const [pending, setPending] = useState(false);
  const [viewerStatus, setViewerStatus] = useState<ViewerStatus>("connecting");
  const [viewerError, setViewerError] = useState("");
  const [sandboxUnavailable, setSandboxUnavailable] = useState(false);
  const name = props.view.label;
  const [connectionSequence, setConnectionSequence] = useState(0);
  const base = `/sandboxes/${encodeURIComponent(props.sandboxRef)}/views/${encodeURIComponent(props.view.id)}`;
  const leaseTimeoutMs = 30_000;
  const leaseId = lease?.id;
  const heldByThisViewer = lease?.ownerId === ownerId.current;
  const reportError = useCallback((error: unknown) => onErrorRef.current(error), []);

  const refreshControl = useCallback(
    async (signal?: AbortSignal) => {
      const epoch = viewEpochRef.current;
      const seq = controlSeqRef.current;
      const state = await requestJson<BrowserControlStateResponse>(
        `${base}/control`,
        `${props.view.label} control`,
        signal,
      );

      if (signal?.aborted || viewEpochRef.current !== epoch || controlSeqRef.current !== seq) {
        return;
      }

      setControl(state);

      if (state.mode === "agent") {
        leaseRef.current = undefined;
        setLease(undefined);
      }
    },
    [base],
  );

  useEffect(() => {
    viewEpochRef.current += 1;
    controlSeqRef.current += 1;
    leaseRef.current = undefined;
    setLease(undefined);
    setControl({ mode: "agent" });
    setPending(false);

    return () => {
      viewEpochRef.current += 1;
      controlSeqRef.current += 1;
      mutationAbortRef.current?.abort();
      mutationAbortRef.current = undefined;
      const activeLease = leaseRef.current;
      leaseRef.current = undefined;

      if (activeLease === undefined) return;

      void fetch(`${base}/control/release`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ leaseId: activeLease.id }),
        keepalive: true,
      });
    };
  }, [base]);

  useEffect(() => {
    const controller = new AbortController();
    const poll = () =>
      refreshControl(controller.signal)
        .then(() => {
          if (!controller.signal.aborted) setSandboxUnavailable(false);
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;

          if (isSandboxUnavailable(error)) setSandboxUnavailable(true);
          else reportError(error);
        });
    void poll();
    const interval = window.setInterval(() => void poll(), 5_000);
    return () => {
      controller.abort();
      window.clearInterval(interval);
    };
  }, [refreshControl, reportError]);

  useEffect(() => {
    if (leaseId === undefined) return;

    const epoch = viewEpochRef.current;
    const controller = new AbortController();
    const interval = window.setInterval(() => {
      if (mutationAbortRef.current !== undefined) return;

      const seq = controlSeqRef.current;
      void requestJson<BrowserControlLeaseResponse>(
        `${base}/control/renew`,
        `${props.view.label} control renewal`,
        controller.signal,
        "default",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ leaseId, leaseTimeoutMs }),
        },
      )
        .then((next) => {
          if (
            controller.signal.aborted ||
            viewEpochRef.current !== epoch ||
            controlSeqRef.current !== seq
          ) {
            return;
          }

          leaseRef.current = next;
          setLease(next);
          setControl({ mode: "human", ownerId: next.ownerId, expiresAt: next.expiresAt });
        })
        .catch((error: unknown) => {
          if (
            !controller.signal.aborted &&
            viewEpochRef.current === epoch &&
            controlSeqRef.current === seq
          ) {
            setLease(undefined);
            leaseRef.current = undefined;
            reportError(error);
          }
        });
    }, 10_000);
    return () => {
      controller.abort();
      window.clearInterval(interval);
    };
  }, [base, leaseId, reportError]);

  useEffect(() => {
    const target = targetRef.current;

    if (target === null) return;

    const controller = new AbortController();
    setViewerStatus("connecting");
    setViewerError("");
    target.replaceChildren();

    void Promise.all([
      requestJson<StudioSandboxViewConnection>(
        `${base}/connection`,
        `${props.view.label} connection`,
        controller.signal,
        "no-store",
      ),
      import("@novnc/novnc"),
    ])
      .then(([connection, noVnc]) => {
        if (controller.signal.aborted) return;

        const websocketUrl = new URL(connection.websocketPath, window.location.origin);
        websocketUrl.protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
        const credentials =
          connection.authentication.type === "password"
            ? { username: "", password: connection.authentication.password, target: "" }
            : undefined;
        const rfbOptions: ConstructorParameters<typeof noVnc.default>[2] = {};

        if (credentials !== undefined) rfbOptions.credentials = credentials;

        const rfb = new noVnc.default(target, websocketUrl.href, rfbOptions);
        rfbRef.current = rfb;
        rfb.scaleViewport = true;
        rfb.resizeSession = false;
        rfb.viewOnly = leaseRef.current === undefined;
        rfb.background = "var(--background)";
        rfb.addEventListener("connect", () => {
          if (!controller.signal.aborted) setViewerStatus("connected");
        });
        rfb.addEventListener("credentialsrequired", () => {
          if (controller.signal.aborted) return;

          if (credentials === undefined) {
            setViewerStatus("error");
            setViewerError(`${name} requires credentials that Studio does not have.`);
            return;
          }

          rfb.sendCredentials(credentials);
        });
        rfb.addEventListener("securityfailure", (event) => {
          if (controller.signal.aborted) return;

          setViewerStatus("error");
          setViewerError(event.detail.reason ?? `${name} authentication failed.`);
        });
        rfb.addEventListener("disconnect", (event) => {
          if (controller.signal.aborted) return;

          setViewerStatus(event.detail.clean ? "disconnected" : "error");

          if (!event.detail.clean) setViewerError(`The ${name} connection was interrupted.`);
        });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;

        setViewerStatus("error");
        setViewerError(error instanceof Error ? error.message : `Unable to open ${name}.`);
        reportError(error);
      });

    return () => {
      controller.abort();
      rfbRef.current?.disconnect();
      rfbRef.current = undefined;
      target.replaceChildren();
    };
  }, [base, connectionSequence, reportError]);

  useEffect(() => {
    const rfb = rfbRef.current;

    if (rfb === undefined) return;

    rfb.viewOnly = lease === undefined;

    if (lease === undefined) rfb.blur();
    else rfb.focus({ preventScroll: true });
  }, [lease]);

  const acquire = useCallback(async () => {
    const epoch = viewEpochRef.current;
    const seq = controlSeqRef.current + 1;
    controlSeqRef.current = seq;
    mutationAbortRef.current?.abort();
    const controller = new AbortController();
    mutationAbortRef.current = controller;
    setPending(true);
    try {
      const next = await requestJson<BrowserControlLeaseResponse>(
        `${base}/control/acquire`,
        `${props.view.label} control`,
        controller.signal,
        "default",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ownerId: ownerId.current, leaseTimeoutMs }),
        },
      );

      if (
        viewEpochRef.current !== epoch ||
        controlSeqRef.current !== seq ||
        controller.signal.aborted
      ) {
        void fetch(`${base}/control/release`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ leaseId: next.id }),
          keepalive: true,
        });
        return;
      }

      leaseRef.current = next;
      setLease(next);
      setControl({ mode: "human", ownerId: next.ownerId, expiresAt: next.expiresAt });
    } catch (error) {
      if (viewEpochRef.current === epoch && !controller.signal.aborted) {
        reportError(error);
      }
    } finally {
      if (mutationAbortRef.current === controller) {
        mutationAbortRef.current = undefined;
      }

      if (viewEpochRef.current === epoch && controlSeqRef.current === seq) {
        setPending(false);
      }
    }
  }, [base, reportError]);

  const release = useCallback(async () => {
    const currentLease = leaseRef.current;

    if (currentLease === undefined) return;

    const epoch = viewEpochRef.current;
    const seq = controlSeqRef.current + 1;
    controlSeqRef.current = seq;
    mutationAbortRef.current?.abort();
    const controller = new AbortController();
    mutationAbortRef.current = controller;
    setPending(true);
    try {
      await requestJson<{ released: boolean }>(
        `${base}/control/release`,
        `${props.view.label} control`,
        controller.signal,
        "default",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ leaseId: currentLease.id }),
        },
      );

      if (
        viewEpochRef.current !== epoch ||
        controlSeqRef.current !== seq ||
        controller.signal.aborted
      ) {
        return;
      }

      leaseRef.current = undefined;
      setLease(undefined);
      setControl({ mode: "agent" });
    } catch (error) {
      if (viewEpochRef.current === epoch && !controller.signal.aborted) {
        reportError(error);
      }
    } finally {
      if (mutationAbortRef.current === controller) {
        mutationAbortRef.current = undefined;
      }

      if (viewEpochRef.current === epoch && controlSeqRef.current === seq) {
        setPending(false);
      }
    }
  }, [base, reportError]);

  const waitingForSandbox = sandboxUnavailable && viewerStatus !== "connected";
  const wasUnavailableRef = useRef(false);

  useEffect(() => {
    const recovered = wasUnavailableRef.current && !sandboxUnavailable;
    wasUnavailableRef.current = sandboxUnavailable;

    if (recovered && viewerStatus !== "connected") setConnectionSequence((current) => current + 1);
  }, [sandboxUnavailable, viewerStatus]);
  let statusLabel: string = viewerStatus;

  if (viewerStatus === "connected") {
    statusLabel = heldByThisViewer ? "You control" : "Agent control";
  } else if (waitingForSandbox) {
    statusLabel = "waiting";
  }

  return (
    <StudioSurface
      className={cn(
        "grid h-full min-h-0 min-w-0 grid-rows-[auto_minmax(0,1fr)] overflow-hidden bg-background",
        props.className,
      )}
    >
      <div className="flex min-h-12 items-center justify-between gap-3 border-b border-border bg-background px-3 py-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="truncate text-sm font-semibold text-foreground">{props.view.label}</span>
          <StudioStatusBadge>{statusLabel}</StudioStatusBadge>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {heldByThisViewer ? (
            <Button
              disabled={pending}
              size="sm"
              type="button"
              variant="secondary"
              onClick={() => void release()}
            >
              Release control
            </Button>
          ) : (
            <Button
              disabled={pending || control.mode === "human" || viewerStatus !== "connected"}
              size="sm"
              type="button"
              variant="secondary"
              onClick={() => void acquire()}
            >
              {control.mode === "human" ? "In human control" : "Take control"}
            </Button>
          )}
          {props.onClose === undefined ? null : (
            <Button
              aria-label={`Close ${props.view.label}`}
              className="size-8 min-h-8 p-0"
              size="icon"
              type="button"
              variant="ghost"
              onClick={props.onClose}
            >
              <StudioIcon icon={X} />
            </Button>
          )}
        </div>
      </div>
      <div className="relative grid min-h-0 min-w-0 place-items-stretch overflow-hidden bg-background">
        <section
          aria-label={`Live ${props.view.label} view`}
          className="h-full min-h-0 min-w-0 overflow-hidden [&_canvas]:outline-none"
          data-studio-browser-view=""
          ref={targetRef}
        />
        {waitingForSandbox ? (
          <div className="absolute inset-0 grid place-items-center bg-background p-6 text-center">
            <div className="grid max-w-sm gap-1.5">
              <p className="m-0 text-sm font-medium text-foreground">Sandbox not connected</p>
              <p className="m-0 text-sm text-muted-foreground">
                Waiting for the sandbox daemon to connect. {name} will appear once it does.
              </p>
            </div>
          </div>
        ) : null}
        {!waitingForSandbox && viewerStatus === "connecting" ? (
          <div className="absolute inset-0 grid place-items-center bg-background text-sm text-muted-foreground">
            Connecting to {name}…
          </div>
        ) : null}
        {!waitingForSandbox && (viewerStatus === "error" || viewerStatus === "disconnected") ? (
          <div className="absolute inset-0 grid place-items-center bg-background p-6 text-center">
            <div className="grid max-w-sm gap-3">
              <p className="m-0 text-sm text-muted-foreground">
                {viewerError || `${name} disconnected.`}
              </p>
              <Button
                className="mx-auto"
                size="sm"
                type="button"
                variant="secondary"
                onClick={() => setConnectionSequence((current) => current + 1)}
              >
                <StudioIcon icon={ArrowClockwise} />
                Reconnect
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </StudioSurface>
  );
}
