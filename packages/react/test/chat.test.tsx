import type {
  ClientStreamEvent,
  ClientStreamFrame,
  ClientStreamRequest,
  ClientTransport,
  UIAttachment,
} from "@anvia/client";
import { CLIENT_STREAM_PROTOCOL } from "@anvia/client";
import { type SendMessageInput, useChat } from "../src";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { StrictMode, useEffect, useMemo, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  ComposerEntity,
  ComposerSubmitMessage,
  ComposerTriggerDefinition,
  ComposerTriggerItemsArgs,
} from "../src";
import {
  ChatProvider,
  ComposerPrimitive as Composer,
  ThreadPrimitive as Thread,
  useChatContext,
  useComposer,
} from "../src";
import { createChatController, textMessage } from "./helpers";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function composerEditor(): HTMLElement {
  return screen.getByLabelText("Message");
}

function composerTiptapEditor(): Editor {
  const editor = (composerEditor() as HTMLElement & { editor?: Editor }).editor;

  if (editor === undefined) {
    throw new Error("Expected TipTap editor instance");
  }

  return editor;
}

function ComposerInputSetter({ children, value }: { children: string; value: string }) {
  const composer = useComposer();
  return (
    <button
      type="button"
      onClick={() => {
        composer.setInput(value);
      }}
    >
      {children}
    </button>
  );
}

function ComposerStateSnapshot() {
  const composer = useComposer();
  return (
    <output data-testid="composer-state">
      {JSON.stringify({
        input: composer.input,
        attachmentIds: composer.attachments.map((attachment) => attachment.id),
        entityIds: composer.entities.map((entity) => entity.id),
        quote: composer.quote,
      })}
    </output>
  );
}

function ComposerSubmitInvoker({ onSubmit }: { onSubmit: (submission: Promise<void>) => void }) {
  const composer = useComposer();
  return (
    <button
      type="button"
      onClick={() => {
        onSubmit(composer.submit());
      }}
    >
      Submit directly
    </button>
  );
}

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

const peopleItems = [
  {
    id: "user_ada",
    label: "Ada",
    data: { kind: "user" },
  },
];

const peopleTrigger: ComposerTriggerDefinition = {
  id: "people",
  char: "@",
  items: peopleItems,
};

function ComposerTriggerOpener() {
  const composer = useComposer();
  const entity: ComposerEntity = {
    id: "user_ada",
    triggerId: "people",
    trigger: "@",
    label: "Ada",
    text: "@Ada",
    range: { from: 0, to: 4 },
    data: { kind: "user" },
  };
  return (
    <button
      type="button"
      onClick={() => {
        composer.setActiveTrigger({
          trigger: peopleTrigger,
          query: "a",
          items: peopleItems,
          loading: false,
          selectedIndex: 0,
          selectItem: () => {
            composer.setInput("@Ada");
            composer.setEntities([entity]);
            composer.setActiveTrigger(undefined);
          },
          setSelectedIndex: (index) => {
            composer.setActiveTrigger((active) =>
              active === undefined ? active : { ...active, selectedIndex: index },
            );
          },
        });
      }}
    >
      Open people
    </button>
  );
}

