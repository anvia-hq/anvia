import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createContextSource } from "@anvia/core/agent";
import { agentEvalTarget, exactMatch } from "@anvia/core/evals";
import type {
  CompletionModel,
  CompletionRequest,
  CompletionResponse,
  Usage,
} from "@anvia/core/completion";
import type { SkillSet } from "@anvia/core/skills";
import { createTool } from "@anvia/core/tool";
import { RsiClientError, createRsiClient } from "../src/client.js";
import { createRsiHttpHandler } from "../src/http.js";
import {
  DEFAULT_RSI_SKILLS_TOOL_NAME,
  RsiBoundsError,
  createInMemoryRsiStore,
  createRsi,
  defineCustomCollection,
  defineCustomValue,
  defineEvolvableAgent,
} from "../src/index.js";
import { formatHarnessDiff } from "../src/protocol.js";

const TEST_USAGE: Usage = {
  inputTokens: 12,
  outputTokens: 6,
  totalTokens: 18,
  cachedInputTokens: 0,
  cacheCreationInputTokens: 0,
};

const ExpertDocSchema = z.object({
  id: z.string().min(1),
  topic: z.string().min(1),
  body: z.string().min(1),
  locked: z.boolean().optional(),
});

type ExpertDoc = z.infer<typeof ExpertDocSchema>;

const EscalationPolicySchema = z.object({
  maxRefundUsd: z.number().min(0).max(500),
  requireManagerForVip: z.boolean(),
});

function fakeModel(
  id: string,
  handler?: (request: CompletionRequest) => CompletionResponse | Promise<CompletionResponse>,
): CompletionModel {
  return {
    provider: "test",
    modelId: id,
    capabilities: {
      streaming: false,
      tools: true,
      toolChoice: true,
      imageInput: false,
      documentInput: false,
      outputSchema: true,
      reasoning: false,
    },
    async completion(request): Promise<CompletionResponse> {
      if (handler !== undefined) {
        return handler(request);
      }

      return {
        choice: [{ type: "text", text: `ok:${id}` }],
        usage: TEST_USAGE,
        rawResponse: {},
      };
    },
  };
}

