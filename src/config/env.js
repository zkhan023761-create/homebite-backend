import { baseEnvShape, loadEnv, z } from "@rheajs/core";

const rawEnv = loadEnv({
  ...baseEnvShape,
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  MONGODB_URI: z.string().regex(/^mongodb(\+srv)?:\/\//, "must start with mongodb:// or mongodb+srv://").optional(),
  DATABASE_URL: z.string().regex(/^mongodb(\+srv)?:\/\//, "must start with mongodb:// or mongodb+srv://").optional(),
  CLIENT_URL: z.string().default(""),
  JWT_SECRET: z.string().min(32, "must be at least 32 characters. Generate one with: openssl rand -base64 48"),
  JWT_ISSUER: z.string().min(1).default("homebite-api"),
  JWT_AUDIENCE: z.string().min(1).default("homebite-clients"),
  JWT_EXPIRES_IN: z.string().regex(/^\d+[smhd]$/, "use a number and a unit, for example 15m or 1h").default("15m"),
  REFRESH_TOKEN_IDLE_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  REFRESH_TOKEN_MAX_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  AUTH_REFRESH_COOKIE: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
  CLOUDINARY_CLOUD_NAME: z.string().default(""),
  CLOUDINARY_API_KEY: z.string().default(""),
  CLOUDINARY_API_SECRET: z.string().default(""),
  AI_PROVIDER: z.enum(["gemini", "openai", "anthropic", "groq", "grok", "mock"]).default("gemini"),
  AI_API_KEY: z.string().default(""),
  SPEECH_PROVIDER: z.enum(["whisper", "deepgram", "google", "groq", "grok", "mock"]).default("whisper"),
  SPEECH_API_KEY: z.string().default(""),
  ADMIN_EMAIL: z.string().trim().toLowerCase().default(""),
  ADMIN_PASSWORD: z.string().default(""),
  GOOGLE_CLIENT_ID: z.string().default(""),
  RESEND_API_KEY: z.string().default(""),
  RESEND_FROM: z.string().default("HomeBite <onboarding@resend.dev>"),
  EMAIL_FROM: z.string().default(""),
  FRONTEND_URL: z.string().default(""),
  RAZORPAY_KEY_ID: z.string().default(""),
  RAZORPAY_KEY_SECRET: z.string().default(""),
  RAZORPAY_WEBHOOK_SECRET: z.string().default(""),
});

const mongoUri = rawEnv.MONGODB_URI || rawEnv.DATABASE_URL;
if (!mongoUri) {
  throw new Error("MONGODB_URI (or DATABASE_URL) is required and must start with mongodb:// or mongodb+srv://");
}

const clientOrigins = rawEnv.CLIENT_URL
  ? rawEnv.CLIENT_URL.split(",").map((s) => s.trim()).filter(Boolean)
  : [];

const corsOrigin = rawEnv.CORS_ORIGIN.length > 0 ? rawEnv.CORS_ORIGIN : clientOrigins;

const env = {
  ...rawEnv,
  MONGODB_URI: mongoUri,
  DATABASE_URL: mongoUri,
  CORS_ORIGIN: corsOrigin,
  EMAIL_FROM: rawEnv.EMAIL_FROM || rawEnv.RESEND_FROM || "HomeBite <onboarding@resend.dev>",
  FRONTEND_URL: rawEnv.FRONTEND_URL || clientOrigins[0] || "http://localhost:3000",
};

export { env };
