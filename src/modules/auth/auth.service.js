import crypto from "node:crypto";
import bcrypt from "bcrypt";
import { AppError, ConflictError, ForbiddenError, NotFoundError, UnauthorizedError } from "@rheajs/core";
import { env } from "../../config/env.js";
import { emailService } from "../../services/email.service.js";

/** Thrown while an account is locked. The route turns `retryAfterSec` into a Retry-After header. */
class AccountLockedError extends AppError {
  constructor(retryAfterSec) {
    super(429, "ACCOUNT_LOCKED", "Too many failed sign-in attempts. Try again later.", { expose: true });
    this.retryAfterSec = retryAfterSec;
  }
}

// Pre-hashed dummy bcrypt string so timing stays constant when email does not exist.
const DUMMY_BCRYPT_HASH = "$2b$10$CwTycUXWue0Thq9StjUM0uJ8K7p0X8H3vC6qG2T2H6Q7a9L0K5mW.";

/** The user as clients see it. The password hash and lockout counters never leave the service. */
const publicUser = (u) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  phone: u.phone ?? "",
  role: u.role,
  roles: u.roles ?? [u.role],
  city: u.city ?? "",
  budget: u.budget ?? null,
  foodPreference: u.foodPreference ?? "veg",
  workOrStudyPlace: u.workOrStudyPlace ?? "",
  subscriptionTier: u.subscriptionTier ?? "free",
  subscriptionExpiresAt: u.subscriptionExpiresAt ?? null,
  createdAt: u.createdAt,
});