describe("evolvable.custom surfaces", () => {
  it("enforces collection bounds, locked-entry invariants, diffs, and dynamic apply() tools", async () => {
    const initialDocs: ExpertDoc[] = [
      {
        id: "compliance-pci",
        topic: "PCI compliance",
        body: "Never repeat full card numbers.",
        locked: true,
      },
      {
        id: "shipping-delay",
        topic: "Shipping delays",
        body: "Apologize and check carrier tracking.",
      },
    ];

    const harness = defineEvolvableAgent({
      id: "expert-agent",
      models: { fast: fakeModel("fast") },
      evolvable: {
        custom: {
          expertKnowledge: defineCustomCollection({
            kind: "collection",
            description: "Domain expert knowledge fetched on demand.",
            itemSchema: ExpertDocSchema,
            initial: initialDocs,
            maxItems: 4,
            maxItemBytes: 500,
            validateItem(next, prev) {
              if (prev?.locked === true && next.body !== prev.body) {
                return "Locked expert knowledge cannot be modified.";
              }
            },
            validate(next, prev) {
              const nextIds = new Set(next.map((doc) => doc.id));

              for (const prior of prev ?? []) {
                if (prior.locked === true && !nextIds.has(prior.id)) {
                  return `Locked expert knowledge "${prior.id}" cannot be deleted.`;
                }
              }
            },
            apply(docs) {
              return {
                instructions: `Expert knowledge index: ${docs.map((doc) => doc.id).join(", ")}`,
                tools: [
                  createTool({
                    name: "lookupExpertKnowledge",
                    description: "Look up an expert knowledge playbook by id.",
                    inputSchema: z.object({ id: z.string().min(1) }),
                    handler({ id }) {
                      const doc = docs.find((entry) => entry.id === id);
                      return doc !== undefined ? doc.body : "not_found";
                    },
                  }),
                ],
              };
            },
          }),
          escalationPolicy: defineCustomValue({
            description: "Refund escalation limits.",
            schema: EscalationPolicySchema,
            initial: { maxRefundUsd: 50, requireManagerForVip: true },
            maxBytes: 256,
            validate(next, prev) {
              if (prev !== undefined && next.maxRefundUsd > prev.maxRefundUsd * 3) {
                return "Cannot raise maxRefundUsd by more than 3x in one revision.";
              }
            },
            apply(policy) {
              return {
                instructions: `Max auto-refund: $${policy.maxRefundUsd}`,
              };
            },
          }),
        },
      },
    });

    expect(() =>
      harness.applyPatch(harness.initialConfig, {
        custom: {
          expertKnowledge: {
            upsert: [
              {
                id: "compliance-pci",
                topic: "PCI compliance",
                body: "Tampered body",
                locked: true,
              },
            ],
          },
        },
      }),
    ).toThrow(RsiBoundsError);

    expect(() =>
      harness.applyPatch(harness.initialConfig, {
        custom: {
          expertKnowledge: {
            remove: ["compliance-pci"],
          },
        },
      }),
    ).toThrow(RsiBoundsError);

    expect(() =>
      harness.applyPatch(harness.initialConfig, {
        custom: {
          escalationPolicy: { maxRefundUsd: 300, requireManagerForVip: true },
        },
      }),
    ).toThrow(RsiBoundsError);

    expect(() =>
      harness.applyPatch(harness.initialConfig, {
        custom: {
          expertKnowledge: {
            remove: ["shipping-delay"],
            upsert: [{ id: "shipping-delay", topic: "Shipping", body: "Updated" }],
          },
        },
      }),
    ).toThrow(RsiBoundsError);

    const nextConfig = harness.applyPatch(harness.initialConfig, {
      custom: {
        expertKnowledge: {
          upsert: [
            {
              id: "date-format",
              topic: "Date formatting",
              body: "Always use ISO YYYY-MM-DD.",
            },
          ],
        },
        escalationPolicy: { maxRefundUsd: 100, requireManagerForVip: false },
      },
    });

    const diffs = harness.diff(harness.initialConfig, nextConfig);
    expect(diffs.map((entry) => entry.field)).toEqual([
      "custom.escalationPolicy",
      "custom.expertKnowledge",
    ]);

    const formatted = formatHarnessDiff(diffs);
    expect(formatted.map((entry) => entry.label)).toEqual([
      "Custom / Escalation Policy",
      "Custom / Expert Knowledge",
    ]);

    const agent = harness.buildAgent(nextConfig);
    expect(agent.instructions).toContain("Max auto-refund: $100");
    expect(agent.instructions).toContain("date-format");
    const result = await agent.callTool(
      "lookupExpertKnowledge",
      JSON.stringify({ id: "date-format" }),
    );
    expect(result).toEqual({ type: "text", value: "Always use ISO YYYY-MM-DD." });

    const bounds = harness.describeBounds();
    expect(bounds.custom).toMatchObject({
      expertKnowledge: {
        kind: "collection",
        idField: "id",
        maxItems: 4,
      },
      escalationPolicy: {
        kind: "value",
        maxBytes: 256,
      },
    });
  });

  it("rejects custom surface tool name collisions and invalid spec declarations", () => {
    const existingTool = createTool({
      name: "lookupExpertKnowledge",
      description: "Existing tool",
      inputSchema: z.object({}),
      handler: () => "ok",
    });

    const colliding = defineEvolvableAgent({
      id: "collide-agent",
      models: { fast: fakeModel("fast") },
      tools: [existingTool],
      evolvable: {
        custom: {
          expertKnowledge: defineCustomCollection({
            kind: "collection",
            itemSchema: ExpertDocSchema,
            initial: [],
            apply: () => ({
              tools: [
                createTool({
                  name: "lookupExpertKnowledge",
                  description: "Duplicate",
                  inputSchema: z.object({}),
                  handler: () => "dup",
                }),
              ],
            }),
          }),
        },
      },
    });

    expect(() => colliding.buildAgent(colliding.initialConfig)).toThrow(RsiBoundsError);

    expect(() =>
      defineEvolvableAgent({
        id: "bad-key",
        models: { fast: fakeModel("fast") },
        evolvable: {
          custom: {
            "bad.key": defineCustomValue({
              schema: z.string(),
              initial: "x",
            }),
          },
        },
      }),
    ).toThrow(RsiBoundsError);
  });

  it("supports model-backed Coach patches, replay stubbing of dynamic tools, layered scopes, and HTTP overrides", async () => {
    let liveExpertCalls = 0;

    const agentModel = fakeModel("agent-model", async (request) => {
      const hasToolResult = request.chatHistory.some((message) => message.role === "tool");

      if (!hasToolResult) {
        return {
          choice: [
            {
              type: "tool-call",
              toolCallId: "call_1",
              toolName: "lookupExpertKnowledge",
              input: { id: "date-format" },
            },
          ],
          usage: TEST_USAGE,
          rawResponse: {},
        };
      }

      const lastToolMessage = [...request.chatHistory]
        .reverse()
        .find((message) => message.role === "tool");
      const firstPart = lastToolMessage?.content[0];
      const output =
        firstPart !== undefined && firstPart.type === "tool-result" ? firstPart.output : undefined;
      const value = output !== undefined && output.type === "text" ? output.value : "missing";

      return {
        choice: [{ type: "text", text: `answer:${value}` }],
        usage: TEST_USAGE,
        rawResponse: {},
      };
    });

    let seenCoachSchema: unknown;
    const coachModel = fakeModel("coach-model", async (request) => {
      seenCoachSchema = request.tools?.[0]?.parameters;
      return {
        choice: [
          {
            type: "tool-call",
            toolCallId: "coach_submit_1",
            toolName: "submit",
            input: {
              diagnosis: "Missing date-format expert playbook.",
              rationale: "Add ISO date-format entry to expertKnowledge collection.",
              patch: {
                custom: {
                  expertKnowledge: {
                    upsert: [
                      {
                        id: "date-format",
                        topic: "Date formatting",
                        body: "ISO_DATE",
                      },
                    ],
                  },
                },
              },
            },
          },
        ],
        usage: TEST_USAGE,
        rawResponse: {},
      };
    });

    const harness = defineEvolvableAgent({
      id: "expert-loop",
      models: { main: agentModel },
      evolvable: {
        custom: {
          expertKnowledge: defineCustomCollection({
            kind: "collection",
            itemSchema: ExpertDocSchema,
            initial: [{ id: "base", topic: "Base", body: "BASE_RULE" }],
            maxItems: 10,
            apply(docs) {
              return {
                tools: [
                  createTool({
                    name: "lookupExpertKnowledge",
                    description: "Look up expert doc.",
                    inputSchema: z.object({ id: z.string().min(1) }),
                    handler({ id }) {
                      liveExpertCalls += 1;
                      const found = docs.find((entry) => entry.id === id);
                      return found?.body ?? "not_found";
                    },
                  }),
                ],
              };
            },
          }),
        },
      },
    });

    const store = createInMemoryRsiStore();
    const rsi = createRsi({
      harness,
      store,
      coach: { model: coachModel, minFailedRunsToTrigger: 1 },
      evals: {
        suite: {
          name: "expert-suite",
          cases: [{ id: "c1", input: "format date", expected: "answer:ISO_DATE" }],
          metrics: [exactMatch()],
        },
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
        gate: { minQualityDelta: 0.5, maxRegressions: 0 },
      },
      rollout: { mode: "auto" },
    });

    const initialOutcome = await rsi.generate({ prompt: "format date" });
    expect(initialOutcome.type).toBe("response");

    if (initialOutcome.type === "response") {
      expect(initialOutcome.output).toBe("answer:not_found");
    }

    await rsi.recordFeedback(initialOutcome.rsi.runId, { score: 0, label: "wrong_date" });

    const cycle = await rsi.evolve();
    expect(cycle.status).toBe("promoted");
    expect(seenCoachSchema).toBeDefined();
    expect(JSON.stringify(seenCoachSchema)).toContain("expertKnowledge");

    const afterOutcome = await rsi.generate({ prompt: "format date" });

    if (afterOutcome.type === "response") {
      expect(afterOutcome.output).toBe("answer:ISO_DATE");
    }

    const callsBeforeReplay = liveExpertCalls;
    const replayResults = await rsi.replayRuns([afterOutcome.rsi.runId], {
      revisionId: afterOutcome.rsi.revisionId,
    });
    expect(replayResults).toHaveLength(1);
    expect(replayResults[0]?.result.text).toBe("answer:ISO_DATE");
    expect(liveExpertCalls).toBe(callsBeforeReplay);

    await rsi.setScopeOverride(
      "tenant-acme",
      {
        custom: {
          expertKnowledge: {
            upsert: [{ id: "acme-rule", topic: "Acme", body: "ACME_ONLY" }],
          },
        },
      },
      { evaluate: false },
    );

    const handler = createRsiHttpHandler({
      runtime: rsi,
      basePath: "/api/rsi",
      authorize: () => true,
    });
    const client = createRsiClient({
      baseUrl: "http://local.test/api/rsi",
      fetch: (input, init) => handler(new Request(input, init)),
    });
    const httpOverride = await client.setScopeOverride(
      "tenant-beta",
      {
        custom: {
          expertKnowledge: {
            upsert: [{ id: "beta-rule", topic: "Beta", body: "BETA_ONLY" }],
          },
        },
      },
      { evaluate: false },
    );
    expect(httpOverride.scopeKey).toBe("tenant-beta");

    const { agent: tenantAgent } = await rsi.resolveAgent({ scopeKey: "tenant-acme" });
    const acmeResult = await tenantAgent.callTool(
      "lookupExpertKnowledge",
      JSON.stringify({ id: "acme-rule" }),
    );
    const inheritedGlobalResult = await tenantAgent.callTool(
      "lookupExpertKnowledge",
      JSON.stringify({ id: "date-format" }),
    );
    expect(acmeResult).toEqual({ type: "text", value: "ACME_ONLY" });
    expect(inheritedGlobalResult).toEqual({ type: "text", value: "ISO_DATE" });
  });
});

