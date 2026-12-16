import bcrypt from "bcrypt";
import { ConflictError } from "@rheajs/core";
import { env } from "../../config/env.js";
import { User } from "../../models/user.model.js";
import { ensureRefreshStore } from "./auth.refresh-store.js";

const toUser = (d) => ({
  id: d._id.toString(),
  name: d.name,
  email: d.email,
  phone: d.phone ?? "",
  passwordHash: d.passwordHash,
  role: d.role,
  roles: [d.role],
  city: d.city ?? "",
  budget: d.budget ?? null,
  foodPreference: d.foodPreference ?? "veg",
  workOrStudyPlace: d.workOrStudyPlace ?? "",
  createdAt: d.createdAt,
  failedLogins: d.failedLogins ?? 0,
  lockedUntil: d.lockedUntil ?? null,
  resetOtpHash: d.resetOtpHash ?? "",
  resetOtpExpiresAt: d.resetOtpExpiresAt ?? null,
  resetOtpAttempts: d.resetOtpAttempts ?? 0,
  subscriptionTier: d.subscriptionTier ?? "free",
  subscriptionExpiresAt: d.subscriptionExpiresAt ?? null,
});

/** Creates the indexes the auth module needs. Safe to run on every start. */
async function ensureUserStore() {
  await User.init();
  await ensureRefreshStore();
}

/** Ensures the admin account from ADMIN_EMAIL / ADMIN_PASSWORD in .env exists and can log in. */
async function ensureAdminUser() {
  if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD) return;
  const passwordHash = await bcrypt.hash(env.ADMIN_PASSWORD, 10);
  await User.findOneAndUpdate(
    { email: env.ADMIN_EMAIL },
    {
      $set: { role: "admin", passwordHash, failedLogins: 0, lockedUntil: null },
      $setOnInsert: { name: "Admin HomeBite", phone: "+919800000001", city: "Pune" },
    },
    { upsert: true },
  );
}

const userRepository = {
  async findByEmail(email) {
    const d = await User.findOne({ email }).lean();
    return d ? toUser(d) : null;
  },
  async findByIdentity(identity) {
    const normalized = identity.trim().toLowerCase();
    const digits = identity.replace(/\D/g, "");
    const or = [{ email: normalized }];
    if (digits.length >= 10) {
      or.push({ phone: identity.trim() }, { phone: digits }, { phone: `+91${digits.slice(-10)}` });
    }
    const d = await User.findOne({ $or: or }).lean();
    return d ? toUser(d) : null;
  },
  async findById(id) {
    const d = await User.findById(id).lean();
    return d ? toUser(d) : null;
  },
  async create(data) {
    try {
      const doc = await User.create({
        name: data.name ?? "HomeBite User",
        email: data.email,
        phone: data.phone ?? "",
        passwordHash: data.passwordHash ?? "",
        authProvider: data.authProvider ?? "local",
        googleId: data.googleId ?? "",
        role: data.role ?? "tenant",
        city: data.city ?? "",
        budget: data.budget ?? null,
        foodPreference: data.foodPreference ?? "veg",
        workOrStudyPlace: data.workOrStudyPlace ?? "",
        failedLogins: 0,
        lockedUntil: null,
      });
      return toUser(doc);
    } catch (err) {
      if (err?.code === 11000) throw new ConflictError("Email already registered", { code: "EMAIL_TAKEN" });
      throw err;
    }
  },
  async updatePasswordHash(id, passwordHash) {
    await User.updateOne(
      { _id: id },
      { $set: { passwordHash, resetOtpHash: "", resetOtpExpiresAt: null, resetOtpAttempts: 0, failedLogins: 0, lockedUntil: null } },
    );
  },
  async setResetOtp(id, otpHash, expiresAt) {
    await User.updateOne(
      { _id: id },
      { $set: { resetOtpHash: otpHash, resetOtpExpiresAt: expiresAt, resetOtpAttempts: 0 } },
    );
  },
  async incrementResetOtpAttempts(id) {
    await User.updateOne({ _id: id }, { $inc: { resetOtpAttempts: 1 } });
  },
  async updateSubscription(id, subscriptionTier, subscriptionExpiresAt) {
    const doc = await User.findByIdAndUpdate(
      id,
      { $set: { subscriptionTier, subscriptionExpiresAt } },
      { new: true },
    ).lean();
    return doc ? toUser(doc) : null;
  },
  async updateProfile(id, data) {
    const allowed = {};
    for (const key of ["name", "phone", "city", "budget", "foodPreference", "workOrStudyPlace"]) {
      if (data[key] !== undefined) allowed[key] = data[key];
    }
    const d = await User.findByIdAndUpdate(id, { $set: allowed }, { new: true }).lean();
    return d ? toUser(d) : null;
  },
  async saveLockout(id, { failedLogins, lockedUntil }) {
    await User.updateOne({ _id: id }, { $set: { failedLogins, lockedUntil } });
  },
};

export { userRepository, ensureUserStore, ensureAdminUser };
