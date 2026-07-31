const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const env = require("../config/env");

/** A URL-safe random token to email to the user (never stored raw). */
function generateRawToken() {
  return crypto.randomBytes(32).toString("hex");
}

/** One-way hash of a raw token, for storage/lookup at rest. */
function hashToken(rawToken) {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

function signAccessToken(user) {
  return jwt.sign({ sub: user._id.toString() }, env.jwtAccessSecret, {
    expiresIn: env.jwtAccessExpiresIn,
  });
}

function verifyAccessToken(token) {
  return jwt.verify(token, env.jwtAccessSecret);
}

function refreshTokenExpiryDate() {
  return new Date(Date.now() + env.refreshTokenExpiresInDays * 24 * 60 * 60 * 1000);
}

module.exports = {
  generateRawToken,
  hashToken,
  signAccessToken,
  verifyAccessToken,
  refreshTokenExpiryDate,
};
