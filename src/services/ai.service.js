import { AppError, z } from "@rheajs/core";
import { env } from "../config/env.js";

const voiceDraftSchema = z.object({
  items: z.array(z.string().trim().min(1)).min(1),
  mealType: z.enum(["breakfast", "lunch", "dinner"]),
  price: z.coerce.number().min(1),
});

function inferMealTypeByHour(hour) {
  const h = Number(hour);
  if (Number.isNaN(h)) return "lunch";
  if (h >= 5 && h < 11) return "breakfast";
  if (h >= 11 && h < 17) return "lunch";
  return "dinner";
}

const matchFilterSchema = z
  .object({
    area: z.string().trim().optional(),
    maxRent: z.coerce.number().min(0).optional(),
    roomType: z.enum(["single", "shared", "pg", "flat"]).optional(),
    foodPreference: z.enum(["veg", "nonveg", "jain"]).optional(),
  })
  .partial();

async function callAIJson(prompt) {
  const provider = env.AI_PROVIDER;
  const apiKey = env.AI_API_KEY;

  if (!apiKey) {
    throw new Error("AI_API_KEY is not configured");
  }

  if (provider === "gemini") {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json" },
      }),
    });
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    return JSON.parse(text);
  }

  if (provider === "openai" || provider === "groq" || provider === "grok") {
    const endpoint =
      provider === "groq"
        ? "https://api.groq.com/openai/v1/chat/completions"
        : provider === "grok"
          ? "https://api.x.ai/v1/chat/completions"
          : "https://api.openai.com/v1/chat/completions";
    const models =
      provider === "groq"
        ? ["openai/gpt-oss-20b", "openai/gpt-oss-120b", "qwen/qwen3.8-27b", "llama-3.3-70b-versatile"]
        : provider === "grok"
          ? ["grok-3-mini"]
          : ["gpt-4o-mini"];

    let lastStatus = 0;
    for (const model of models) {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          response_format: { type: "json_object" },
          messages: [{ role: "user", content: prompt }],
        }),
      });
      lastStatus = res.status;
      if (res.status === 404) continue;
      if (!res.ok) throw new Error(`${provider} HTTP ${res.status}`);
      const data = await res.json();
      return JSON.parse(data?.choices?.[0]?.message?.content);
    }
    throw new Error(`${provider} HTTP ${lastStatus}`);
  }

  if (provider === "anthropic") {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "claude-3-5-haiku-latest",
        max_tokens: 512,
        messages: [{ role: "user", content: prompt }],
      }),
    });
    if (!res.ok) throw new Error(`Anthropic HTTP ${res.status}`);
    const data = await res.json();
    return JSON.parse(data?.content?.[0]?.text);
  }

  throw new Error(`Unsupported AI provider: ${provider}`);
}

