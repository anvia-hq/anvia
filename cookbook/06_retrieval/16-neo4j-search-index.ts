import { Agent } from "@anvia/core/agent";
import { defineGraphSchema, formatGraphContext } from "@anvia/graph";
import { Neo4jClient } from "@anvia/neo4j";
import { OpenAIClient } from "@anvia/openai";
import { loadTransformersEmbeddingModel } from "@anvia/transformers";
import { z } from "zod";

const schema = defineGraphSchema({
  nodes: {
    Service: {
      description: "A software service. Use its lowercase name as the id.",
      identity: ["id"],
      properties: z.object({ id: z.string() }),
    },
    Team: {
      description: "A team of people. Use its lowercase name as the id.",
      identity: ["id"],
      properties: z.object({ id: z.string() }),
    },
  },
  relationships: {
    DEPENDS_ON: { description: "A service needs another.", from: "Service", to: "Service" },
    OWNS: { description: "A team runs a service.", from: "Team", to: "Service" },
  },
});

const documents = [
  { id: "checkout", text: "Checkout depends on the ledger service to record every order." },
  { id: "ledger", text: "The ledger service is owned by the Falcon team." },
  { id: "search", text: "The search service is owned by the Heron team." },
  { id: "falcon", text: "Contact the Falcon team in the #falcon-oncall channel." },
];

const openai = new OpenAIClient({
  apiKey: process.env.OPENAI_API_KEY ?? "",
  baseUrl: process.env.OPENAI_BASEURL,
});
const model = openai.completionModel({ modelId: "gpt-5.5", api: "responses" });
const embeddingModel = await loadTransformersEmbeddingModel();
const neo4j = new Neo4jClient({
  uri: process.env.NEO4J_URI ?? "neo4j://127.0.0.1:7687",
  auth: {
    username: process.env.NEO4J_USERNAME ?? "neo4j",
    password: process.env.NEO4J_PASSWORD ?? "anvia-neo4j",
  },
});

try {
  const search = neo4j.searchIndex({
    name: "cookbook_services",
    embeddingModel,
    extractionModel: model,
    schema,
  });
  await search.ingest(documents);

  const question = "Checkout cannot record orders. Which team do I contact, and where?";
  console.log(formatGraphContext(await search.retrieve(question)));

  const agent = new Agent({
    id: "on-call",
    model,
    instructions: "Search before you answer.",
    tools: [search.asTool({ name: "search" })],
    maxTurns: 3,
  });
  const result = await agent.generate({ prompt: question });
  console.log(result.text);
} finally {
  await embeddingModel.close();
  await neo4j.close();
}
