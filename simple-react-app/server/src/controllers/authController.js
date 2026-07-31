const User = require("../models/User");
const AppError = require("../utils/AppError");
const asyncHandler = require("../utils/asyncHandler");
const env = require("../config/env");
const {
  generateRawToken,
  hashToken,
  signAccessToken,
  refreshTokenExpiryDate,
} = require("../utils/tokens");
const { sendVerificationEmail, sendPasswordResetEmail } = require("../utils/email");

const EMAIL_VERIFICATION_EXPIRES_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_EXPIRES_MS = 60 * 60 * 1000;
const REFRESH_COOKIE_NAME = "refreshToken";
const REFRESH_COOKIE_PATH = "/api/auth";

function setRefreshCookie(res, rawToken) {
  res.cookie(REFRESH_COOKIE_NAME, rawToken, {
    httpOnly: true,
    secure: env.nodeEnv === "production",
    sameSite: "lax",
    path: REFRESH_COOKIE_PATH,
    maxAge: env.refreshTokenExpiresInDays * 24 * 60 * 60 * 1000,
  });
}

function clearRefreshCookie(res) {
  res.clearCookie(REFRESH_COOKIE_NAME, { path: REFRESH_COOKIE_PATH });
}

const register = asyncHandler(async (req, res) => {
  const { name, email, password } = req.body;

  const existing = await User.findOne({ email });
  if (existing) {
    // Registration UX generally outweighs enumeration risk here (unlike
    // login/reset, where we stay silent) - see README security notes.
    throw new AppError(409, "An account with this email already exists.");
  }

  const user = new User({ name, email, password });

  const rawToken = generateRawToken();
  user.emailVerificationTokenHash = hashToken(rawToken);
  user.emailVerificationTokenExpires = new Date(Date.now() + EMAIL_VERIFICATION_EXPIRES_MS);
  await user.save();

  await sendVerificationEmail(user, rawToken);

  res.status(201).json({
    message: "Registration successful. Check your email to verify your account.",
  });
});

const verifyEmail = asyncHandler(async (req, res) => {
  const { token } = req.params;
  const tokenHash = hashToken(token);

  const user = await User.findOne({
    emailVerificationTokenHash: tokenHash,
    emailVerificationTokenExpires: { $gt: new Date() },
  }).select("+emailVerificationTokenHash +emailVerificationTokenExpires");

  if (!user) {
    throw new AppError(400, "Verification link is invalid or has expired.");
  }

  user.isVerified = true;
  user.emailVerificationTokenHash = undefined;
  user.emailVerificationTokenExpires = undefined;
  await user.save();

  res.json({ message: "Email verified. You can now log in." });
});

const resendVerification = asyncHandler(async (req, res) => {
  const { email } = req.body;
  const genericResponse = {
    message: "If an account exists and isn't yet verified, a new verification email has been sent.",
  };

  const user = await User.findOne({ email });
  if (!user || user.isVerified) {
    return res.json(genericResponse);
  }

  const rawToken = generateRawToken();
  user.emailVerificationTokenHash = hashToken(rawToken);
  user.emailVerificationTokenExpires = new Date(Date.now() + EMAIL_VERIFICATION_EXPIRES_MS);
  await user.save();
  await sendVerificationEmail(user, rawToken);

  res.json(genericResponse);
});

const login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  const invalidCredentialsError = new AppError(401, "Invalid email or password.");

  const user = await User.findOne({ email }).select(
    "+password +failedLoginAttempts +lockUntil +refreshTokens"
  );
  if (!user) throw invalidCredentialsError;

  if (user.isLocked()) {
    throw new AppError(423, "Account temporarily locked due to too many failed login attempts. Try again later.");
  }

  const passwordMatches = await user.comparePassword(password);
  if (!passwordMatches) {
    await user.registerFailedLogin();
    throw invalidCredentialsError;
  }

  if (!user.isVerified) {
    throw new AppError(403, "Please verify your email before logging in.");
  }

  await user.resetFailedLogins();

  const accessToken = signAccessToken(user);
  const rawRefreshToken = generateRawToken();
  user.pruneExpiredRefreshTokens();
  user.refreshTokens.push({ tokenHash: hashToken(rawRefreshToken), expiresAt: refreshTokenExpiryDate() });
  await user.save();

  setRefreshCookie(res, rawRefreshToken);
  res.json({ accessToken, user: user.toJSON() });
});

const refresh = asyncHandler(async (req, res) => {
  const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
  const sessionExpiredError = new AppError(401, "Session expired. Please log in again.");
  if (!rawRefreshToken) throw sessionExpiredError;

  const tokenHash = hashToken(rawRefreshToken);
  const user = await User.findOne({ "refreshTokens.tokenHash": tokenHash }).select("+refreshTokens");

  const matching = user?.refreshTokens.find((rt) => rt.tokenHash === tokenHash);
  if (!user || !matching || matching.expiresAt.getTime() < Date.now()) {
    clearRefreshCookie(res);
    throw sessionExpiredError;
  }

  // Rotate: the presented token is single-use.
  user.refreshTokens = user.refreshTokens.filter((rt) => rt.tokenHash !== tokenHash);
  user.pruneExpiredRefreshTokens();

  const newRawRefreshToken = generateRawToken();
  user.refreshTokens.push({ tokenHash: hashToken(newRawRefreshToken), expiresAt: refreshTokenExpiryDate() });
  await user.save();

  const accessToken = signAccessToken(user);
  setRefreshCookie(res, newRawRefreshToken);
  res.json({ accessToken, user: user.toJSON() });
});

const logout = asyncHandler(async (req, res) => {
  const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
  if (rawRefreshToken) {
    const tokenHash = hashToken(rawRefreshToken);
    await User.updateOne(
      { "refreshTokens.tokenHash": tokenHash },
      { $pull: { refreshTokens: { tokenHash } } }
    );
  }
  clearRefreshCookie(res);
  res.json({ message: "Logged out." });
});

const forgotPassword = asyncHandler(async (req, res) => {
  const { email } = req.body;
  const genericResponse = {
    message: "If an account with that email exists, a password reset link has been sent.",
  };

  const user = await User.findOne({ email });
  if (!user) return res.json(genericResponse);

  const rawToken = generateRawToken();
  user.passwordResetTokenHash = hashToken(rawToken);
  user.passwordResetTokenExpires = new Date(Date.now() + PASSWORD_RESET_EXPIRES_MS);
  await user.save();
  await sendPasswordResetEmail(user, rawToken);

  res.json(genericResponse);
});

const resetPassword = asyncHandler(async (req, res) => {
  const { token } = req.params;
  const { password } = req.body;
  const tokenHash = hashToken(token);

  const user = await User.findOne({
    passwordResetTokenHash: tokenHash,
    passwordResetTokenExpires: { $gt: new Date() },
  }).select("+passwordResetTokenHash +passwordResetTokenExpires +refreshTokens");

  if (!user) {
    throw new AppError(400, "Reset link is invalid or has expired.");
  }

  user.password = password;
  user.passwordResetTokenHash = undefined;
  user.passwordResetTokenExpires = undefined;
  user.refreshTokens = []; // force re-login on every device after a password reset
  await user.save();

  clearRefreshCookie(res);
  res.json({ message: "Password has been reset. Please log in with your new password." });
});

const me = asyncHandler(async (req, res) => {
  res.json({ user: req.user.toJSON() });
});

module.exports = {
  register,
  verifyEmail,
  resendVerification,
  login,
  refresh,
  logout,
  forgotPassword,
  resetPassword,
  me,
};
