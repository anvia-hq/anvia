import { readFile, writeFile } from "node:fs/promises";
import { generateSpeech } from "@anvia/core/speech-generation";
import { transcribe } from "@anvia/core/transcription";
import { GPT_4O_MINI_TTS, GPT_TRANSCRIBE, OpenAIClient } from "@anvia/openai";

/**
 * OpenAI retires `/v1/audio/speech` models (`gpt-4o-mini-tts`, `tts-1`, `tts-1-hd`) on
 * January 6, 2027; `gpt-realtime-2.1-mini` requires the Realtime API instead.
 * Set `ANVIA_AUDIO_FILE` to skip speech generation and transcribe an existing audio file,
 * or set `OPENAI_SPEECH_MODEL` when targeting an OpenAI-compatible speech endpoint.
 * `gpt-4o-mini-transcribe` retires February 26, 2027 in favor of `gpt-transcribe`.
 */
const client = new OpenAIClient({
  baseUrl: process.env.OPENAI_BASEURL,
  apiKey: process.env.OPENAI_API_KEY ?? "",
});

const externalAudioFile = process.env.ANVIA_AUDIO_FILE;
let audioPath = externalAudioFile ?? "openai-speech.mp3";
let mediaType: string | undefined;

if (externalAudioFile === undefined) {
  const speech = await generateSpeech({
    model: client.speechGenerationModel({
      modelId: process.env.OPENAI_SPEECH_MODEL ?? GPT_4O_MINI_TTS,
    }),
    text: "Anvia can now generate speech and transcribe audio through provider-neutral APIs.",
    voice: "alloy",
    speed: 1,
    providerOptions: { response_format: "mp3" },
  });

  audioPath = "openai-speech.mp3";
  mediaType = speech.audio.mediaType;
  await writeFile(audioPath, speech.audio.data);
}

const transcript = await transcribe({
  model: client.transcriptionModel({
    modelId: process.env.OPENAI_TRANSCRIPTION_MODEL ?? GPT_TRANSCRIBE,
  }),
  audio: {
    data: await readFile(audioPath),
    filename: audioPath,
    mediaType,
  },
  prompt: "Transcribe the audio exactly.",
  temperature: 0,
});

console.log({
  audio: audioPath,
  mediaType,
  transcript: transcript.text,
});
