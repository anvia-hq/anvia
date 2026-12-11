export { AzureOpenAIClient } from "./client";
export {
  createAzureOpenAI,
  type AzureOpenAIProvider,
  type AzureOpenAIProviderCompletionModelOptions,
  type AzureOpenAIProviderEmbeddingModelOptions,
  type AzureOpenAIProviderOptions,
  type AzureOpenAIProviderVariantModelOptions,
} from "./provider";
export type { AzureOpenAIClientOptions } from "./sdk";
export type {
  OpenAICompletionModel as AzureOpenAICompletionModel,
  OpenAICompletionModelHandle as AzureOpenAICompletionModelHandle,
  OpenAICompletionModelOptions as AzureOpenAICompletionModelOptions,
  OpenAIEmbeddingModelHandle as AzureOpenAIEmbeddingModelHandle,
  OpenAIEmbeddingModelOptions as AzureOpenAIEmbeddingModelOptions,
  OpenAIImageGenerationModelHandle as AzureOpenAIImageGenerationModelHandle,
  OpenAIImageGenerationModelOptions as AzureOpenAIImageGenerationModelOptions,
  OpenAISpeechGenerationModelHandle as AzureOpenAISpeechGenerationModelHandle,
  OpenAISpeechGenerationModelOptions as AzureOpenAISpeechGenerationModelOptions,
  OpenAITranscriptionModelHandle as AzureOpenAITranscriptionModelHandle,
  OpenAITranscriptionModelOptions as AzureOpenAITranscriptionModelOptions,
} from "@anvia/openai";
