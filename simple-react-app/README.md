# Auth Demo

A complete authentication system: Express + MongoDB API, JWT access/refresh
tokens, email verification, password reset, and a React (Vite) frontend.

```
simple-react-app/
├── server/   Express API (Node, Mongoose, JWT)
└── client/   React frontend (Vite, react-router-dom)
```

## Features

- Registration with email verification (account can't log in until verified)
- Login with JWT access tokens + rotating httpOnly refresh token cookies
- Forgot / reset password via emailed one-time link
- Resend verification email
- Per-account lockout after repeated failed logins
- A protected `/dashboard` route and a working logout

## Quick start

You need Node 18+. MongoDB can be a real instance, or the bundled in-memory
option below - no separate install required either way.

**1. Start MongoDB** (pick one):

```bash
# Option A: a real MongoDB (local install, Atlas, or Docker) - just set
# MONGODB_URI in server/.env accordingly.

# Option B: no MongoDB installed? Use the bundled in-memory instance:
cd server
npm install
npm run dev:mongo
# prints "MONGO_READY mongodb://127.0.0.1:27117/" - leave this running
```

**2. Start the server:**

```bash
cd server
cp .env.example .env
# Generate a real secret: openssl rand -hex 64
# Paste it into JWT_ACCESS_SECRET in .env
# If using the in-memory Mongo above, set:
#   MONGODB_URI=mongodb://127.0.0.1:27117/auth_demo
npm install
npm run dev
```

Without SMTP configured, "sent" emails (verification links, reset links) are
logged to the server's console instead - copy the printed link into your
browser. To send real email, fill in `SMTP_HOST`/`SMTP_PORT`/`SMTP_USER`/`SMTP_PASS`
in `server/.env`.

**3. Start the client:**

```bash
cd client
cp .env.example .env
npm install
npm run dev
```

Open http://localhost:5173.

## Running the server tests

```bash
cd server
npm test
```

17 integration tests (Jest + Supertest + an in-memory MongoDB) cover the full
API: registration, email verification, login (including lockout), JWT
refresh rotation, logout, and the forgot/reset-password flow with session
invalidation. `requests.get`-equivalent network calls never leave the
process, so these run offline.

## API reference

All routes are prefixed with `/api/auth`.

| Method | Path                     | Auth        | Purpose                                  |
|--------|--------------------------|-------------|-------------------------------------------|
| POST   | `/register`              | -           | Create an account, sends verification email |
| GET    | `/verify-email/:token`   | -           | Verify email from the emailed link        |
| POST   | `/resend-verification`   | -           | Re-send the verification email            |
| POST   | `/login`                 | -           | Log in, returns access token + refresh cookie |
| POST   | `/refresh`               | cookie      | Rotate the refresh token, issue a new access token |
| POST   | `/logout`                | cookie      | Invalidate the current refresh session    |
| POST   | `/forgot-password`       | -           | Send a password reset email (if the account exists) |
| POST   | `/reset-password/:token` | -           | Set a new password, invalidates all sessions |
| GET    | `/me`                    | Bearer token | Current user's profile                   |

## Security decisions

These are the choices most relevant to reviewing this as a "production-style"
auth system, and the reasoning behind each:

- **Passwords**: hashed with bcrypt (12 rounds). Never logged or returned in
  any response (`select: false` in the schema, stripped again in `toJSON`).
- **Access tokens**: short-lived (15 min) JWTs, kept only in memory on the
  client (a React state variable, never `localStorage`) to limit what an XSS
  bug could steal.
- **Refresh tokens**: opaque random values (not JWTs), stored server-side
  only as a SHA-256 hash, in an httpOnly + `SameSite=Lax` cookie scoped to
  `/api/auth`. Every `/refresh` call rotates the token (the old one is
  deleted), so a stolen-and-replayed refresh token stops working the moment
  the legitimate client refreshes.
- **Email verification / password reset tokens**: same pattern as refresh
  tokens - random, single-use, stored only as a hash with an expiry (24h /
  1h respectively). A leaked database dump doesn't leak usable tokens.
- **Password reset invalidates all sessions**: resetting your password clears
  every stored refresh token, forcing re-login everywhere - standard
  practice for "I think someone else has access."
- **Account lockout**: 5 failed logins locks the account for 15 minutes,
  independent of IP-based rate limiting, to blunt credential-stuffing even
  from a distributed set of IPs.
- **Rate limiting**: a broad limiter on all of `/api/auth/*`, plus a tighter
  one on register/login/forgot-password/resend-verification specifically.
- **User enumeration**: login and forgot-password always return the same
  generic message regardless of whether the account exists, so neither can
  be used to test which emails are registered. Registration *does* reveal
  "email already registered" - a deliberate exception, since hiding it there
  mostly just harms legitimate UX while registration abuse is comparatively
  low-value to an attacker. Login *does* reveal "account locked" vs. "invalid
  credentials," a similar small, accepted trade-off (a locked-account
  response leaks that the account exists, but silently allowing unlimited
  guesses to look identical to a live password check would defeat the point
  of having lockout at all).
- **Password change invalidation**: access tokens carry an `iat` (issued-at)
  claim; if the account's password changed after a given token was issued,
  that token is rejected even if it hasn't expired yet.
- **Standard hardening**: `helmet` security headers, CORS locked to the
  configured `CLIENT_URL` with credentials, request bodies capped at 10kb,
  and `express-mongo-sanitize` to strip Mongo operator injection (`$gt`,
  etc.) from user input before it reaches a query.
- **Known accepted advisory**: `react-router-dom`'s current release has an
  open advisory (RSC-mode CSRF bypass). This app uses plain client-side
  routing with no React Server Components / framework-mode data routers, so
  that attack surface doesn't apply here; reviewed and accepted rather than
  pinned to an older, otherwise-less-patched release.

## Known limitation

`npm run dev:mongo` uses `mongodb-memory-server`, which downloads and runs a
real `mongod` binary in-process for local development/testing convenience -
data doesn't persist between restarts. Point `MONGODB_URI` at a real MongoDB
instance for anything beyond local development.
