const rateLimit = require("express-rate-limit");
const env = require("../config/env");

// Integration tests fire many requests from the same "IP" in quick
// succession; real rate limiting would make them flaky rather than testing
// anything meaningful, so it's disabled only under NODE_ENV=test.
const skip = () => env.nodeEnv === "test";

/** Broad ceiling for every /api/auth/* request from one IP. */
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 100,
  standardHeaders: true,
  legacyHeaders: false,
  skip,
  message: { message: "Too many requests. Please try again later." },
});

/**
 * Tighter limit for endpoints that are attractive to brute-force/spam
 * (register, login, forgot-password, resend-verification), on top of the
 * per-account lockout enforced in the User model.
 */
const sensitiveActionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skip,
  message: { message: "Too many attempts. Please try again later." },
});

module.exports = { authLimiter, sensitiveActionLimiter };
