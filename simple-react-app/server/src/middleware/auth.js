const User = require("../models/User");
const AppError = require("../utils/AppError");
const asyncHandler = require("../utils/asyncHandler");
const { verifyAccessToken } = require("../utils/tokens");

/** Requires a valid Bearer access token; attaches the user document to req.user. */
const requireAuth = asyncHandler(async function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const [scheme, token] = header.split(" ");

  if (scheme !== "Bearer" || !token) {
    throw new AppError(401, "Authentication required.");
  }

  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch {
    throw new AppError(401, "Invalid or expired session. Please log in again.");
  }

  const user = await User.findById(payload.sub).select("+passwordChangedAt");
  if (!user) {
    throw new AppError(401, "Invalid or expired session. Please log in again.");
  }

  if (user.passwordChangedAt && payload.iat * 1000 < user.passwordChangedAt.getTime()) {
    throw new AppError(401, "Password was changed. Please log in again.");
  }

  req.user = user;
  next();
});

module.exports = { requireAuth };
