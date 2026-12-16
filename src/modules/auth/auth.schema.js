import { z } from "@rheajs/core";
import { isCommonPassword } from "@rheajs/auth";

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));

const registerSchema = z.object({
  name: z.string().trim().min(1, "name is required").max(120).default("HomeBite User"),
  email,
  phone: z.string().trim().max(20).optional().default(""),
  password: z
    .string()
    .min(8, "must be at least 8 characters")
    .max(128)
    .refine((p) => !isCommonPassword(p), "is too common. Choose a longer, less guessable password"),
  // Admin cannot be self-assigned during public registration.
  role: z.enum(["tenant", "owner", "cook"]).default("tenant"),
  city: z.string().trim().max(100).optional().default(""),
  budget: z.coerce.number().min(0).optional().nullable().default(null),
  foodPreference: z.enum(["veg", "nonveg", "jain"]).optional().default("veg"),
  workOrStudyPlace: z.string().trim().max(200).optional().default(""),
});

const loginSchema = z
  .object({
    email: email.optional(),
    identity: z.string().trim().min(1).max(254).optional(),
    password: z.string().min(1).max(128),
  })
  .refine((v) => Boolean(v.email || v.identity), {
    message: "email or identity is required",
  });

const refreshSchema = z.object({
  refreshToken: z.string().length(43),
});

const googleAuthSchema = z.object({
  idToken: z.string().min(10, "Google idToken is required"),
  role: z.enum(["tenant", "owner", "cook"]).default("tenant"),
});

const updateMeSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  phone: z.string().trim().max(20).optional(),
  city: z.string().trim().max(100).optional(),
  budget: z.coerce.number().min(0).optional().nullable(),
  foodPreference: z.enum(["veg", "nonveg", "jain"]).optional(),
  workOrStudyPlace: z.string().trim().max(200).optional(),
});

const forgotPasswordSchema = z.object({
  email,
});

const resetPasswordOtpSchema = z.object({
  email,
  otp: z.string().trim().regex(/^\d{6}$/, "OTP must be a 6-digit code"),
  newPassword: z
    .string()
    .min(8, "must be at least 8 characters")
    .max(128)
    .refine((p) => !isCommonPassword(p), "is too common. Choose a longer, less guessable password"),
});

const subscriptionSchema = z.object({
  plan: z.enum(["free", "premium"]),
});

export {
  registerSchema,
  loginSchema,
  refreshSchema,
  googleAuthSchema,
  updateMeSchema,
  forgotPasswordSchema,
  resetPasswordOtpSchema,
  subscriptionSchema,
};