function createAuthService(repo, { jwt, refresh, lockout, password }) {
  const saltRounds = password?.cost && password.cost <= 1024 ? 4 : 12;

  async function session(u, refreshToken) {
    const roles = u.roles ?? [u.role];
    return {
      user: publicUser(u),
      accessToken: await jwt.sign({ sub: u.id, role: u.role, roles }),
      tokenType: "Bearer",
      refreshToken: refreshToken.token,
      refreshExpiresAt: refreshToken.expiresAt,
    };
  }

  return {
    async register(input) {
      const { email, password: plain, ...profile } = input;
      if (await repo.findByEmail(email)) throw new ConflictError("Email already registered", { code: "EMAIL_TAKEN" });
      const passwordHash = await bcrypt.hash(plain, saltRounds);
      const user = await repo.create({ email, passwordHash, ...profile });
      emailService.sendWelcomeEmail(user).catch(() => undefined);
      return session(user, await refresh.issue(user.id));
    },

    async googleLogin({ idToken, role = "tenant" }) {
      let tokenInfo;
      try {
        const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`);
        if (!res.ok) throw new Error("Invalid Google token");
        tokenInfo = await res.json();
      } catch {
        throw new UnauthorizedError("Invalid Google token", { code: "GOOGLE_TOKEN_INVALID" });
      }

      if (env.GOOGLE_CLIENT_ID && tokenInfo.aud !== env.GOOGLE_CLIENT_ID) {
        throw new UnauthorizedError("Google token audience mismatch", { code: "GOOGLE_AUD_MISMATCH" });
      }
      if (!tokenInfo.email || tokenInfo.email_verified === "false") {
        throw new UnauthorizedError("Google email is not verified", { code: "GOOGLE_EMAIL_UNVERIFIED" });
      }

      const normalizedEmail = tokenInfo.email.trim().toLowerCase();
      let user = await repo.findByEmail(normalizedEmail);
      if (!user) {
        user = await repo.create({
          name: tokenInfo.name || normalizedEmail.split("@")[0],
          email: normalizedEmail,
          passwordHash: "",
          authProvider: "google",
          googleId: tokenInfo.sub || "",
          role,
        });
        emailService.sendWelcomeEmail(user).catch(() => undefined);
      }
      return session(user, await refresh.issue(user.id));
    },

    async login({ email, identity, password: plain }) {
      const lookup = identity ?? email;
      const user = repo.findByIdentity ? await repo.findByIdentity(lookup) : await repo.findByEmail(lookup);
      if (user) {
        const state = lockout.status(user);
        if (state.locked) throw new AccountLockedError(state.retryAfterSec);
      }
      const ok = await bcrypt.compare(plain, user?.passwordHash ?? DUMMY_BCRYPT_HASH);
      if (!user || !ok) {
        if (user) await repo.saveLockout(user.id, lockout.afterFailure(user));
        throw new UnauthorizedError("Invalid email or password", { code: "INVALID_CREDENTIALS" });
      }
      if (user.failedLogins > 0 || user.lockedUntil) await repo.saveLockout(user.id, lockout.afterSuccess());
      return session(user, await refresh.issue(user.id));
    },

    async refresh(token) {
      const next = await refresh.rotate(token);
      const user = await repo.findById(next.userId);
      if (!user) {
        await refresh.revokeAll(next.userId);
        throw new UnauthorizedError("Invalid refresh token", { code: "REFRESH_INVALID" });
      }
      return session(user, next);
    },

    async logout(token) {
      await refresh.revoke(token);
    },

    async logoutAll(userId) {
      await refresh.revokeAll(userId);
    },

    async me(id) {
      const user = await repo.findById(id);
      if (!user) throw new NotFoundError("User not found");
      return publicUser(user);
    },

    async updateMe(id, data) {
      const user = await repo.updateProfile(id, data);
      if (!user) throw new NotFoundError("User not found");
      return publicUser(user);
    },

    async updateSubscription(id, { plan }) {
      const user = await repo.findById(id);
      if (!user) throw new NotFoundError("User not found");
      if (user.role !== "tenant") {
        throw new ForbiddenError("Subscription plans are only available for tenant accounts");
      }
      const expiresAt = plan === "premium" ? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) : null;
      const updated = await repo.updateSubscription(id, plan, expiresAt);
      return {
        user: publicUser(updated),
        plan,
        price: plan === "premium" ? 299 : 0,
        simulated: true,
      };
    },

    async forgotPassword({ email }) {
      const user = await repo.findByEmail(email);
      if (user) {
        const otp = String(crypto.randomInt(100000, 1000000));
        const otpHash = await bcrypt.hash(otp, saltRounds);
        const expiresAt = new Date(Date.now() + 10 * 60_000);
        await repo.setResetOtp(user.id, otpHash, expiresAt);
        const sentRes = await emailService.sendPasswordResetOtpEmail({
          email: user.email,
          name: user.name,
          otp,
        });
        if (!sentRes?.sent && env.NODE_ENV !== "production") {
          console.info(`[HomeBite DEV OTP] Password reset OTP for ${user.email}: ${otp}`);
        }
      }
      return {
        sent: true,
        emailConfigured: Boolean(env.RESEND_API_KEY),
        message: "If an account exists for that email, a 6-digit OTP has been sent.",
      };
    },

    async resetPasswordWithOtp({ email, otp, newPassword }) {
      const user = await repo.findByEmail(email);
      if (!user || !user.resetOtpHash || !user.resetOtpExpiresAt) {
        throw new UnauthorizedError("Invalid or expired OTP", { code: "OTP_INVALID" });
      }
      if (new Date(user.resetOtpExpiresAt).getTime() < Date.now() || (user.resetOtpAttempts ?? 0) >= 5) {
        throw new UnauthorizedError("OTP expired or too many attempts. Request a new code.", { code: "OTP_EXPIRED" });
      }
      const match = await bcrypt.compare(otp, user.resetOtpHash);
      if (!match) {
        await repo.incrementResetOtpAttempts(user.id);
        throw new UnauthorizedError("Invalid or expired OTP", { code: "OTP_INVALID" });
      }
      const passwordHash = await bcrypt.hash(newPassword, saltRounds);
      await repo.updatePasswordHash(user.id, passwordHash);
      await refresh.revokeAll(user.id);
      return { reset: true, message: "Password updated. You can now sign in." };
    },
  };
}

export { createAuthService, AccountLockedError, publicUser };
