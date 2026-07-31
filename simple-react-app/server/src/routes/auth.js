const express = require("express");
const authController = require("../controllers/authController");
const validate = require("../middleware/validate");
const { requireAuth } = require("../middleware/auth");
const { sensitiveActionLimiter } = require("../middleware/rateLimiters");
const {
  registerValidators,
  loginValidators,
  emailOnlyValidators,
  resetPasswordValidators,
} = require("../utils/validators");

const router = express.Router();

router.post("/register", sensitiveActionLimiter, registerValidators, validate, authController.register);
router.get("/verify-email/:token", authController.verifyEmail);
router.post(
  "/resend-verification",
  sensitiveActionLimiter,
  emailOnlyValidators,
  validate,
  authController.resendVerification
);

router.post("/login", sensitiveActionLimiter, loginValidators, validate, authController.login);
router.post("/refresh", authController.refresh);
router.post("/logout", authController.logout);

router.post(
  "/forgot-password",
  sensitiveActionLimiter,
  emailOnlyValidators,
  validate,
  authController.forgotPassword
);
router.post(
  "/reset-password/:token",
  sensitiveActionLimiter,
  resetPasswordValidators,
  validate,
  authController.resetPassword
);

router.get("/me", requireAuth, authController.me);

module.exports = router;
