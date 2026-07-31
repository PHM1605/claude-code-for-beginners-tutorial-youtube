const { body, param } = require("express-validator");

const emailField = body("email")
  .trim()
  .customSanitizer((value) => (typeof value === "string" ? value.toLowerCase() : value))
  .isEmail()
  .withMessage("A valid email is required.");

const passwordField = (fieldPath) =>
  body(fieldPath)
    .isLength({ min: 8 })
    .withMessage("Password must be at least 8 characters.")
    .matches(/[a-z]/)
    .withMessage("Password must include a lowercase letter.")
    .matches(/[A-Z]/)
    .withMessage("Password must include an uppercase letter.")
    .matches(/[0-9]/)
    .withMessage("Password must include a number.");

const registerValidators = [
  body("name").trim().notEmpty().withMessage("Name is required.").isLength({ max: 100 }),
  emailField,
  passwordField("password"),
];

const loginValidators = [emailField, body("password").notEmpty().withMessage("Password is required.")];

const emailOnlyValidators = [emailField];

const resetPasswordValidators = [
  param("token").notEmpty().withMessage("Reset token is required."),
  passwordField("password"),
];

module.exports = {
  registerValidators,
  loginValidators,
  emailOnlyValidators,
  resetPasswordValidators,
};
