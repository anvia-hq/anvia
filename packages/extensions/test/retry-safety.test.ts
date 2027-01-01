import { createTool, type ToolkitOptions } from "@anvia/core/tool";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  withToolCache,
  withToolRetry,
  withToolSummary,
  withToolTimeout,
  type ToolRetryOptions,
} from "../src/tools";
import { email, type EmailToolName } from "../src/tools/email";
import { httpClient } from "../src/tools/http";

const retry: ToolRetryOptions = { maxAttempts: 3, sleep: async () => undefined };

function failingEmail(options: ToolkitOptions<EmailToolName> = {}) {
  const sent: unknown[] = [];
  const toolkit = email({
    from: "a@example.com",
    provider: {
      name: "fake",
      async send(request) {
        sent.push(request);
        throw new Error("connection lost after the message was accepted");
      },
    },
    ...options,
  });
  return { sent, toolkit };
}

const message = { to: ["b@example.com"], subject: "Hi", text: "Hello" };

describe("withToolRetry default", () => {
  it.each([
    ["by default", {}],
    ["with approval turned off and a prefix", { requiresApproval: false, prefix: "crm_" }],
  ])("sends an email once %s", async (_name, options) => {
    const { sent, toolkit } = failingEmail(options);
    const wrapped = withToolRetry(withToolTimeout(toolkit, { timeoutMs: 5_000 }), retry);

    await expect(wrapped.tools[0]!.call(message)).rejects.toThrow(/connection lost/);
    expect(sent).toHaveLength(1);
  });

  it("sends an email once through the other wrappers", async () => {
    const { sent, toolkit } = failingEmail({ requiresApproval: false });
    const wrapped = withToolRetry(withToolSummary(withToolCache(toolkit, { ttlMs: 1_000 })), retry);

    await expect(wrapped.tools[0]!.call(message)).rejects.toThrow(/connection lost/);
    expect(sent).toHaveLength(1);
  });

  it("lets retryOn opt in", async () => {
    const { sent, toolkit } = failingEmail();
    const wrapped = withToolRetry(toolkit, { ...retry, retryOn: () => true });

    await expect(wrapped.tools[0]!.call(message)).rejects.toThrow(/connection lost/);
    expect(sent).toHaveLength(3);
  });

  it.each([
    [true, 1],
    [false, 3],
    [undefined, 3],
  ])("calls a custom tool with requiresApproval %s %i time(s)", async (requiresApproval, calls) => {
    let count = 0;
    const definition = {
      name: "custom",
      description: "Fails",
      inputSchema: z.object({}),
      handler: () => {
        count += 1;
        throw new Error("failed");
      },
    };
    const tool =
      requiresApproval === undefined
        ? createTool(definition)
        : createTool({ ...definition, requiresApproval });

    await expect(withToolRetry(tool, retry).call({})).rejects.toThrow("failed");
    expect(count).toBe(calls);
  });

  it.each([
    ["GET", 3],
    ["DELETE", 3],
    ["POST", 1],
    ["PATCH", 1],
  ])("sends a failing HTTP %s %i time(s)", async (method, calls) => {
    let count = 0;
    const client = httpClient({
      baseUrl: "https://api.example.com",
      resolveAddress: async () => [{ address: "93.184.216.34", family: 4 }],
      fetch: async () => {
        count += 1;
        throw new Error("socket closed");
      },
    });
    const wrapped = withToolRetry(client, retry);

    await expect(wrapped.tools[0]!.call({ method, url: "/items" })).rejects.toThrow(
      "socket closed",
    );
    expect(count).toBe(calls);
  });
});