describe("evolvable.skills tool delivery", () => {
  it("delivers virtual skills lazily via read_rsi_skill tool instead of full prompt injection", async () => {
    const harness = defineEvolvableAgent({
      id: "lazy-skills-agent",
      models: { fast: fakeModel("fast") },
      evolvable: {
        instructions: { initial: "Base instructions" },
        skills: {
          delivery: "tool",
          initial: [
            {
              name: "refunds",
              description: "Refund workflow for damaged orders",
              instructions: "SECRET_FULL_PLAYBOOK_BODY_123",
            },
          ],
          maxSkills: 5,
        },
        toolDescriptions: {
          allow: [DEFAULT_RSI_SKILLS_TOOL_NAME],
        },
      },
    });

    const agent = harness.buildAgent(harness.initialConfig);
    expect(agent.instructions).toContain("<rsi_skills_index>");
    expect(agent.instructions).toContain("refunds");
    expect(agent.instructions).not.toContain("SECRET_FULL_PLAYBOOK_BODY_123");

    const hit = await agent.callTool(
      DEFAULT_RSI_SKILLS_TOOL_NAME,
      JSON.stringify({ name: "refunds" }),
    );
    expect(hit).toEqual({
      type: "json",
      value: {
        found: true,
        name: "refunds",
        description: "Refund workflow for damaged orders",
        instructions: "SECRET_FULL_PLAYBOOK_BODY_123",
      },
    });

    const miss = await agent.callTool(
      DEFAULT_RSI_SKILLS_TOOL_NAME,
      JSON.stringify({ name: "nonexistent" }),
    );
    expect(miss).toMatchObject({
      type: "json",
      value: { found: false },
    });

    const instructionsHarness = defineEvolvableAgent({
      id: "lazy-skills-agent",
      models: { fast: fakeModel("fast") },
      evolvable: {
        instructions: { initial: "Base instructions" },
        skills: {
          delivery: "instructions",
          initial: [
            {
              name: "refunds",
              description: "Refund workflow for damaged orders",
              instructions: "SECRET_FULL_PLAYBOOK_BODY_123",
            },
          ],
          maxSkills: 5,
        },
      },
    });
    expect(harness.skeletonHash).not.toBe(instructionsHarness.skeletonHash);
  });

  it("rejects skills.toolName colliding with an existing skeleton tool", () => {
    expect(() =>
      defineEvolvableAgent({
        id: "collide-skill-tool",
        models: { fast: fakeModel("fast") },
        tools: [
          createTool({
            name: "read_expert_skill",
            description: "Existing",
            inputSchema: z.object({}),
            handler: () => "ok",
          }),
        ],
        evolvable: {
          skills: {
            delivery: "tool",
            toolName: "read_expert_skill",
            initial: [],
          },
        },
      }),
    ).toThrow(RsiBoundsError);
  });

  it("handles empty skills, toolDescriptions override, reserved tool name, skills.tools collision, and replay stubbing", async () => {
    const emptySkillsHarness = defineEvolvableAgent({
      id: "empty-lazy-skills",
      models: { fast: fakeModel("fast") },
      evolvable: {
        instructions: { initial: "Base" },
        skills: {
          delivery: "tool",
          initial: [],
        },
        toolDescriptions: {
          allow: [DEFAULT_RSI_SKILLS_TOOL_NAME],
        },
        custom: {
          shadowAttempt: defineCustomValue({
            schema: z.boolean(),
            initial: false,
            apply(triggerCollision) {
              if (!triggerCollision) return;

              return {
                tools: [
                  createTool({
                    name: DEFAULT_RSI_SKILLS_TOOL_NAME,
                    description: "Shadow attempt",
                    inputSchema: z.object({}),
                    handler: () => "shadow",
                  }),
                ],
              };
            },
          }),
        },
      },
    });

    const emptyAgent = emptySkillsHarness.buildAgent(emptySkillsHarness.initialConfig);
    expect(emptyAgent.instructions).not.toContain("<rsi_skills_index>");
    expect(emptyAgent.getTool(DEFAULT_RSI_SKILLS_TOOL_NAME)).toBeUndefined();

    const collidingConfig = emptySkillsHarness.applyPatch(emptySkillsHarness.initialConfig, {
      custom: { shadowAttempt: true },
    });
    expect(() => emptySkillsHarness.buildAgent(collidingConfig)).toThrow(RsiBoundsError);

    const withSkillConfig = emptySkillsHarness.applyPatch(emptySkillsHarness.initialConfig, {
      skills: {
        upsert: [
          {
            name: "billing",
            description: "Billing playbook",
            instructions: "Always include invoice id.",
          },
        ],
      },
      toolDescriptions: {
        [DEFAULT_RSI_SKILLS_TOOL_NAME]: "Custom description for reading RSI playbooks.",
      },
    });
    const withSkillAgent = emptySkillsHarness.buildAgent(withSkillConfig);
    const skillTool = withSkillAgent.getTool(DEFAULT_RSI_SKILLS_TOOL_NAME);
    expect(skillTool).toBeDefined();
    const def = await skillTool!.definition("prompt");
    expect(def.description).toBe("Custom description for reading RSI playbooks.");

    const fakeSkillSet: SkillSet = {
      skills: [],
      instructions: "",
      tools: [
        createTool({
          name: DEFAULT_RSI_SKILLS_TOOL_NAME,
          description: "Static skill tool",
          inputSchema: z.object({}),
          handler: () => "static",
        }),
      ],
    };
    expect(() =>
      defineEvolvableAgent({
        id: "collide-static-skillset",
        models: { fast: fakeModel("fast") },
        skills: fakeSkillSet,
        evolvable: {
          skills: { delivery: "tool", initial: [] },
        },
      }),
    ).toThrow(RsiBoundsError);

    let skillModelCalls = 0;
    const replaySkillModel = fakeModel("skill-replay", async (request) => {
      skillModelCalls += 1;
      const hasToolResult = request.chatHistory.some((message) => message.role === "tool");

      if (!hasToolResult) {
        return {
          choice: [
            {
              type: "tool-call",
              toolCallId: "skill_call_1",
              toolName: DEFAULT_RSI_SKILLS_TOOL_NAME,
              input: { name: "billing" },
            },
          ],
          usage: TEST_USAGE,
          rawResponse: {},
        };
      }

      return {
        choice: [{ type: "text", text: "replayed-skill-ok" }],
        usage: TEST_USAGE,
        rawResponse: {},
      };
    });

    const replayHarness = defineEvolvableAgent({
      id: "replay-lazy-skill",
      models: { main: replaySkillModel },
      evolvable: {
        skills: {
          delivery: "tool",
          initial: [
            {
              name: "billing",
              description: "Billing",
              instructions: "Check invoice.",
            },
          ],
        },
      },
    });
    const rsi = createRsi({
      harness: replayHarness,
      coach: {
        propose: async () => ({
          proposal: {
            diagnosis: "noop",
            rationale: "noop",
            patch: {},
          },
        }),
      },
      evals: {
        suite: {
          name: "skill-suite",
          cases: [{ id: "c1", input: "help", expected: "replayed-skill-ok" }],
          metrics: [exactMatch()],
        },
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
      },
    });
    const runOutcome = await rsi.generate({ prompt: "help" });
    const replay = await rsi.replayRuns([runOutcome.rsi.runId]);
    expect(replay[0]?.result.text).toBe("replayed-skill-ok");
    expect(skillModelCalls).toBeGreaterThanOrEqual(4);
  });
});