async function parseMenuFromTranscript(transcript, { currentHour } = {}) {
  const defaultMealType = inferMealTypeByHour(currentHour ?? new Date().getHours());

  if (env.AI_PROVIDER === "mock") {
    return voiceDraftSchema.parse({
      items: ["Dal", "Rice", "Roti", "Sabzi"],
      mealType: defaultMealType,
      price: 100,
    });
  }

  const prompt = [
    "You are extracting a home-cooked meal menu from a noisy voice recording in Hindi, Marathi, Urdu, or English.",
    "STRICT RULES:",
    "1. Listen ONLY for dish/food names (with quantities if spoken, e.g., '4 Roti') and the price amount. Completely IGNORE background noise, unrelated chatter, greetings, or filler words.",
    "2. Format ALL dish names in clean, natural Hinglish (Roman script, Title Case) — DO NOT translate Indian dish names into literal English like 'Okra', 'Potato and Peas', or 'Flatbread'. Examples: 'Bhindi Matar', 'Aloo Matar', 'Dal', 'Chawal', '4 Roti', 'Paneer Sabzi', 'Poha', 'Paratha', 'Biryani'.",
    `3. Determine mealType ("breakfast" | "lunch" | "dinner"): if not explicitly mentioned in the audio, use "${defaultMealType}" (11am-1pm -> "lunch", 7pm-9pm -> "dinner", morning -> "breakfast").`,
    '4. Return ONLY strict JSON: {"items": string[], "mealType": "breakfast" | "lunch" | "dinner", "price": number}.',
    `Transcript: ${JSON.stringify(transcript)}`,
  ].join("\n");

function fallbackParseTranscript(transcript, defaultMealType) {
  const text = String(transcript || "").trim();
  const priceMatch = text.match(/(\d{2,4})\s*(?:rs|rupees|rupaye|rupaya|₹)?/i);
  const price = priceMatch ? Number(priceMatch[1]) : 100;

  let mealType = defaultMealType;
  if (/\b(breakfast|nashta)\b|नाश्ता/i.test(text)) mealType = "breakfast";
  else if (/\b(lunch|dopahar)\b|दोपहर/i.test(text)) mealType = "lunch";
  else if (/\b(dinner|raat)\b|रात/i.test(text)) mealType = "dinner";

  const found = [];
  const lower = text.toLowerCase();
  for (const [key, map] of Object.entries(DISH_DICT)) {
    if (
      (lower.includes(key) || text.includes(map.hi) || text.includes(map.ur)) &&
      !found.includes(map.en)
    ) {
      found.push(map.en);
    }
  }
  if (found.length === 0) return null;
  return { items: found, mealType, price: price > 0 ? price : 100 };
}

  try {
    const raw = await callAIJson(prompt);
    const normalizedMealType = String(raw?.mealType || defaultMealType).trim().toLowerCase();
    const mealType = ["breakfast", "lunch", "dinner"].includes(normalizedMealType)
      ? normalizedMealType
      : defaultMealType;
    const rawItems = Array.isArray(raw?.items)
      ? raw.items.map((x) => (typeof x === "string" ? x : x?.name || "")).map((s) => s.trim()).filter(Boolean)
      : [];
    const numericPrice = Number(raw?.price);
    const price = Number.isFinite(numericPrice) && numericPrice >= 1 ? numericPrice : 100;

    return voiceDraftSchema.parse({ items: rawItems, mealType, price });
  } catch (err) {
    if (env.NODE_ENV !== "production") {
      console.warn("[AI parseMenuFromTranscript]", err?.message || err);
    }
    const fallback = fallbackParseTranscript(transcript, defaultMealType);
    if (fallback) return voiceDraftSchema.parse(fallback);
    throw new AppError(
      502,
      "AI_PARSE_FAILED",
      "Could not parse the voice recording into a menu draft. Please use manual entry.",
      { expose: true, details: { fallback: "manual" } },
    );
  }
}

const DISH_DICT = {
  dal: { hi: "दाल", ur: "دال", en: "Dal" },
  rice: { hi: "चावल", ur: "چاول", en: "Rice" },
  chawal: { hi: "चावल", ur: "چاول", en: "Rice" },
  roti: { hi: "रोटी", ur: "روٹی", en: "Roti" },
  chapati: { hi: "चपाती", ur: "چپاتی", en: "Chapati" },
  sabzi: { hi: "सब्ज़ी", ur: "سبزی", en: "Sabzi" },
  paneer: { hi: "पनीर", ur: "پنیر", en: "Paneer" },
  raita: { hi: "रायता", ur: "رائتہ", en: "Raita" },
  salad: { hi: "सलाद", ur: "سلاد", en: "Salad" },
  biryani: { hi: "बिरयानी", ur: "بریانی", en: "Biryani" },
  poha: { hi: "पोहा", ur: "پوہا", en: "Poha" },
  upma: { hi: "उपमा", ur: "اپما", en: "Upma" },
  idli: { hi: "इडली", ur: "اڈلی", en: "Idli" },
  dosa: { hi: "डोसा", ur: "ڈوسہ", en: "Dosa" },
  paratha: { hi: "पराठा", ur: "پراٹھا", en: "Paratha" },
  khichdi: { hi: "खिचड़ी", ur: "کھچڑی", en: "Khichdi" },
  curd: { hi: "दही", ur: "دہی", en: "Curd" },
  thali: { hi: "थाली", ur: "تھالی", en: "Thali" },
  aloo: { hi: "आलू", ur: "آلو", en: "Aloo Sabzi" },
  bhindi: { hi: "भिंडी", ur: "بھنڈی", en: "Bhindi" },
  chole: { hi: "छोले", ur: "چھولے", en: "Chole" },
  rajma: { hi: "राजमा", ur: "راجما", en: "Rajma" },
  pulao: { hi: "पुलाव", ur: "پلاؤ", en: "Pulao" },
  bhaji: { hi: "भाजी", ur: "بھاجی", en: "Bhaji" },
  bhakri: { hi: "भाकरी", ur: "بھاکری", en: "Bhakri" },
  kadhi: { hi: "कढ़ी", ur: "کڑھی", en: "Kadhi" },
};

