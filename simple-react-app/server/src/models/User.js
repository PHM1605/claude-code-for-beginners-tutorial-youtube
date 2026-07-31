const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");

const refreshTokenSchema = new mongoose.Schema(
  {
    tokenHash: { type: String, required: true },
    expiresAt: { type: Date, required: true },
  },
  { _id: false, timestamps: { createdAt: true, updatedAt: false } }
);

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    password: { type: String, required: true, select: false },

    isVerified: { type: Boolean, default: false },
    emailVerificationTokenHash: { type: String, select: false },
    emailVerificationTokenExpires: { type: Date, select: false },

    passwordResetTokenHash: { type: String, select: false },
    passwordResetTokenExpires: { type: Date, select: false },

    refreshTokens: { type: [refreshTokenSchema], default: [], select: false },

    failedLoginAttempts: { type: Number, default: 0, select: false },
    lockUntil: { type: Date, select: false },

    passwordChangedAt: { type: Date, select: false },
  },
  { timestamps: true }
);

const SALT_ROUNDS = 12;
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000; // 15 minutes

userSchema.pre("save", async function hashPasswordIfModified(next) {
  if (!this.isModified("password")) return next();
  this.password = await bcrypt.hash(this.password, SALT_ROUNDS);
  if (!this.isNew) {
    // Back-date by 1s so a token issued in the same request isn't rejected
    // by the "issued before password change" check in the auth middleware.
    this.passwordChangedAt = new Date(Date.now() - 1000);
  }
  next();
});

userSchema.methods.comparePassword = function comparePassword(candidate) {
  return bcrypt.compare(candidate, this.password);
};

userSchema.methods.isLocked = function isLocked() {
  return Boolean(this.lockUntil && this.lockUntil > Date.now());
};

userSchema.methods.registerFailedLogin = async function registerFailedLogin() {
  const update = { $inc: { failedLoginAttempts: 1 } };
  const willLock = this.failedLoginAttempts + 1 >= MAX_FAILED_ATTEMPTS && !this.isLocked();
  if (willLock) {
    update.$set = { lockUntil: new Date(Date.now() + LOCK_DURATION_MS) };
  }
  await this.updateOne(update);
};

userSchema.methods.resetFailedLogins = async function resetFailedLogins() {
  await this.updateOne({ $set: { failedLoginAttempts: 0 }, $unset: { lockUntil: "" } });
};

userSchema.methods.pruneExpiredRefreshTokens = function pruneExpiredRefreshTokens() {
  const now = Date.now();
  this.refreshTokens = this.refreshTokens.filter((rt) => rt.expiresAt.getTime() > now);
};

userSchema.set("toJSON", {
  transform(_doc, ret) {
    delete ret.password;
    delete ret.emailVerificationTokenHash;
    delete ret.emailVerificationTokenExpires;
    delete ret.passwordResetTokenHash;
    delete ret.passwordResetTokenExpires;
    delete ret.refreshTokens;
    delete ret.failedLoginAttempts;
    delete ret.lockUntil;
    delete ret.passwordChangedAt;
    delete ret.__v;
    return ret;
  },
});

module.exports = mongoose.model("User", userSchema);
module.exports.MAX_FAILED_ATTEMPTS = MAX_FAILED_ATTEMPTS;
