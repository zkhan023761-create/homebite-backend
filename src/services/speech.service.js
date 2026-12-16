import { AppError } from "@rheajs/core";
import { env } from "../config/env.js";

/**
 * Transcribes an audio buffer using the configured SPEECH_PROVIDER.
 * Supports Hindi, Marathi, and English via provider auto-detection.
 */
async function transcribeAudio({ buffer, mimetype, originalname = "audio.webm" }) {
  const provider = env.SPEECH_PROVIDER;
  const apiKey = env.SPEECH_API_KEY;

  if (provider === "mock") {
    return "Aaj lunch mein dal, chawal, roti aur sabzi hai. 100 rupaye.";
  }

  if (!apiKey) {
    throw new AppError(
      502,
      "SPEECH_UNAVAILABLE",
      "Speech-to-text service is not configured. Please enter the menu manually.",
      { expose: true, details: { fallback: "manual" } },
    );
  }

  try {
    if (provider === "whisper" || provider === "groq" || provider === "grok") {
      const cleanMime = String(mimetype || "audio/webm").split(";")[0].trim();
      const form = new FormData();
      form.append("file", new Blob([buffer], { type: cleanMime }), originalname);
      form.append(
        "model",
        provider === "groq" ? "whisper-large-v3-turbo" : provider === "grok" ? "grok-stt" : "whisper-1",
      );
      form.append(
        "prompt",
        "Home-cooked Indian meal menu in Hindi, Marathi, Urdu, or English: dal, chawal, roti, sabzi, paneer, poha, paratha, biryani, lunch, dinner, breakfast, rupees.",
      );

      const endpoint =
        provider === "groq"
          ? "https://api.groq.com/openai/v1/audio/transcriptions"
          : provider === "grok"
            ? "https://api.x.ai/v1/audio/transcriptions"
            : "https://api.openai.com/v1/audio/transcriptions";

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
      });
      if (!res.ok) throw new Error(`${provider} speech HTTP ${res.status}`);
      const json = await res.json();
      if (!json.text) throw new Error("Empty transcript");
      return json.text;
    }

    if (provider === "deepgram") {
      const res = await fetch("https://api.deepgram.com/v1/listen?smart_format=true&detect_language=true", {
        method: "POST",
        headers: { Authorization: `Token ${apiKey}`, "Content-Type": mimetype },
        body: buffer,
      });
      if (!res.ok) throw new Error(`Deepgram HTTP ${res.status}`);
      const json = await res.json();
      const text = json?.results?.channels?.[0]?.alternatives?.[0]?.transcript;
      if (!text) throw new Error("Empty transcript");
      return text;
    }

    if (provider === "google") {
      const res = await fetch(`https://speech.googleapis.com/v1/speech:recognize?key=${encodeURIComponent(apiKey)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          config: { languageCode: "hi-IN", alternativeLanguageCodes: ["mr-IN", "en-IN"] },
          audio: { content: buffer.toString("base64") },
        }),
      });
      if (!res.ok) throw new Error(`Google Speech HTTP ${res.status}`);
      const json = await res.json();
      const text = json?.results?.[0]?.alternatives?.[0]?.transcript;
      if (!text) throw new Error("Empty transcript");
      return text;
    }

    throw new Error(`Unsupported speech provider: ${provider}`);
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(
      502,
      "SPEECH_FAILED",
      "Speech transcription failed. Please enter the menu manually.",
      { expose: true, details: { fallback: "manual" } },
    );
  }
}

const speechService = { transcribeAudio };

export { speechService };