async function translateMenuItems(items, targetLang = "en") {
  if (!Array.isArray(items) || items.length === 0) return [];
  const langName = targetLang === "hi" ? "Hindi (Devanagari script)" : targetLang === "ur" ? "Urdu (Nastaliq/Arabic script)" : "English";

  if (env.AI_API_KEY && env.AI_PROVIDER !== "mock") {
    try {
      const prompt = [
        `Translate each dish name into ${langName}. Keep it concise and natural.`,
        'Return ONLY strict JSON: {"items": string[]}',
        `Items: ${JSON.stringify(items)}`,
      ].join("\n");
      const raw = await callAIJson(prompt);
      if (Array.isArray(raw?.items) && raw.items.length > 0) {
        return raw.items.map(String);
      }
    } catch {
      // fall back to dictionary below
    }
  }

  return items.map((item) => {
    const lower = String(item).trim().toLowerCase();
    for (const [key, map] of Object.entries(DISH_DICT)) {
      if (lower.includes(key)) {
        return map[targetLang] || item;
      }
    }
    return item;
  });
}

async function extractMatchFilters(note) {
  if (!note || !note.trim() || env.AI_PROVIDER === "mock") return {};

  const prompt = [
    "Extract optional housing/meal search filters from this tenant note.",
    'Return ONLY JSON with optional keys: {"area": string, "maxRent": number, "roomType": "single"|"shared"|"pg"|"flat", "foodPreference": "veg"|"nonveg"|"jain"}.',
    `Note: ${JSON.stringify(note)}`,
  ].join("\n");

  try {
    const raw = await callAIJson(prompt);
    return matchFilterSchema.parse(raw);
  } catch {
    return {};
  }
}

function templateExplanation(combo) {
  const parts = [
    `${combo.pg.title} in ${combo.pg.area} (Rs ${combo.pg.rent}/mo)`,
    combo.cook ? `paired with ${combo.cook.kitchenName}` : "without a paired cook",
    `estimated monthly total Rs ${combo.estimatedMonthlyTotal}.`,
  ];
  return parts.join(" ");
}

async function explainMatchResults(input, combos) {
  if (combos.length === 0) return [];
  if (env.AI_PROVIDER === "mock" || !env.AI_API_KEY) {
    return combos.map(templateExplanation);
  }

  const summary = combos.map((c, idx) => ({
    index: idx,
    pgTitle: c.pg.title,
    area: c.pg.area,
    rent: c.pg.rent,
    distanceToCollege: c.pg.distanceToCollege,
    cookName: c.cook?.kitchenName ?? null,
    estimatedMonthlyTotal: c.estimatedMonthlyTotal,
  }));

  const prompt = [
    "Write one short, factual 1-sentence reason for each room+cook combination based on the user's preferences.",
    "Never claim any option is the cheapest or safest. Do not invent facts.",
    'Return ONLY JSON: {"reasons": string[]} with the same length as combinations.',
    `User preferences: ${JSON.stringify({ budget: input.monthlyBudget, area: input.area, foodPreference: input.foodPreference })}`,
    `Combinations: ${JSON.stringify(summary)}`,
  ].join("\n");

  try {
    const raw = await callAIJson(prompt);
    if (Array.isArray(raw?.reasons) && raw.reasons.length === combos.length) {
      return raw.reasons.map((r, i) => (typeof r === "string" && r.trim() ? r.trim() : templateExplanation(combos[i])));
    }
    return combos.map(templateExplanation);
  } catch {
    return combos.map(templateExplanation);
  }
}

const aiService = {
  parseMenuFromTranscript,
  translateMenuItems,
  extractMatchFilters,
  explainMatchResults,
  voiceDraftSchema,
};

export { aiService, voiceDraftSchema };
