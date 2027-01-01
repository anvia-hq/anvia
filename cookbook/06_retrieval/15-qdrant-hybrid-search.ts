import { QdrantVectorClient } from "@anvia/qdrant";
import { loadTransformersEmbeddingModel } from "@anvia/transformers";

const runbooks = [
  {
    id: "pay-4012",
    text: "Error PAY-4012: the card issuer declined the payment. Ask the customer to contact their bank.",
  },
  {
    id: "pay-4021",
    text: "Error PAY-4021: the payment timed out at the gateway. Retry once with the same idempotency key.",
  },
  {
    id: "pay-4102",
    text: "Error PAY-4102: the payment currency is not enabled. Turn it on in the merchant settings.",
  },
  {
    id: "pay-4120",
    text: "Error PAY-4120: the payment was flagged as fraud. Send it to the risk team for manual review.",
  },
  {
    id: "login-reset",
    text: "Customers who cannot sign in should request a password reset link, which expires after one hour.",
  },
];

const embeddingModel = await loadTransformersEmbeddingModel();
const qdrant = new QdrantVectorClient();

try {
  const hybrid = qdrant.searchIndex({ name: "cookbook_hybrid", embeddingModel });
  const dense = qdrant.searchIndex({ name: "cookbook_dense", embeddingModel, keywords: false });

  await hybrid.ingest(runbooks);
  await dense.ingest(runbooks);

  const queries = [
    {
      query: "Customer got PAY-4021, what next?",
      lesson: "Exact code: dense search confuses similar codes, BM25 corrects the ranking.",
    },
    {
      query: "I forgot my credentials and am locked out",
      lesson: "Paraphrase: few shared words, so the dense vector does the work.",
    },
  ];

  for (const { query, lesson } of queries) {
    const denseResults = await dense.retrieve(query, { topK: 3 });
    const hybridResults = await hybrid.retrieve(query, { topK: 3 });

    console.log(`\nQuery: ${query}`);
    console.log(`  ${lesson}`);
    console.log("  dense: ", denseResults.map((result) => result.id).join(", "));
    console.log("  hybrid:", hybridResults.map((result) => result.id).join(", "));
  }
} finally {
  await qdrant.close();
}
