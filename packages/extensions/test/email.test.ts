import { describe, expect, it, vi } from "vitest";
import { email, resend, type EmailProvider } from "../src/tools/email";

function fakeProvider(): EmailProvider & { send: ReturnType<typeof vi.fn> } {
  return { name: "fake", send: vi.fn(async () => ({ id: "msg_1" })) };
}

const base = { from: "bot@anvia.dev" };

describe("email toolkit", () => {
  it("requires approval by default and can be overridden", () => {
    const provider = fakeProvider();

    expect(email({ ...base, provider }).tools[0]!.requiresApproval).toBeTruthy();
    expect(
      email({ ...base, provider, requiresApproval: false }).tools[0]!.requiresApproval,
    ).toBeFalsy();
  });

  it("sends with the configured sender and does not echo the body", async () => {
    const provider = fakeProvider();
    const tool = email({ ...base, provider }).tools[0]!;
    const result = (await tool.call({
      to: ["a@example.com"],
      subject: "Hi",
      text: "top secret body",
    })) as Record<string, unknown>;

    expect(provider.send).toHaveBeenCalledWith(
      expect.objectContaining({ from: "bot@anvia.dev", to: ["a@example.com"] }),
    );
    expect(result).toMatchObject({ status: "sent", id: "msg_1", recipients: 1 });
    expect(JSON.stringify(result)).not.toContain("top secret");
  });

  it("enforces recipient allowlists, domains, and recipient count", async () => {
    const provider = fakeProvider();
    const tool = email({
      ...base,
      provider,
      allowedRecipients: ["vip@other.com"],
      allowedDomains: ["anvia.dev", "*.corp.com"],
      maxRecipients: 2,
    }).tools[0]!;
    const send = (to: string[], bcc?: string[]) => tool.call({ to, bcc, subject: "s", text: "t" });

    await expect(send(["x@anvia.dev", "VIP@other.com"])).resolves.toBeDefined();
    await expect(send(["x@a.corp.com"])).resolves.toBeDefined();
    await expect(send(["x@evil.com"])).rejects.toThrow(/not permitted/);
    await expect(send(["x@corp.com"])).rejects.toThrow(/not permitted/);
    await expect(send(["x@anvia.dev"], ["y@evil.com"])).rejects.toThrow(/not permitted/);
    await expect(send(["a@anvia.dev", "b@anvia.dev", "c@anvia.dev"])).rejects.toThrow(/Too many/);
    expect(provider.send).toHaveBeenCalledTimes(2);
  });

  it("rejects header injection, bad addresses, missing body, and oversize body", async () => {
    const tool = email({ ...base, provider: fakeProvider(), maxBodyBytes: 10 }).tools[0]!;

    await expect(
      tool.call({ to: ["a@b.com"], subject: "x\r\nBcc: z@z.com", text: "t" }),
    ).rejects.toThrow(/single line/);
    await expect(tool.call({ to: ["not-an-email"], subject: "s", text: "t" })).rejects.toThrow(
      /Invalid email/,
    );
    await expect(tool.call({ to: ["a@b.com"], subject: "s" })).rejects.toThrow(/body/);
    await expect(tool.call({ to: ["a@b.com"], subject: "s", text: "12345678901" })).rejects.toThrow(
      /exceeds/,
    );
  });
});

describe("resend provider", () => {
  it("posts to the Resend API and scrubs the key from errors", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => Response.json({ id: "re_1" }));
    const provider = resend({ apiKey: "re_secret", fetch: fetchMock });
    const result = await provider.send({
      from: "bot@anvia.dev",
      to: ["a@b.com"],
      replyTo: "r@b.com",
      subject: "s",
      html: "<p>x</p>",
    });
    const [url, init] = fetchMock.mock.calls[0]!;

    expect(result).toEqual({ id: "re_1" });
    expect(url).toBe("https://api.resend.com/emails");
    expect((init!.headers as Record<string, string>).authorization).toBe("Bearer re_secret");
    expect(JSON.parse(init!.body as string)).toMatchObject({
      to: ["a@b.com"],
      reply_to: "r@b.com",
      html: "<p>x</p>",
    });

    const failing = resend({
      apiKey: "re_secret",
      fetch: async () => new Response("bad key re_secret", { status: 401 }),
    });
    const error = await failing
      .send({ from: "a@b.com", to: ["c@d.com"], subject: "s", text: "t" })
      .catch((e: Error) => e);

    expect((error as Error).message).toContain("401");
    expect((error as Error).message).not.toContain("re_secret");
  });
});