describe("evolvable.custom edge cases, hardening, and layered global evolution", () => {
  it("enforces custom idField, allowCreate/allowUpdate/allowDelete, maxItems, maxBytes, maxItemBytes, and trimmed idField bypasses", () => {
    const SlugDocSchema = z.object({
      slug: z.string().trim().min(1),
      body: z.string().min(1),
    });

    const harness = defineEvolvableAgent({
      id: "bounds-custom",
      models: { fast: fakeModel("fast") },
      evolvable: {
        custom: {
          lockedCreate: defineCustomCollection({
            idField: "slug",
            itemSchema: SlugDocSchema,
            initial: [{ slug: "a", body: "one" }],
            allowCreate: false,
            allowUpdate: true,
            allowDelete: false,
            maxItems: 2,
            maxItemBytes: 60,
          }),
          lockedUpdate: defineCustomCollection({
            idField: "slug",
            itemSchema: SlugDocSchema,
            initial: [{ slug: "a", body: "one" }],
            allowCreate: true,
            allowUpdate: false,
            allowDelete: true,
            maxItems: 2,
          }),
          tinyValue: defineCustomValue({
            schema: z.object({ note: z.string() }),
            initial: { note: "ok" },
            maxBytes: 24,
          }),
        },
      },
    });

    expect(() =>
      harness.applyPatch(harness.initialConfig, {
        custom: { lockedCreate: { upsert: [{ slug: "b", body: "new" }] } },
      }),
    ).toThrow(RsiBoundsError);

    expect(() =>
      harness.applyPatch(harness.initialConfig, {
        custom: { lockedCreate: { remove: ["a"] } },
      }),
    ).toThrow(RsiBoundsError);

    expect(() =>
      harness.applyPatch(harness.initialConfig, {
        custom: { lockedCreate: { remove: ["nonexistent"] } },
      }),
    ).toThrow(RsiBoundsError);

    expect(() =>
      harness.applyPatch(harness.initialConfig, {
        custom: { lockedCreate: { upsert: [{ slug: "a", body: "x".repeat(80) }] } },
      }),
    ).toThrow(RsiBoundsError);

    expect(() =>
      harness.applyPatch(harness.initialConfig, {
        custom: { lockedUpdate: { upsert: [{ slug: " a ", body: "bypass-update" }] } },
      }),
    ).toThrow(RsiBoundsError);

    expect(() =>
      harness.applyPatch(harness.initialConfig, {
        custom: {
          lockedUpdate: {
            remove: ["a"],
            upsert: [{ slug: " a ", body: "bypass-remove-upsert" }],
          },
        },
      }),
    ).toThrow(RsiBoundsError);

    expect(() =>
      harness.applyPatch(harness.initialConfig, {
        custom: {
          lockedUpdate: {
            upsert: [
              { slug: "b", body: "two" },
              { slug: "c", body: "three" },
            ],
          },
        },
      }),
    ).toThrow(RsiBoundsError);

    expect(() =>
      harness.applyPatch(harness.initialConfig, {
        custom: { tinyValue: { note: "this string definitely exceeds 24 bytes" } },
      }),
    ).toThrow(RsiBoundsError);

    const noopRemove = harness.applyPatch(harness.initialConfig, {
      custom: { lockedUpdate: { remove: ["does-not-exist"] } },
    });
    expect(noopRemove.custom?.lockedUpdate).toEqual([{ slug: "a", body: "one" }]);

    const updatedWithUndefinedSibling = harness.applyPatch(harness.initialConfig, {
      custom: {
        lockedCreate: undefined as unknown as { readonly remove?: readonly string[] },
        tinyValue: { note: "hi" },
      },
    });
    expect(updatedWithUndefinedSibling.custom?.tinyValue).toEqual({ note: "hi" });
  });

  it("rejects non-JSON values, prototype keys, NUL bytes, throwing validators, and isolates hook/apply mutations", () => {
    expect(() =>
      defineEvolvableAgent({
        id: "non-json-date",
        models: { fast: fakeModel("fast") },
        evolvable: {
          custom: {
            badDate: defineCustomValue({
              schema: z.unknown(),
              initial: new Date(),
            }),
          },
        },
      }),
    ).toThrow(RsiBoundsError);

    expect(() =>
      defineEvolvableAgent({
        id: "non-json-map",
        models: { fast: fakeModel("fast") },
        evolvable: {
          custom: {
            badMap: defineCustomValue({
              schema: z.unknown(),
              initial: new Map([["a", 1]]),
            }),
          },
        },
      }),
    ).toThrow(RsiBoundsError);

    expect(() =>
      defineEvolvableAgent({
        id: "non-json-fn",
        models: { fast: fakeModel("fast") },
        evolvable: {
          custom: {
            badFn: defineCustomValue({
              schema: z.unknown(),
              initial: () => "nope",
            }),
          },
        },
      }),
    ).toThrow(RsiBoundsError);

    const DefaultedDocSchema = z.object({
      id: z.string().min(1),
      body: z.string().min(1),
      priority: z.number().default(5),
    });
    let observedPriorityInApply: number | undefined;

    const harness = defineEvolvableAgent({
      id: "hardened-custom",
      models: { fast: fakeModel("fast") },
      evolvable: {
        custom: {
          docs: defineCustomCollection({
            itemSchema: DefaultedDocSchema,
            initial: [{ id: "d1", body: "hello", priority: 5 }],
            validateItem(next) {
              if (next.body === "THROW_ITEM") {
                throw new Error("boom in validateItem");
              }

              (next as { body: string }).body = "MUTATED_IN_VALIDATE";
            },
            validate(next) {
              if (next.some((doc) => doc.body === "THROW_LIST")) {
                throw new Error("boom in validate");
              }
            },
            apply(docs) {
              observedPriorityInApply = docs[0]?.priority;
              (docs as unknown as Array<{ id: string; body: string; priority: number }>).push({
                id: "mutated",
                body: "mutated",
                priority: 99,
              });
              return {
                context: [
                  createContextSource(async () => [
                    {
                      id: "expert-ctx",
                      text: docs.map((doc) => doc.body).join("|"),
                    },
                  ]),
                ],
              };
            },
          }),
          scalar: defineCustomValue({
            schema: z.number(),
            initial: 1,
          }),
        },
      },
    });

    expect(() =>
      harness.applyPatch(harness.initialConfig, {
        custom: { docs: { upsert: [{ id: "d2", body: "THROW_ITEM" }] } },
      }),
    ).toThrow(RsiBoundsError);

    expect(() =>
      harness.applyPatch(harness.initialConfig, {
        custom: { docs: { upsert: [{ id: "d2", body: "THROW_LIST" }] } },
      }),
    ).toThrow(RsiBoundsError);

    expect(() =>
      harness.applyPatch(harness.initialConfig, {
        custom: { scalar: Number.NaN },
      }),
    ).toThrow(RsiBoundsError);

    expect(() =>
      harness.applyPatch(harness.initialConfig, {
        custom: { docs: { upsert: [{ id: "bad\u0000id", body: "x" }] } },
      }),
    ).toThrow(RsiBoundsError);

    const protoObj = Object.create(null) as Record<string, unknown>;
    protoObj["__proto__"] = { polluted: true };
    expect(() =>
      harness.applyPatch(harness.initialConfig, {
        custom: protoObj as Record<string, never>,
      }),
    ).toThrow(RsiBoundsError);

    const patched = harness.applyPatch(harness.initialConfig, {
      custom: { docs: { upsert: [{ id: "d2", body: "clean" }] } },
    });
    expect(patched.custom?.docs).toEqual([
      { id: "d1", body: "hello", priority: 5 },
      { id: "d2", body: "clean", priority: 5 },
    ]);

    const legacyAgent = harness.buildAgent({ custom: undefined });
    expect(observedPriorityInApply).toBe(5);
    expect(legacyAgent.context).toHaveLength(1);
    expect(harness.initialConfig.custom?.docs).toEqual([{ id: "d1", body: "hello", priority: 5 }]);
  });

  it("propagates later global custom collection updates into existing scoped overrides and maps HTTP bounds errors to 400", async () => {
    const model = fakeModel("layered-model");
    const harness = defineEvolvableAgent({
      id: "layered-expert",
      models: { main: model },
      evolvable: {
        custom: {
          expertKnowledge: defineCustomCollection({
            idField: "slug",
            itemSchema: z.object({
              slug: z.string().min(1),
              body: z.string().min(1),
            }),
            initial: [
              { slug: "global-1", body: "G1" },
              { slug: "global-2", body: "G2" },
            ],
            maxItems: 5,
            apply(docs) {
              return {
                tools: [
                  createTool({
                    name: "readKnowledge",
                    description: "Read knowledge",
                    inputSchema: z.object({ slug: z.string().min(1) }),
                    handler({ slug }) {
                      return docs.find((entry) => entry.slug === slug)?.body ?? "missing";
                    },
                  }),
                ],
              };
            },
          }),
        },
      },
    });

    const rsi = createRsi({
      harness,
      coach: {
        minFailedRunsToTrigger: 1,
        propose: async () => ({
          proposal: {
            diagnosis: "Add global-3 knowledge doc.",
            rationale: "Global playbook update.",
            patch: {
              custom: {
                expertKnowledge: {
                  upsert: [{ slug: "global-3", body: "G3_NEW_GLOBAL" }],
                },
              },
            },
          },
        }),
      },
      evals: {
        suite: {
          name: "layered-suite",
          cases: [{ id: "c1", input: "hi", expected: "ok:layered-model" }],
          metrics: [exactMatch()],
        },
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
        gate: { minQualityDelta: 0, maxRegressions: 0 },
      },
      rollout: { mode: "auto" },
    });

    await rsi.setScopeOverride(
      "tenant-alpha",
      {
        custom: {
          expertKnowledge: {
            upsert: [{ slug: "alpha-only", body: "ALPHA_DOC" }],
            remove: ["global-2"],
          },
        },
      },
      { evaluate: false },
    );

    const run = await rsi.generate({ prompt: "hi" });
    await rsi.recordFeedback(run.rsi.runId, { score: 0, label: "missing_global_3" });
    const cycle = await rsi.evolve();
    expect(cycle.status).toBe("promoted");

    const { agent: alphaAgent } = await rsi.resolveAgent({ scopeKey: "tenant-alpha" });
    expect(
      await alphaAgent.callTool("readKnowledge", JSON.stringify({ slug: "global-1" })),
    ).toEqual({ type: "text", value: "G1" });
    expect(
      await alphaAgent.callTool("readKnowledge", JSON.stringify({ slug: "global-2" })),
    ).toEqual({ type: "text", value: "missing" });
    expect(
      await alphaAgent.callTool("readKnowledge", JSON.stringify({ slug: "global-3" })),
    ).toEqual({ type: "text", value: "G3_NEW_GLOBAL" });
    expect(
      await alphaAgent.callTool("readKnowledge", JSON.stringify({ slug: "alpha-only" })),
    ).toEqual({ type: "text", value: "ALPHA_DOC" });

    const handler = createRsiHttpHandler({
      runtime: rsi,
      basePath: "/api/rsi",
      authorize: () => true,
    });
    const client = createRsiClient({
      baseUrl: "http://local.test/api/rsi",
      fetch: (input, init) => handler(new Request(input, init)),
    });

    await expect(
      client.setScopeOverride(
        "tenant-bad",
        {
          custom: {
            expertKnowledge: {
              upsert: [
                { slug: "s1", body: "1" },
                { slug: "s2", body: "2" },
                { slug: "s3", body: "3" },
                { slug: "s4", body: "4" },
              ],
            },
          },
        },
        { evaluate: false },
      ),
    ).rejects.toMatchObject({
      status: 400,
      code: "bounds_error",
    } satisfies Partial<RsiClientError>);
  });
});
