import {
  compareEvalTargets,
  printEvalComparison,
  recallAtK,
  reciprocalRank,
} from "@anvia/core/evals";
import { QdrantVectorClient } from "@anvia/qdrant";
import { loadTransformersEmbeddingModel } from "@anvia/transformers";

const articles = [
  { id: "pay-4012", text: "Error PAY-4012: the card issuer declined the payment." },
  { id: "pay-4021", text: "Error PAY-4021: the payment timed out at the gateway. Retry once." },
  { id: "pay-4102", text: "Error PAY-4102: the payment currency is not enabled for this account." },
  { id: "pay-4120", text: "Error PAY-4120: the payment was flagged as fraud and needs review." },
  { id: "api-429", text: "API error 429: too many requests. Wait before you retry." },
  { id: "api-401", text: "API error 401: the API key is missing, expired, or revoked." },
  {
    id: "login-reset",
    text: "Request a password reset link from the sign-in page to get back in.",
  },
  { id: "two-factor", text: "Two-factor authentication asks for a code from your phone." },
  { id: "refund-window", text: "Customers can request a refund within 30 days of purchase." },
  {
    id: "cancel-plan",
    text: "Cancel a subscription from Billing. Access lasts until the period ends.",
  },
  { id: "invoice", text: "Download invoices and receipts as PDF files from the Billing page." },
  { id: "change-card", text: "Update the credit card used for your subscription in Billing." },
  { id: "export-csv", text: "Export reports to CSV from the Reports page." },
  { id: "invite-team", text: "Invite teammates by email and choose their role." },
  { id: "delete-account", text: "Deleting an account permanently removes all of its data." },
  { id: "sso-saml", text: "Enterprise workspaces can set up SAML single sign-on with Okta." },
];

const cases = [
  { id: "code-timeout", input: "Customer got PAY-4021, what next?", expected: ["pay-4021"] },
  { id: "code-declined", input: "What does PAY-4012 mean?", expected: ["pay-4012"] },
  { id: "code-currency", input: "Checkout fails with PAY-4102", expected: ["pay-4102"] },
  { id: "code-fraud", input: "How do I handle PAY-4120?", expected: ["pay-4120"] },
  { id: "code-429", input: "Our integration returns 429", expected: ["api-429"] },
  { id: "code-401", input: "Why am I getting a 401?", expected: ["api-401"] },
  {
    id: "means-login",
    input: "I forgot my credentials and am locked out",
    expected: ["login-reset"],
  },
  { id: "means-refund", input: "Can I get my money back?", expected: ["refund-window"] },
  { id: "means-cancel", input: "I want to stop paying every month", expected: ["cancel-plan"] },
  { id: "means-card", input: "My bank sent me a new Visa", expected: ["change-card"] },
  { id: "means-team", input: "Add a coworker to my workspace", expected: ["invite-team"] },
  { id: "means-erase", input: "Erase everything you know about me", expected: ["delete-account"] },
  { id: "words-saml", input: "Okta SAML setup", expected: ["sso-saml"] },
  { id: "words-csv", input: "How do I get a CSV of my reports?", expected: ["export-csv"] },
  { id: "words-invoice", input: "Where are my invoices?", expected: ["invoice"] },
  { id: "words-2fa", input: "Two-factor code from my phone", expected: ["two-factor"] },
];

const embeddingModel = await loadTransformersEmbeddingModel();
const qdrant = new QdrantVectorClient();

try {
  const dense = qdrant.searchIndex({ name: "evals_dense", embeddingModel, keywords: false });
  const hybrid = qdrant.searchIndex({ name: "evals_hybrid", embeddingModel });
  await dense.ingest(articles);
  await hybrid.ingest(articles);

  const { comparisons } = await compareEvalTargets({
    name: "search-quality",
    cases,
    targets: {
      dense: (query) => dense.retrieve(query, { topK: 5 }),
      hybrid: (query) => hybrid.retrieve(query, { topK: 5 }),
    },
    metrics: [recallAtK({ k: 1 }), recallAtK({ k: 3 }), reciprocalRank()],
  });

  for (const comparison of Object.values(comparisons)) printEvalComparison(comparison);
} finally {
  await qdrant.close();
}
