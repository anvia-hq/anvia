import { Pipeline } from "@anvia/core/pipeline";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { Studio } from "../src";
import {
  defaultPipelineInput,
  inputPreviewText,
  samplePipelineInput,
  unwrapValue,
  wrapSchema,
  wrapValue,
} from "../src/ui/app/modules/pipelines/pipeline-input";

describe("pipeline input schema", () => {
  it("exposes the JSON Schema of the pipeline input on the detail route", async () => {
    const pipeline = new Pipeline({
      id: "ticket",
      inputSchema: z.object({ subject: z.string(), priority: z.enum(["low", "high"]) }),
    }).step({ id: "read", run: ({ input }) => input.subject });
    const studio = new Studio([pipeline]);

    const response = await studio.fetch(new Request("http://studio.test/pipelines/ticket"));
    const detail = (await response.json()) as { inputSchema?: Record<string, unknown> };

    expect(detail.inputSchema).toMatchObject({
      type: "object",
      properties: { subject: { type: "string" }, priority: { enum: ["low", "high"] } },
      required: ["subject", "priority"],
    });
    expect(detail.inputSchema).not.toHaveProperty("$schema");
  });

  it("describes a primitive input as a JSON Schema", async () => {
    const studio = new Studio([new Pipeline({ id: "text", inputSchema: z.string() })]);
    const response = await studio.fetch(new Request("http://studio.test/pipelines/text"));

    await expect(response.json()).resolves.toMatchObject({ inputSchema: { type: "string" } });
  });
});

describe("defaultPipelineInput", () => {
  it("keeps the friendly sample for string and unknown schemas", () => {
    expect(defaultPipelineInput(undefined)).toBe('"Hello from Studio"');
    expect(defaultPipelineInput({ type: "string" })).toBe('"Hello from Studio"');
  });

  it("builds a skeleton of required object fields", () => {
    const input = defaultPipelineInput({
      type: "object",
      properties: {
        subject: { type: "string" },
        priority: { enum: ["low", "high"] },
        attempts: { type: "integer" },
        urgent: { type: "boolean" },
        note: { type: "string" },
      },
      required: ["subject", "priority", "attempts", "urgent"],
    });

    expect(JSON.parse(input)).toEqual({ subject: "", priority: "low", attempts: 0, urgent: false });
  });

  it("uses a typed zero value for other primitives", () => {
    expect(defaultPipelineInput({ type: "number" })).toBe("0");
    expect(defaultPipelineInput({ type: "array" })).toBe("[]");
  });

  it("prefers metadata.sampleInput when declared", () => {
    expect(defaultPipelineInput({ type: "string" }, { sampleInput: "ORDER 11001" })).toBe(
      '"ORDER 11001"',
    );
    expect(samplePipelineInput({ sampleInput: { id: 1 } })).toBe('{\n  "id": 1\n}');
    expect(inputPreviewText("ORDER 11001")).toBe("ORDER 11001");
    expect(inputPreviewText({ id: 1 })).toBe('{"id":1}');
  });
});

describe("primitive input wrapping", () => {
  it("round-trips a primitive through the one-field form", () => {
    expect(wrapSchema({ type: "number" })).toMatchObject({
      type: "object",
      properties: { input: { type: "number", title: "Input" } },
    });
    expect(JSON.parse(wrapValue("12"))).toEqual({ input: 12 });
    expect(unwrapValue('{"input":12}')).toBe("12");
    expect(unwrapValue("{}")).toBe("null");
  });
});
