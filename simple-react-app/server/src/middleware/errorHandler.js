const env = require("../config/env");

function notFoundHandler(req, res) {
  res.status(404).json({ message: "Not found" });
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  const statusCode = err.isOperational ? err.statusCode : 500;
  const message = err.isOperational ? err.message : "Something went wrong. Please try again.";

  if (!err.isOperational) {
    console.error(err);
  }

  res.status(statusCode).json({
    message,
    ...(env.nodeEnv === "development" && !err.isOperational ? { stack: err.stack } : {}),
  });
}

module.exports = { notFoundHandler, errorHandler };
