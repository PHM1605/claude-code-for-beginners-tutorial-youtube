const { validationResult } = require("express-validator");
const AppError = require("../utils/AppError");

/** Runs after express-validator check(...) chains; 400s with the first validation error. */
function validate(req, res, next) {
  const errors = validationResult(req);
  if (errors.isEmpty()) return next();
  throw new AppError(400, errors.array({ onlyFirstError: true })[0].msg);
}

module.exports = validate;
