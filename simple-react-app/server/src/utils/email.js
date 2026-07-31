const nodemailer = require("nodemailer");
const env = require("../config/env");

/**
 * Without SMTP credentials configured, emails are logged to the console
 * instead of sent, so the app is fully runnable/testable out of the box.
 * Set SMTP_HOST/PORT/USER/PASS in .env to send real email.
 */
function buildTransport() {
  if (!env.smtp.host) {
    return {
      async sendMail({ to, subject, text }) {
        console.log(`\n--- [dev email] to=${to} subject="${subject}" ---\n${text}\n---\n`);
      },
    };
  }

  return nodemailer.createTransport({
    host: env.smtp.host,
    port: env.smtp.port,
    secure: env.smtp.port === 465,
    auth: env.smtp.user ? { user: env.smtp.user, pass: env.smtp.pass } : undefined,
  });
}

const transport = buildTransport();

async function sendVerificationEmail(user, rawToken) {
  const link = `${env.clientUrl}/verify-email/${rawToken}`;
  await transport.sendMail({
    from: env.emailFrom,
    to: user.email,
    subject: "Verify your email address",
    text: `Hi ${user.name},\n\nVerify your email by visiting:\n${link}\n\nThis link expires in 24 hours.`,
  });
}

async function sendPasswordResetEmail(user, rawToken) {
  const link = `${env.clientUrl}/reset-password/${rawToken}`;
  await transport.sendMail({
    from: env.emailFrom,
    to: user.email,
    subject: "Reset your password",
    text: `Hi ${user.name},\n\nReset your password by visiting:\n${link}\n\nThis link expires in 1 hour. If you didn't request this, you can ignore this email.`,
  });
}

module.exports = { sendVerificationEmail, sendPasswordResetEmail };