describe("Chat primitives", () => {
  it("throws when chat primitives are rendered outside ChatProvider", () => {
    expect(() => render(<Thread.Root />)).toThrow();
  });

  it("creates the chat from a transport when no controller is given", async () => {
    const send = vi.fn(async function* () {
      yield {
        type: "stream_end",
        streamId: "stream_1",
        eventId: 0,
        status: "completed",
      } satisfies ClientStreamFrame;
    });
    const transport: ClientTransport<ClientStreamRequest> = { send };

    function Probe() {
      const chat = useChatContext();
      return (
        <button type="button" onClick={() => void chat.sendMessage({ text: "hi" })}>
          {chat.messages.map((message) => message.id).join(",")}
        </button>
      );
    }

    render(
      <ChatProvider transport={transport} initialMessages={[textMessage("m1", "user", "seed")]}>
        <Probe />
      </ChatProvider>,
    );

    const button = screen.getByRole("button");
    expect(button.textContent).toBe("m1");

    fireEvent.click(button);

    await waitFor(() => {
      expect(send).toHaveBeenCalledTimes(1);
    });
  });

  it("submits chat composer input and supports asChild", () => {
    const sendMessage = vi.fn(async () => {});

    render(
      <ChatProvider controller={createChatController({ sendMessage })}>
        <Composer.Root aria-label="Chat form" defaultInput="hello">
          <Composer.Input />
          <Composer.Submit asChild>
            <button data-testid="send" type="submit">
              Send
            </button>
          </Composer.Submit>
        </Composer.Root>
      </ChatProvider>,
    );

    const button = screen.getByTestId("send");
    expect(button.getAttribute("data-state")).toBe("enabled");

    fireEvent.click(button);

    expect(sendMessage).toHaveBeenCalledWith({ text: "hello" });
  });

  it("clears the default textarea composer while the chat stream is still pending", async () => {
    const streamStarted = createDeferred();
    const streamCompletion = createDeferred();
    const transport: ClientTransport<ClientStreamRequest> = {
      send: vi.fn(async function* () {
        streamStarted.resolve();
        yield {
          type: "stream_start",
          protocol: CLIENT_STREAM_PROTOCOL,
          streamId: "stream_1",
          eventId: 0,
          resumable: false,
        } satisfies ClientStreamFrame;
        await streamCompletion.promise;
        const event: ClientStreamEvent = {
          type: "message_start",
          runId: "run_1",
          messageId: "assistant_1",
          role: "assistant",
        };
        yield {
          type: "stream_event",
          streamId: "stream_1",
          eventId: 1,
          event,
        } satisfies ClientStreamFrame;
        yield {
          type: "stream_end",
          streamId: "stream_1",
          eventId: 1,
          status: "completed",
        } satisfies ClientStreamFrame;
      }),
    };

    function DeferredChat() {
      const chat = useChat({ transport });
      return (
        <ChatProvider controller={chat}>
          <Composer.Root>
            <Composer.TextareaInput />
            <Composer.Submit />
          </Composer.Root>
        </ChatProvider>
      );
    }

    render(<DeferredChat />);

    const input = screen.getByLabelText("Message") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "Hello" } });
    fireEvent.click(screen.getByText("Send"));

    await streamStarted.promise;
    const inputWhileStreaming = input.value;

    await act(async () => {
      streamCompletion.resolve();
      await streamCompletion.promise;
    });

    expect(inputWhileStreaming).toBe("");
  });

  it("clears controlled composer input before the send promise settles", async () => {
    const sendCompletion = createDeferred();
    const sendMessage = vi.fn(() => sendCompletion.promise);
    const onInputChange = vi.fn();

    function ControlledComposer() {
      const [input, setInput] = useState("Hello");
      return (
        <ChatProvider controller={createChatController({ sendMessage })}>
          <Composer.Root
            input={input}
            onInputChange={(nextInput) => {
              onInputChange(nextInput);
              setInput(nextInput);
            }}
          >
            <Composer.TextareaInput />
            <Composer.Submit />
          </Composer.Root>
        </ChatProvider>
      );
    }

    render(<ControlledComposer />);
    fireEvent.click(screen.getByText("Send"));

    const inputWhilePending = (screen.getByLabelText("Message") as HTMLTextAreaElement).value;
    const lastInputChangeWhilePending = onInputChange.mock.calls.at(-1)?.[0];

    await act(async () => {
      sendCompletion.resolve();
      await sendCompletion.promise;
    });

    expect(sendMessage).toHaveBeenCalledWith({ text: "Hello" });
    expect(lastInputChangeWhilePending).toBe("");
    expect(inputWhilePending).toBe("");
  });

  it("snapshots the complete default payload before clearing composer state", async () => {
    const sendCompletion = createDeferred();
    const sendMessage = vi.fn((_input: SendMessageInput) => sendCompletion.promise);
    const attachment: UIAttachment = {
      id: "attachment_1",
      type: "document",
      name: "notes.txt",
      mediaType: "text/plain",
      data: "notes",
    };
    const quote = { messageId: "assistant_1", text: "First line\nSecond line" };
    const entity: ComposerEntity = {
      id: "user_ada",
      triggerId: "people",
      trigger: "@",
      label: "Ada",
      text: "@Ada",
      range: { from: 0, to: 4 },
      data: { kind: "user" },
    };

    render(
      <ChatProvider controller={createChatController({ sendMessage })}>
        <Composer.Root
          defaultAttachments={[attachment]}
          defaultEntities={[entity]}
          defaultInput="@Ada says Hello"
          defaultQuote={quote}
        >
          <Composer.TextareaInput />
          <Composer.Attachments />
          <Composer.Quote />
          <ComposerStateSnapshot />
          <Composer.Submit />
        </Composer.Root>
      </ChatProvider>,
    );

    fireEvent.click(screen.getByText("Send"));

    const payloadWhilePending = sendMessage.mock.calls[0]?.[0];
    const stateWhilePending = screen.getByTestId("composer-state").textContent;

    await act(async () => {
      sendCompletion.resolve();
      await sendCompletion.promise;
    });

    expect(payloadWhilePending).toEqual({
      text: "> First line\n> Second line\n\n@Ada says Hello",
      attachments: [attachment],
      metadata: {
        quote,
        composer: {
          entities: [{ ...entity, range: { from: 28, to: 32 } }],
        },
      },
    });
    expect(stateWhilePending).toBe(
      JSON.stringify({ input: "", attachmentIds: [], entityIds: [], quote: undefined }),
    );
  });

  it("rejects non-JSON entity data injected through composer state", async () => {
    const sendMessage = vi.fn(async () => {});
    const customPrototypeArray = ["user"];
    Object.setPrototypeOf(customPrototypeArray, { toJSON: () => ["changed"] });
    const entity: ComposerEntity = {
      id: "user_ada",
      triggerId: "people",
      trigger: "@",
      label: "Ada",
      text: "@Ada",
      range: { from: 0, to: 4 },
      data: customPrototypeArray as never,
    };
    let submission: Promise<void> | undefined;

    render(
      <ChatProvider controller={createChatController({ sendMessage })}>
        <Composer.Root defaultEntities={[entity]} defaultInput="@Ada">
          <ComposerSubmitInvoker
            onSubmit={(value) => {
              submission = value;
            }}
          />
        </Composer.Root>
      </ChatProvider>,
    );

    fireEvent.click(screen.getByText("Submit directly"));

    if (submission === undefined) throw new Error("Expected a composer submission promise");

    await expect(submission).rejects.toThrow("Composer entity data must be a JSON value.");
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("keeps a rejected default submission cleared without overwriting a new draft", async () => {
    const sendCompletion = createDeferred();
    const sendMessage = vi.fn(() => sendCompletion.promise);
    let submission: Promise<void> | undefined;

    render(
      <ChatProvider controller={createChatController({ sendMessage })}>
        <Composer.Root defaultInput="Hello">
          <Composer.TextareaInput />
          <ComposerSubmitInvoker
            onSubmit={(nextSubmission) => {
              submission = nextSubmission;
            }}
          />
        </Composer.Root>
      </ChatProvider>,
    );

    fireEvent.click(screen.getByText("Submit directly"));
    const input = screen.getByLabelText("Message") as HTMLTextAreaElement;
    const inputAfterSubmit = input.value;
    fireEvent.change(input, { target: { value: "New draft" } });

    if (submission === undefined) {
      throw new Error("Expected a composer submission promise");
    }

    const rejection = expect(submission).rejects.toThrow("stream failed");
    await act(async () => {
      sendCompletion.reject(new Error("stream failed"));
      await rejection;
    });

    expect(inputAfterSubmit).toBe("");
    expect(input.value).toBe("New draft");
  });

  it("does not clear empty or streaming default submissions", () => {
    const emptySendMessage = vi.fn(async () => {});
    const emptyInputChange = vi.fn();
    const empty = render(
      <ChatProvider controller={createChatController({ sendMessage: emptySendMessage })}>
        <Composer.Root aria-label="Empty form" defaultInput="   " onInputChange={emptyInputChange}>
          <Composer.TextareaInput />
          <Composer.Submit />
        </Composer.Root>
      </ChatProvider>,
    );

    fireEvent.submit(empty.getByLabelText("Empty form"));

    expect(emptySendMessage).not.toHaveBeenCalled();
    expect(emptyInputChange).not.toHaveBeenCalled();
    expect((empty.getByLabelText("Message") as HTMLTextAreaElement).value).toBe("   ");
    empty.unmount();

    const streamingSendMessage = vi.fn(async () => {});
    const streamingInputChange = vi.fn();
    const streaming = render(
      <ChatProvider
        controller={createChatController({
          sendMessage: streamingSendMessage,
          status: "streaming",
        })}
      >
        <Composer.Root
          aria-label="Streaming form"
          defaultInput="Busy"
          onInputChange={streamingInputChange}
        >
          <Composer.TextareaInput />
          <Composer.Submit />
        </Composer.Root>
      </ChatProvider>,
    );

    fireEvent.submit(streaming.getByLabelText("Streaming form"));

    expect(streamingSendMessage).not.toHaveBeenCalled();
    expect(streamingInputChange).not.toHaveBeenCalled();
    expect((streaming.getByLabelText("Message") as HTMLTextAreaElement).value).toBe("Busy");
  });

  it("does not send a captured default payload twice in the same tick", async () => {
    const sendCompletion = createDeferred();
    const sendMessage = vi.fn(() => sendCompletion.promise);

    render(
      <ChatProvider controller={createChatController({ sendMessage })}>
        <Composer.Root aria-label="Chat form" defaultInput="Hello">
          <Composer.TextareaInput />
          <Composer.Submit />
        </Composer.Root>
      </ChatProvider>,
    );

    const form = screen.getByLabelText("Chat form");
    act(() => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    const callsWhilePending = sendMessage.mock.calls.length;
    await act(async () => {
      sendCompletion.resolve();
      await sendCompletion.promise;
    });

    expect(callsWhilePending).toBe(1);
    expect(sendMessage).toHaveBeenCalledWith({ text: "Hello" });
  });

  it("submits quote-only composer messages", async () => {
    const sendMessage = vi.fn(async () => {});
    const quote = { text: "Quoted text", messageId: "assistant_1" };

    render(
      <ChatProvider controller={createChatController({ sendMessage })}>
        <Composer.Root defaultQuote={quote}>
          <Composer.Quote />
          <Composer.Submit />
        </Composer.Root>
      </ChatProvider>,
    );

    fireEvent.click(screen.getByText("Send"));

    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledWith({
        text: "> Quoted text",
        metadata: { quote },
      });
    });
    expect(screen.queryByText("Quoted text")).toBeNull();
  });

  it("renders thread defaults and updates scroll state", () => {
    const scrollTo = vi.fn();
    const onScroll = vi.fn();

    render(
      <ChatProvider
        controller={createChatController({
          messages: [textMessage("assistant_1", "assistant", "Hello")],
        })}
      >
        <Thread.Root>
          <Thread.Viewport
            data-testid="viewport"
            onScroll={onScroll}
            ref={(node) => {
              if (node === null) {
                return;
              }

              Object.defineProperties(node, {
                clientHeight: { configurable: true, value: 20 },
                scrollHeight: { configurable: true, value: 100 },
                scrollTo: { configurable: true, value: scrollTo },
              });
            }}
          >
            <Thread.Empty data-testid="empty">Empty</Thread.Empty>
            <Thread.Messages />
            <Thread.ScrollToBottom />
          </Thread.Viewport>
        </Thread.Root>
      </ChatProvider>,
    );

    expect(screen.queryByTestId("empty")).toBeNull();
    expect(screen.getByText("Hello")).toBeTruthy();
    expect(scrollTo).toHaveBeenCalledWith({ top: 100, behavior: "auto" });

    const viewport = screen.getByTestId("viewport");
    Object.defineProperty(viewport, "scrollTop", { configurable: true, value: 0 });
    fireEvent.scroll(viewport);

    const scrollButton = screen.getByText("Scroll to bottom") as HTMLButtonElement;
    expect(onScroll).toHaveBeenCalledTimes(1);
    expect(scrollButton.disabled).toBe(false);

    fireEvent.click(scrollButton);

    expect(scrollTo).toHaveBeenLastCalledWith({ top: 100, behavior: "smooth" });
  });

  it("renders status, loading, error, and suggestions", () => {
    const sendMessage = vi.fn(async () => {});

    const { rerender } = render(
      <ChatProvider
        controller={createChatController({
          sendMessage,
          status: "streaming",
          suggestions: [{ id: "s1", prompt: "Summarize", label: "Summarize this" }],
        })}
      >
        <Thread.Root>
          <Thread.Status data-testid="thread-status" />
          <Thread.Loading data-testid="thread-loading" />
          <Thread.Error />
          <Thread.Suggestions />
        </Thread.Root>
      </ChatProvider>,
    );

    expect(screen.getByTestId("thread-status").getAttribute("data-state")).toBe("streaming");
    expect(screen.getByTestId("thread-loading")).toBeTruthy();
    expect((screen.getByText("Summarize this") as HTMLButtonElement).disabled).toBe(true);

    rerender(
      <ChatProvider
        controller={createChatController({
          sendMessage,
          status: "error",
          error: new Error("Request failed"),
          suggestions: [{ id: "s1", prompt: "Summarize", label: "Summarize this" }],
        })}
      >
        <Thread.Root>
          <Thread.Status data-testid="thread-status" />
          <Thread.Loading data-testid="thread-loading" />
          <Thread.Error />
          <Thread.Suggestions />
        </Thread.Root>
      </ChatProvider>,
    );

    expect(screen.queryByTestId("thread-loading")).toBeNull();
    expect(screen.getByTestId("thread-status").getAttribute("data-state")).toBe("error");
    expect(screen.getByText("Request failed")).toBeTruthy();
    fireEvent.click(screen.getByText("Summarize this"));

    expect(sendMessage).toHaveBeenCalledWith({ text: "Summarize" });
  });

  it("controls optional thread collection wrappers with keepMounted", () => {
    const { container } = render(
      <ChatProvider controller={createChatController()}>
        <Thread.Root>
          <Thread.Messages data-testid="messages" />
          <Thread.Messages data-testid="messages-unmounted" keepMounted={false} />
          <Thread.Suggestions data-testid="suggestions" />
          <Thread.Suggestions data-testid="suggestions-mounted" keepMounted />
        </Thread.Root>
      </ChatProvider>,
    );

    expect(screen.getByTestId("messages").getAttribute("data-state")).toBe("empty");
    expect(screen.queryByTestId("messages-unmounted")).toBeNull();
    expect(screen.queryByTestId("suggestions")).toBeNull();
    expect(screen.getByTestId("suggestions-mounted").getAttribute("data-state")).toBe("empty");
    expect(container.querySelector('[data-role="suggestions"]')).toBeTruthy();
  });

  it("adds file attachments and submits them with composer input", async () => {
    const sendMessage = vi.fn(async () => {});
    const file = new File(["hello"], "hello.txt", { type: "text/plain" });

    const { container } = render(
      <ChatProvider controller={createChatController({ sendMessage })}>
        <Composer.Root defaultInput="read this">
          <Composer.AddAttachment />
          <Composer.Attachments />
          <Composer.Input />
          <Composer.Submit />
        </Composer.Root>
      </ChatProvider>,
    );

    expect(container.querySelector('[data-role="attachments"]')).toBeNull();

    const input = container.querySelector('input[type="file"]');
    expect(input).toBeInstanceOf(HTMLInputElement);
    fireEvent.change(input as HTMLInputElement, { target: { files: [file] } });

    await waitFor(() => {
      expect(container.querySelector('[data-role="attachments"]')).toBeInstanceOf(HTMLDivElement);
      expect(screen.getByText("hello.txt")).toBeTruthy();
    });

    fireEvent.click(screen.getByText("Send"));

    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledWith({
        text: "read this",
        attachments: [
          expect.objectContaining({
            type: "document",
            name: "hello.txt",
            mediaType: "text/plain",
          }),
        ],
      });
    });

    await waitFor(() => {
      expect(container.querySelector('[data-role="attachments"]')).toBeNull();
    });
  });

  it("supports controlled composer input and attachments", async () => {
    const sendMessage = vi.fn(async () => {});
    const onInputChange = vi.fn();
    const onAttachmentsChange = vi.fn();
    const file = new File(["hello"], "controlled.txt", { type: "text/plain" });

    function ControlledComposer() {
      const [input, setInput] = useState("draft");
      const [attachments, setAttachments] = useState<UIAttachment[]>([]);

      return (
        <ChatProvider controller={createChatController({ sendMessage })}>
          <Composer.Root
            attachments={attachments}
            input={input}
            onAttachmentsChange={(nextAttachments) => {
              onAttachmentsChange(nextAttachments);
              setAttachments(nextAttachments);
            }}
            onInputChange={(nextInput) => {
              onInputChange(nextInput);
              setInput(nextInput);
            }}
          >
            <Composer.Attachments />
            <Composer.AttachmentInput data-testid="attachment-input" />
            <Composer.Input />
            <ComposerInputSetter value="controlled">Set controlled</ComposerInputSetter>
            <Composer.Submit />
          </Composer.Root>
        </ChatProvider>
      );
    }

    render(<ControlledComposer />);

    const input = composerEditor();
    expect(input.textContent).toBe("draft");
    fireEvent.click(screen.getByText("Set controlled"));

    expect(onInputChange).toHaveBeenCalledWith("controlled");

    fireEvent.change(screen.getByTestId("attachment-input"), { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByText("controlled.txt")).toBeTruthy();
    });

    expect(onAttachmentsChange).toHaveBeenLastCalledWith([
      expect.objectContaining({
        type: "document",
        name: "controlled.txt",
        mediaType: "text/plain",
      }),
    ]);

    fireEvent.click(screen.getByText("Send"));

    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledWith({
        text: "controlled",
        attachments: [
          expect.objectContaining({
            type: "document",
            name: "controlled.txt",
          }),
        ],
      });
    });
    expect(onInputChange).toHaveBeenLastCalledWith("");
    expect(onAttachmentsChange).toHaveBeenLastCalledWith([]);
  });

  it("renders trigger menu items and submits selected entities as metadata", async () => {
    const sendMessage = vi.fn(async () => {});

    render(
      <ChatProvider controller={createChatController({ sendMessage })}>
        <Composer.Root triggers={[peopleTrigger]}>
          <Composer.Input />
          <ComposerTriggerOpener />
          <Composer.TriggerMenu />
          <Composer.Submit />
        </Composer.Root>
      </ChatProvider>,
    );

    fireEvent.click(screen.getByText("Open people"));

    const item = screen.getByText("Ada");
    expect(item.getAttribute("data-state")).toBe("selected");
    fireEvent.click(item);
    fireEvent.click(screen.getByText("Send"));

    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledWith({
        text: "@Ada",
        metadata: {
          composer: {
            entities: [
              {
                id: "user_ada",
                triggerId: "people",
                trigger: "@",
                label: "Ada",
                text: "@Ada",
                range: { from: 0, to: 4 },
                data: { kind: "user" },
              },
            ],
          },
        },
      });
    });
  });

  it("preserves explicit null trigger data in submitted entity metadata", async () => {
    const sendMessage = vi.fn(async () => {});
    const trigger: ComposerTriggerDefinition = {
      id: "people",
      char: "@",
      items: [{ id: "user_ada", label: "Ada", data: null }],
    };

    render(
      <ChatProvider controller={createChatController({ sendMessage })}>
        <Composer.Root triggers={[trigger]}>
          <Composer.Input />
          <Composer.TriggerMenu />
          <Composer.Submit />
        </Composer.Root>
      </ChatProvider>,
    );

    act(() => {
      composerTiptapEditor().commands.insertContent("@");
    });
    await waitFor(() => expect(screen.getByText("Ada")).toBeTruthy());
    fireEvent.click(screen.getByText("Ada"));
    fireEvent.click(screen.getByText("Send"));

    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledWith({
        text: "@Ada ",
        metadata: {
          composer: {
            entities: [
              {
                id: "user_ada",
                triggerId: "people",
                trigger: "@",
                label: "Ada",
                text: "@Ada",
                range: { from: 0, to: 4 },
                data: null,
              },
            ],
          },
        },
      });
    });
  });

  it("filters and selects trigger entities through the TipTap editor", async () => {
    const sendMessage = vi.fn(async () => {});
    const trigger: ComposerTriggerDefinition = {
      id: "people",
      char: "@",
      items: [
        { id: "user_ada", label: "Ada", data: { kind: "user" } },
        { id: "user_grace", label: "Grace", text: "@grace-hopper" },
        { id: "user_lin", label: "Lin" },
      ],
    };

    render(
      <ChatProvider controller={createChatController({ sendMessage })}>
        <Composer.Root triggers={[trigger]}>
          <Composer.Input />
          <Composer.TriggerMenu />
          <ComposerStateSnapshot />
          <Composer.Submit />
        </Composer.Root>
      </ChatProvider>,
    );

    act(() => {
      composerTiptapEditor().commands.insertContent("@a");
    });

    await waitFor(() => {
      expect(screen.getByText("Ada")).toBeTruthy();
      expect(screen.getByText("Grace")).toBeTruthy();
    });
    expect(screen.queryByText("Lin")).toBeNull();
    expect(screen.getByText("Ada").getAttribute("data-state")).toBe("selected");

    fireEvent.keyDown(composerEditor(), { key: "ArrowDown" });
    expect(screen.getByText("Grace").getAttribute("data-state")).toBe("selected");
    const selection = window.getSelection();

    if (selection !== null) {
      vi.spyOn(selection, "collapseToEnd").mockImplementation(() => {});
    }

    fireEvent.keyDown(composerEditor(), { key: "Enter" });

    await waitFor(() => {
      expect(composerEditor().textContent).toBe("@grace-hopper ");
    });
    expect(screen.getByTestId("composer-state").textContent).toBe(
      JSON.stringify({
        input: "@grace-hopper ",
        attachmentIds: [],
        entityIds: ["user_grace"],
      }),
    );

    fireEvent.click(screen.getByText("Send"));
    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledWith({
        text: "@grace-hopper ",
        metadata: {
          composer: {
            entities: [
              {
                id: "user_grace",
                triggerId: "people",
                trigger: "@",
                label: "Grace",
                text: "@grace-hopper",
                range: { from: 0, to: 13 },
              },
            ],
          },
        },
      });
    });
  });

  it("resolves async trigger items with editor context and supports escape", async () => {
    const itemsCompletion =
      createDeferred<Array<{ id: string; label: string; data: { kind: string } }>>();
    const items = vi.fn((_args: ComposerTriggerItemsArgs) => itemsCompletion.promise);
    const trigger: ComposerTriggerDefinition = {
      id: "projects",
      char: "#",
      minQueryLength: 2,
      items,
    };

    render(
      <ChatProvider controller={createChatController()}>
        <Composer.Root defaultInput="Review " triggers={[trigger]}>
          <Composer.Input />
          <Composer.TriggerMenu data-testid="trigger-menu" />
        </Composer.Root>
      </ChatProvider>,
    );

    act(() => {
      composerTiptapEditor().commands.focus("end");
      composerTiptapEditor().commands.insertContent("#an");
    });

    await waitFor(() => {
      expect(items).toHaveBeenCalledTimes(1);
    });
    expect(items.mock.calls[0]?.[0]).toMatchObject({
      trigger,
      query: "an",
      input: "Review ",
      entities: [],
      signal: expect.any(AbortSignal),
    });
    expect(screen.getByTestId("trigger-menu").getAttribute("data-state")).toBe("loading");

    await act(async () => {
      itemsCompletion.resolve([{ id: "project_anvia", label: "Anvia", data: { kind: "project" } }]);
      await itemsCompletion.promise;
    });

    await waitFor(() => {
      expect(screen.getByText("Anvia")).toBeTruthy();
      expect(screen.getByTestId("trigger-menu").getAttribute("data-loading")).toBeNull();
    });

    fireEvent.keyDown(composerEditor(), { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByTestId("trigger-menu")).toBeNull();
    });
  });

  it("renders mention tokens with renderEntity without changing the saved text", async () => {
    const renderEntity = vi.fn((entity: { label: string; data?: unknown }) => (
      <b data-testid="chip">{entity.label}!</b>
    ));
    const onEntitiesChange = vi.fn();

    render(
      <ChatProvider controller={createChatController()}>
        <Composer.Root
          triggers={[{ id: "people", char: "@", items: () => [] }]}
          onEntitiesChange={onEntitiesChange}
        >
          <Composer.Input renderEntity={(entity) => renderEntity(entity)} />
        </Composer.Root>
      </ChatProvider>,
    );

    act(() => {
      composerTiptapEditor().commands.insertContent({
        type: "composerEntity",
        attrs: {
          id: "main",
          label: "main",
          triggerId: "people",
          mentionSuggestionChar: "@",
          data: { name: "Main" },
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("chip").textContent).toBe("main!");
    });
    expect(renderEntity.mock.calls[0]?.[0]).toMatchObject({
      id: "main",
      text: "@main",
      data: { name: "Main" },
    });
    expect(onEntitiesChange).toHaveBeenLastCalledWith([
      expect.objectContaining({ id: "main", text: "@main", range: { from: 0, to: 5 } }),
    ]);
  });

  it("handles trigger recreation and conditional remounts safely in Strict Mode", async () => {
    const sendMessage = vi.fn(async () => {});
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const addEventListener = vi.spyOn(HTMLElement.prototype, "addEventListener");
    const removeEventListener = vi.spyOn(HTMLElement.prototype, "removeEventListener");
    const documentsLoaded = createDeferred<Array<{ id: string; title: string }>>();

    function TriggerComposer({
      documents,
      visible = true,
    }: {
      documents: Array<{ id: string; title: string }>;
      visible?: boolean;
    }) {
      const triggers = useMemo<ComposerTriggerDefinition[]>(
        () => [
          {
            id: "document",
            char: "@",
            minQueryLength: 0,
            allowSpaces: true,
            items: ({ query }) =>
              documents
                .filter((document) => document.title.toLowerCase().includes(query.toLowerCase()))
                .map((document) => ({
                  id: document.id,
                  label: document.title,
                })),
          },
        ],
        [documents],
      );

      return (
        <ChatProvider controller={createChatController({ sendMessage })}>
          {visible ? (
            <Composer.Root defaultInput="hello" triggers={triggers}>
              <Composer.Input />
              <Composer.TriggerMenu />
            </Composer.Root>
          ) : null}
        </ChatProvider>
      );
    }

    function AsyncTriggerComposer() {
      const [documents, setDocuments] = useState<Array<{ id: string; title: string }>>([]);

      useEffect(() => {
        let active = true;
        void documentsLoaded.promise.then((loadedDocuments) => {
          if (active) {
            setDocuments(loadedDocuments);
          }
        });
        return () => {
          active = false;
        };
      }, []);

      return <TriggerComposer documents={documents} />;
    }

    const emptyDocuments: Array<{ id: string; title: string }> = [];
    const asyncRender = render(
      <StrictMode>
        <AsyncTriggerComposer />
      </StrictMode>,
    );

    await act(async () => {
      documentsLoaded.resolve([{ id: "document-1", title: "Example document" }]);
      await documentsLoaded.promise;
    });

    fireEvent.keyDown(composerEditor(), { key: "Enter" });
    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledTimes(1);
    });
    asyncRender.unmount();

    const strictRender = render(
      <StrictMode>
        <TriggerComposer documents={emptyDocuments} />
      </StrictMode>,
    );

    for (let revision = 2; revision <= 4; revision += 1) {
      strictRender.rerender(
        <StrictMode>
          <TriggerComposer
            documents={[{ id: `document-${revision}`, title: `Document ${revision}` }]}
          />
        </StrictMode>,
      );
    }

    strictRender.rerender(
      <StrictMode>
        <TriggerComposer documents={emptyDocuments} visible={false} />
      </StrictMode>,
    );
    strictRender.rerender(
      <StrictMode>
        <TriggerComposer documents={emptyDocuments} />
      </StrictMode>,
    );
    strictRender.unmount();

    const immediateUnmount = render(
      <StrictMode>
        <TriggerComposer documents={emptyDocuments} />
      </StrictMode>,
    );
    immediateUnmount.unmount();

    const nonStrictRender = render(<TriggerComposer documents={emptyDocuments} />);
    nonStrictRender.rerender(
      <TriggerComposer documents={[{ id: "document-5", title: "Document 5" }]} />,
    );
    nonStrictRender.unmount();

    const composerEditorElements = new Set(
      addEventListener.mock.calls.flatMap(([type], index) => {
        const element = addEventListener.mock.contexts[index] as HTMLElement;
        return type === "keydown" && element.classList.contains("ProseMirror") ? [element] : [];
      }),
    );
    const composerEditorListenerCalls = (
      spy: typeof addEventListener | typeof removeEventListener,
    ) =>
      spy.mock.calls.filter(
        ([type], index) =>
          type === "keydown" && composerEditorElements.has(spy.mock.contexts[index] as HTMLElement),
      );

    await waitFor(() => {
      expect(composerEditorListenerCalls(removeEventListener)).toHaveLength(
        composerEditorListenerCalls(addEventListener).length,
      );
    });

    expect(
      consoleError.mock.calls.some((args) =>
        args.some((argument) => String(argument).includes("[tiptap error]")),
      ),
    ).toBe(false);
    expect(composerEditorListenerCalls(addEventListener).length).toBeGreaterThan(0);
    expect(
      addEventListener.mock.calls.filter(
        ([type, , options], index) =>
          type === "keydown" &&
          options === true &&
          (addEventListener.mock.contexts[index] as HTMLElement).classList.contains("ProseMirror"),
      ),
    ).toHaveLength(0);
    expect(
      removeEventListener.mock.calls.filter(
        ([type, , options], index) =>
          type === "keydown" &&
          options === true &&
          (removeEventListener.mock.contexts[index] as HTMLElement).classList.contains(
            "ProseMirror",
          ),
      ),
    ).toHaveLength(0);
  });

  it("keeps disabled trigger items inert and selects enabled items with the mouse", async () => {
    const trigger: ComposerTriggerDefinition = {
      id: "people",
      char: "@",
      items: [
        { id: "blocked", label: "Blocked", disabled: true },
        { id: "user_ada", label: "Ada" },
      ],
    };

    render(
      <ChatProvider controller={createChatController()}>
        <Composer.Root triggers={[trigger]}>
          <Composer.Input />
          <Composer.TriggerMenu />
        </Composer.Root>
      </ChatProvider>,
    );

    act(() => {
      composerTiptapEditor().commands.insertContent("@");
    });
    await waitFor(() => {
      expect(screen.getByText("Blocked")).toBeTruthy();
      expect(screen.getByText("Ada")).toBeTruthy();
    });

    fireEvent.click(screen.getByText("Blocked"));
    expect(composerEditor().textContent).toBe("@");
    expect(screen.getByText("Blocked").getAttribute("data-state")).toBe("disabled");

    fireEvent.mouseEnter(screen.getByText("Ada"));
    expect(screen.getByText("Ada").getAttribute("data-state")).toBe("selected");
    const selection = window.getSelection();

    if (selection !== null) {
      vi.spyOn(selection, "collapseToEnd").mockImplementation(() => {});
    }

    fireEvent.click(screen.getByText("Ada"));

    await waitFor(() => {
      expect(composerEditor().textContent).toBe("@Ada ");
    });
  });

  it("keeps trigger menu mounted with render children while inactive", () => {
    render(
      <ChatProvider controller={createChatController()}>
        <Composer.Root triggers={[peopleTrigger]}>
          <Composer.TriggerMenu keepMounted data-testid="trigger-menu">
            {() => <span>Active trigger</span>}
          </Composer.TriggerMenu>
        </Composer.Root>
      </ChatProvider>,
    );

    const menu = screen.getByTestId("trigger-menu");
    expect(menu.getAttribute("data-state")).toBe("closed");
    expect(menu.textContent).toBe("");
  });

  it("supports custom composer submit from form submit and Enter", async () => {
    const sendMessage = vi.fn(async () => {});
    const attachment: UIAttachment = {
      id: "attachment_1",
      type: "document",
      name: "notes.txt",
      mediaType: "text/plain",
      data: "hello",
    };
    const submitMessage = vi.fn<ComposerSubmitMessage>(
      async ({ input, attachments, chat, clear }) => {
        await chat.sendMessage({
          text: input,
          attachments,
          metadata: { source: "custom" },
        });
        clear();
      },
    );

    const { container } = render(
      <ChatProvider controller={createChatController({ sendMessage })}>
        <Composer.Root
          defaultAttachments={[attachment]}
          defaultInput="button"
          submitMessage={submitMessage}
        >
          <Composer.Attachments />
          <Composer.Input />
          <ComposerInputSetter value="enter">Set enter</ComposerInputSetter>
          <Composer.Submit />
        </Composer.Root>
      </ChatProvider>,
    );

    fireEvent.click(screen.getByText("Send"));

    await waitFor(() => {
      expect(submitMessage).toHaveBeenCalledTimes(1);
    });
    expect(submitMessage.mock.calls[0]?.[0]).toMatchObject({
      input: "button",
      attachments: [attachment],
      chat: expect.objectContaining({ sendMessage }),
    });
    expect(typeof submitMessage.mock.calls[0]?.[0].clear).toBe("function");
    expect(sendMessage).toHaveBeenNthCalledWith(1, {
      text: "button",
      attachments: [attachment],
      metadata: { source: "custom" },
    });

    await waitFor(() => {
      expect(composerEditor().textContent).toBe("");
    });
    expect(container.querySelector('[data-role="attachments"]')).toBeNull();

    fireEvent.click(screen.getByText("Set enter"));
    fireEvent.keyDown(composerEditor(), { key: "Enter" });

    await waitFor(() => {
      expect(submitMessage).toHaveBeenCalledTimes(2);
    });
    expect(sendMessage).toHaveBeenNthCalledWith(2, {
      text: "enter",
      attachments: [],
      metadata: { source: "custom" },
    });
  });

  it("rejects non-JSON entity data before custom composer submit", async () => {
    const submitMessage = vi.fn<ComposerSubmitMessage>(async () => {});
    const entity: ComposerEntity = {
      id: "user_ada",
      triggerId: "people",
      trigger: "@",
      label: "Ada",
      text: "@Ada",
      range: { from: 0, to: 4 },
      data: new Date() as never,
    };
    let submission: Promise<void> | undefined;

    render(
      <ChatProvider controller={createChatController()}>
        <Composer.Root defaultEntities={[entity]} defaultInput="@Ada" submitMessage={submitMessage}>
          <ComposerSubmitInvoker
            onSubmit={(value) => {
              submission = value;
            }}
          />
        </Composer.Root>
      </ChatProvider>,
    );

    fireEvent.click(screen.getByText("Submit directly"));

    if (submission === undefined) throw new Error("Expected a composer submission promise");

    await expect(submission).rejects.toThrow("Composer entity data must be a JSON value.");
    expect(submitMessage).not.toHaveBeenCalled();
  });

  it("lets custom composer submit control when state is cleared", async () => {
    const attachment: UIAttachment = {
      id: "attachment_1",
      type: "document",
      name: "controlled.txt",
      mediaType: "text/plain",
      data: "hello",
    };
    const submitMessage = vi.fn<ComposerSubmitMessage>(async () => {});

    function ControlledComposer() {
      const [input, setInput] = useState("draft");
      const [attachments, setAttachments] = useState<UIAttachment[]>([attachment]);

      return (
        <ChatProvider controller={createChatController()}>
          <Composer.Root
            attachments={attachments}
            input={input}
            onAttachmentsChange={setAttachments}
            onInputChange={setInput}
            submitMessage={submitMessage}
          >
            <Composer.Attachments />
            <Composer.Input />
            <Composer.Submit />
          </Composer.Root>
        </ChatProvider>
      );
    }

    render(<ControlledComposer />);

    fireEvent.click(screen.getByText("Send"));

    await waitFor(() => {
      expect(submitMessage).toHaveBeenCalledTimes(1);
    });
    expect(composerEditor().textContent).toBe("draft");
    expect(screen.getByText("controlled.txt")).toBeTruthy();

    submitMessage.mockImplementationOnce(async ({ clear }) => {
      clear();
    });
    fireEvent.click(screen.getByText("Send"));

    await waitFor(() => {
      expect(composerEditor().textContent).toBe("");
    });
    expect(screen.queryByText("controlled.txt")).toBeNull();
  });

  it("allows custom composer submit while streaming and blocks empty submits", async () => {
    const submitMessage = vi.fn<ComposerSubmitMessage>(async () => {});
    const { rerender } = render(
      <ChatProvider controller={createChatController()}>
        <Composer.Root aria-label="Chat form" submitMessage={submitMessage}>
          <Composer.Input />
          <Composer.Submit />
        </Composer.Root>
      </ChatProvider>,
    );

    fireEvent.submit(screen.getByLabelText("Chat form"));

    expect(submitMessage).not.toHaveBeenCalled();

    rerender(
      <ChatProvider controller={createChatController({ status: "streaming" })}>
        <Composer.Root aria-label="Chat form" input="queued" submitMessage={submitMessage}>
          <Composer.Input disabled={false} />
          <Composer.Submit />
        </Composer.Root>
      </ChatProvider>,
    );

    const editorWrapper = screen.getByLabelText("Chat form").querySelector('[data-role="editor"]');
    expect(editorWrapper?.getAttribute("data-state")).toBe("enabled");
    expect(screen.getByRole("button", { name: "Send" }).hasAttribute("disabled")).toBe(false);

    fireEvent.submit(screen.getByLabelText("Chat form"));

    await waitFor(() => {
      expect(submitMessage).toHaveBeenCalledTimes(1);
    });
    expect(submitMessage.mock.calls[0]?.[0].input).toBe("queued");
  });

  it("does not submit on Enter when a composer trigger menu is active", () => {
    const sendMessage = vi.fn(async () => {});

    render(
      <ChatProvider controller={createChatController({ sendMessage })}>
        <Composer.Root defaultInput="@ad" triggers={[peopleTrigger]}>
          <Composer.Input />
          <ComposerTriggerOpener />
          <Composer.TriggerMenu />
          <Composer.Submit />
        </Composer.Root>
      </ChatProvider>,
    );

    fireEvent.click(screen.getByText("Open people"));

    const editorWrapper = document.querySelector('[data-role="editor"]');
    expect(editorWrapper).not.toBeNull();
    fireEvent.keyDown(editorWrapper!, { key: "Enter" });

    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("respects explicit disabled prop on initial Composer.Input mount and blocks Enter submission", () => {
    const submitMessage = vi.fn<ComposerSubmitMessage>(async () => {});
    const { unmount } = render(
      <ChatProvider controller={createChatController({ status: "ready" })}>
        <Composer.Root defaultInput="hello" submitMessage={submitMessage}>
          <Composer.Input disabled={true} />
        </Composer.Root>
      </ChatProvider>,
    );

    const editorWrapper = document.querySelector('[data-role="editor"]');
    expect(editorWrapper?.getAttribute("data-state")).toBe("disabled");
    expect(editorWrapper?.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("textbox", { name: "Message" }).getAttribute("contenteditable")).toBe(
      "false",
    );

    fireEvent.keyDown(editorWrapper!, { key: "Enter" });
    expect(submitMessage).not.toHaveBeenCalled();

    unmount();

    render(
      <ChatProvider controller={createChatController({ status: "streaming" })}>
        <Composer.Root defaultInput="queued" submitMessage={submitMessage}>
          <Composer.Input disabled={false} />
        </Composer.Root>
      </ChatProvider>,
    );

    const streamingWrapper = document.querySelector('[data-role="editor"]');
    expect(streamingWrapper?.getAttribute("data-state")).toBe("enabled");
    expect(screen.getByRole("textbox", { name: "Message" }).getAttribute("contenteditable")).toBe(
      "true",
    );
  });

  it("respects prevented composer submit and supports stop", () => {
    const sendMessage = vi.fn(async () => {});
    const stop = vi.fn();

    const { rerender } = render(
      <ChatProvider controller={createChatController({ sendMessage })}>
        <Composer.Root
          aria-label="Chat form"
          defaultInput="blocked"
          onSubmit={(event) => {
            event.preventDefault();
          }}
        >
          <Composer.Input />
          <Composer.Submit />
        </Composer.Root>
      </ChatProvider>,
    );

    fireEvent.submit(screen.getByLabelText("Chat form"));

    expect(sendMessage).not.toHaveBeenCalled();

    rerender(
      <ChatProvider controller={createChatController({ status: "streaming", stop })}>
        <Composer.Root>
          <Composer.Stop />
        </Composer.Root>
      </ChatProvider>,
    );

    fireEvent.click(screen.getByText("Stop"));

    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("submits composer input from Enter", async () => {
    const sendMessage = vi.fn(async () => {});

    render(
      <ChatProvider controller={createChatController({ sendMessage })}>
        <Composer.Root defaultInput="hello">
          <Composer.Input />
        </Composer.Root>
      </ChatProvider>,
    );

    await waitFor(() => {
      expect(composerEditor().textContent).toBe("hello");
    });
    const input = composerEditor();
    fireEvent.keyDown(input, { code: "Enter", key: "Enter", keyCode: 13 });

    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledTimes(1);
    });
    expect(sendMessage).toHaveBeenCalledWith({ text: "hello" });
  });

  it("auto-resizes composer input up to the configured max rows", () => {
    vi.spyOn(window, "getComputedStyle").mockReturnValue({
      borderBottomWidth: "1px",
      borderTopWidth: "1px",
      boxSizing: "border-box",
      fontSize: "16px",
      lineHeight: "20px",
      paddingBottom: "4px",
      paddingTop: "4px",
    } as CSSStyleDeclaration);
    let scrollHeight = 48;

    render(
      <ChatProvider controller={createChatController()}>
        <Composer.Root>
          <Composer.TextareaInput
            maxRows={3}
            minRows={2}
            ref={(node) => {
              if (node === null) {
                return;
              }

              Object.defineProperty(node, "scrollHeight", {
                configurable: true,
                get: () => scrollHeight,
              });
            }}
          />
        </Composer.Root>
      </ChatProvider>,
    );

    const input = screen.getByLabelText("Message") as HTMLTextAreaElement;
    expect(input.getAttribute("rows")).toBe("2");
    expect(input.style.height).toBe("50px");
    expect(input.style.overflowY).toBe("hidden");

    scrollHeight = 96;
    fireEvent.change(input, { target: { value: "one\ntwo\nthree\nfour" } });

    expect(input.style.height).toBe("70px");
    expect(input.style.overflowY).toBe("auto");
  });
});
