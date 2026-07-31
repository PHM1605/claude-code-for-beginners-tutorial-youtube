# Error Handling Review — express-login-demo

**Scope:** `server.js`, `db.js`, `routes/auth.js` (the only application code; 122 lines total). Express `^4.19.2` per `package.json:13` — this version matters directly for §3 below.

---

## 1. Error handling consistency

**Centralized handler exists but is bypassed by all business-logic errors.**

`server.js:12-18` is a correctly-positioned 4-arg Express error middleware (registered after routes, `server.js:9`):
```js
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Malformed JSON in request body' });
  }
  console.error('Unhandled error:', err);
  return res.status(500).json({ error: 'Internal server error' });
});
```
In practice it only ever receives two kinds of errors: body-parser's `entity.parse.failed` (thrown before routing) and genuine unexpected middleware throws. **Every error inside `routes/auth.js` is handled locally** and never calls `next(err)` — six separate `res.status(...).json(...)` call sites (`routes/auth.js:30-33, 46, 54, 62, 66, 71`) each independently decide status code and message. The centralized handler and the route's local handling are two disconnected error paths with no shared vocabulary.

**No custom error classes exist anywhere** (`grep -rn "extends Error\|class.*Error"` over application code returns nothing). Every error is either a raw caught `Error` from a library (`err` at `routes/auth.js:44, 60`) or a hand-built JSON literal — there is no `statusCode`/`isOperational` concept an error carries with it, so status-code selection is duplicated by hand at every throw site instead of being a property of the error itself.

**Importance: 7/10**

**Remediation — introduce a typed operational error + route errors through the existing centralized handler:**
```js
// errors/AppError.js
class AppError extends Error {
  constructor(message, statusCode, details) {
    super(message);
    this.statusCode = statusCode;
    this.details = details;
    this.isOperational = true; // expected, safe-to-show-user error
    Error.captureStackTrace(this, this.constructor);
  }
}
module.exports = AppError;
```
See §3 for the wrapper needed to actually get these into `next(err)`, and §5 for the updated centralized handler that consumes `statusCode`/`isOperational`.

---

## 2. Error categories

| Code | Used? | Location | Correct? |
|---|---|---|---|
| 400 (validation) | Yes | `routes/auth.js:30-33` (field validation), `server.js:14` (malformed JSON) | Correct — includes field-level `details` |
| 401 (auth) | Yes | `routes/auth.js:54` (no such user), `routes/auth.js:66` (wrong password) | **Correct and deliberately careful** — both return the identical `'Invalid email or password'` message (comment at `routes/auth.js:51-52` explains this is to prevent user enumeration). Worth calling out as a positive, not a gap. |
| 403 (authorization) | Not present | — | N/A — no role/permission-gated resource exists yet in this codebase to authorize against |
| 404 (not found) | **Missing as a JSON contract** | — | **Gap** — see below |
| 500 (server error) | Yes | `server.js:17`, `routes/auth.js:62`, `routes/auth.js:71` | Correct usage for true internal/config failures |
| 503 (service unavailable) | Yes | `routes/auth.js:46` | **Good choice** — signals "retry later" for a DB failure rather than a flat 500, which would incorrectly imply a code bug |
| 429 (rate limit) | Not present | — | **Gap** — see below |

**Gap 2a — no catch-all 404.** There is no middleware registered for unmatched routes. A request to e.g. `GET /api/auth/nonexistent` or any undefined path falls through to Express's default handler, which returns an HTML `Cannot GET /...` page — breaking the JSON-only contract every other endpoint in this API honors.

**Importance: 4/10**

**Remediation:**
```js
// server.js — insert after line 9 (app.use('/api/auth', authRoutes)), before the error handler
app.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});
```

**Gap 2b — no rate limiting (no 429 ever returned).** Already flagged in `audits/design-patterns-analysis.md` §3.3 as a missing Chain-of-Responsibility link; restating here specifically as a missing error category, since without it the API has no mechanism to ever emit a 429, meaning brute-force login attempts get no engineered friction or signal.

**Importance: 6/10** (same finding, not double-counted — implement once)

---

## 3. Async error handling

**Critical gap — Express 4 does not auto-forward async handler rejections, and one throw site is completely unguarded.**

`package.json:13` pins `"express": "^4.19.2"`. Unlike Express 5, Express 4 does **not** automatically catch a rejected promise or a synchronous throw from inside an `async` route handler and forward it to `next(err)`. Every `await` in `routes/auth.js` happens to be wrapped in its own local `try/catch` (`routes/auth.js:39-47` for the DB query, `routes/auth.js:58-63` for `bcrypt.compare`) — but **`jwt.sign(...)` at `routes/auth.js:74-78` is not inside any try/catch**:
```js
const token = jwt.sign(
  { sub: user.id, email: user.email },
  process.env.JWT_SECRET,
  { expiresIn: '24h' }
);
```
Called in its synchronous form (no callback argument), `jwt.sign` throws synchronously on a malformed payload/secret/options. If it throws here, the enclosing `async (req, res) => {...}` handler (`routes/auth.js:27`) returns a rejected promise that **nothing observes** — Express 4 doesn't await it. The request hangs with no response ever sent, and per Node's default `--unhandled-rejections=throw` behavior (default since Node 15), an unhandled rejection **terminates the process**. A single malformed-payload edge case in the token-signing call could crash the entire server, not just fail one request.

More broadly: there is no `asyncHandler`/`express-async-handler`-style wrapper anywhere in the codebase (confirmed — no such utility or dependency exists), so this same risk applies to *any* future code added inside this or any new async handler, not just the current `jwt.sign` call.

- **Callback error handling:** N/A — no Node-style `(err, data) => {}` callback APIs are used; `pg` and `bcrypt` are both called via `await`, and `jwt.sign` is called in its synchronous (non-callback) form.
- **Event emitter error handling:** See the `pool` finding below — this is the other half of the same category.

**Gap 3a — `pg.Pool` has no `'error'` listener.** `db.js:1-7` constructs and exports a `Pool` without attaching `pool.on('error', ...)`. `pg.Pool` is an `EventEmitter` that emits `'error'` for faults on **idle** clients in the pool (e.g., the backend terminates a connection, a network blip) — these are not tied to any in-flight query and thus can't be caught by the per-query `try/catch` at `routes/auth.js:39-47`. Per Node's `EventEmitter` semantics, an `'error'` event with no listener throws and crashes the process. This is a well-documented `node-postgres` gotcha and, combined with 3's `jwt.sign` gap, represents the two most concrete crash vectors in this codebase — both are independent of any specific request and can bring the whole server down on a transient condition.

**Importance: 9/10** (pool `'error'` listener — silent, unrelated-to-any-request process crash) and **8/10** (missing async wrapper / unguarded `jwt.sign`)

**Remediation:**
```js
// db.js — add before module.exports
pool.on('error', (err) => {
  console.error('Unexpected error on idle PostgreSQL client:', err);
});
```
```js
// middleware/asyncHandler.js (new file)
const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};
module.exports = asyncHandler;
```
```js
// routes/auth.js — wrap the handler (minimal diff: wrap the existing function, no internal restructure required)
const asyncHandler = require('../middleware/asyncHandler');
...
router.post('/login', loginValidationRules, asyncHandler(async (req, res) => {
  // ...existing body unchanged...
}));
```
This alone guarantees any future throw anywhere in the handler — including the unguarded `jwt.sign` call — reaches `next(err)` and the centralized handler in `server.js` instead of hanging the request or crashing the process.

---

## 4. Error recovery

For a single-endpoint login API, most classic recovery patterns are **not applicable** by design, not by omission — noting that explicitly rather than manufacturing findings:
- **Circuit breaker:** Not warranted — one downstream dependency (PostgreSQL), no evidence of cascading-failure risk across multiple services.
- **Retry mechanism:** Not warranted server-side — retrying an auth check with backoff is more appropriately a client concern; server-side retry on `pool.query` (`routes/auth.js:40`) would add complexity without a clear benefit here.
- **Fallback strategy:** Not applicable — login has no meaningful degraded mode; failing clearly with 503 (`routes/auth.js:46`) is the correct behavior.

**One cheap, concrete miss:** the 503 response at `routes/auth.js:46` doesn't set a `Retry-After` header, which is the standard way (RFC 7231 §7.1.3) to tell a well-behaved client how long to wait before retrying.

**Importance: 2/10**

**Remediation:**
```js
// routes/auth.js:46 — replace
return res.status(503).set('Retry-After', '30').json({ error: 'Service temporarily unavailable. Please try again later.' });
```

---

## 5. Error information

**Strength — no stack trace or internal detail ever reaches the client.** Every client-facing message across both files is a static, hand-written string (`'Invalid email or password'`, `'Internal server error'`, `'Malformed JSON in request body'`, `'Service temporarily unavailable. Please try again later.'`, plus the field-level validator messages at `routes/auth.js:9-25`). None of the `catch` blocks (`routes/auth.js:44, 60`, `server.js:12`) interpolate `err.message` or `err.stack` into a response. This is the correct, safe default and should be preserved through any refactor.

**Importance: 1/10** (confirmation, no action needed)

**Gap 5a — no dev/prod differentiation for debugging detail.** Because nothing is ever included, even local development gets zero in-response detail — a developer must go check server logs for every error, including trivial ones. Low-cost DX improvement, and safe to add since it only fires when `NODE_ENV !== 'production'`.

**Importance: 3/10**

**Gap 5b — logging lacks request context and there's no login audit trail.** `console.error('Database error during login:', err)` (`routes/auth.js:45`), `console.error('bcrypt error during login:', err)` (`routes/auth.js:61`), and `console.error('Unhandled error:', err)` (`server.js:16`) all log the raw error but never request context (IP, path, timestamp beyond `console.error`'s default, request ID) — and there is no logging at all on the success path or on `401` outcomes. For a login endpoint specifically, an audit trail of failed attempts (by IP, not by password) is the kind of signal that would matter for detecting brute-force activity, and it doesn't currently exist. Note: this is a genuine "nice to have" for a security-relevant endpoint, not a defect — flagging it, not treating it as broken.

**Importance: 4/10**

**Remediation — combined fix for 5a and 5b, layered into the centralized handler (also completes the AppError/asyncHandler wiring from §1 and §3):**
```js
// server.js — replace lines 11-18
app.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Malformed JSON in request body' });
  }

  const statusCode = err.statusCode || 500;
  const isOperational = err.isOperational === true;

  if (!isOperational) {
    console.error(new Date().toISOString(), req.method, req.path, 'Unhandled error:', err);
  }

  const body = { error: isOperational ? err.message : 'Internal server error' };
  if (err.details) body.details = err.details;
  if (process.env.NODE_ENV !== 'production' && !isOperational) {
    body.stack = err.stack;
  }
  return res.status(statusCode).json(body);
});
```
```js
// routes/auth.js — full handler rewritten against AppError + asyncHandler (drop-in replacement for lines 27-88)
const asyncHandler = require('../middleware/asyncHandler');
const AppError = require('../errors/AppError');

router.post('/login', loginValidationRules, asyncHandler(async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    throw new AppError('Validation failed', 400, errors.array().map((e) => ({ field: e.path, message: e.msg })));
  }

  const { email, password } = req.body;

  let result;
  try {
    result = await pool.query(
      'SELECT id, email, name, password_hash FROM users WHERE email = $1',
      [email]
    );
  } catch (err) {
    throw new AppError('Service temporarily unavailable. Please try again later.', 503);
  }

  const user = result.rows[0];
  if (!user) {
    throw new AppError('Invalid email or password', 401);
  }

  const passwordMatches = await bcrypt.compare(password, user.password_hash);
  if (!passwordMatches) {
    throw new AppError('Invalid email or password', 401);
  }

  if (!process.env.JWT_SECRET) {
    // Deliberately NOT an AppError: this is a misconfiguration bug, not a
    // user-facing condition, so it should be logged loudly and return a bare 500.
    throw new Error('JWT_SECRET is not configured');
  }

  const token = jwt.sign(
    { sub: user.id, email: user.email },
    process.env.JWT_SECRET,
    { expiresIn: '24h' }
  );

  return res.status(200).json({
    token,
    user: { id: user.id, email: user.email, name: user.name },
  });
}));
```
This one change: (a) routes every error through the existing centralized handler instead of six ad hoc `res.status().json()` call sites, (b) makes `jwt.sign` throwing safe (§3), (c) makes the missing-`JWT_SECRET` case get logged with context instead of a bare string (§5b), and (d) adds `NODE_ENV`-gated stack traces for genuine bugs without ever exposing them for expected `AppError`s.

---

## 6. Findings summary

| # | Finding | File:Line | Importance (1-10) |
|---|---|---|---|
| 1 | Pool has no `'error'` listener — idle-client fault crashes the whole process | `db.js:1-7` | 9 |
| 2 | Async handler unguarded — `jwt.sign` throw hangs request / crashes process (Express 4 doesn't auto-catch) | `routes/auth.js:27, 74-78` | 8 |
| 3 | No centralized error path for business logic — 6 ad hoc response sites instead of `next(err)` | `routes/auth.js:30-33,46,54,62,66,71` | 7 |
| 4 | No rate limiting — 429 category unreachable, no brute-force friction on login | `server.js:9` (insertion point) | 6 |
| 5 | No catch-all 404 — unmatched routes break the JSON-only contract | `server.js` (missing) | 4 |
| 6 | Login attempts (success + failure) not logged with context — no audit trail | `routes/auth.js:45,61`, `server.js:16` | 4 |
| 7 | No custom error class — status code chosen ad hoc at every throw site | Whole `routes/auth.js` | bundled with #3 |
| 8 | No `NODE_ENV`-gated stack traces for local debugging | `server.js:12-18` | 3 |
| 9 | 503 response missing `Retry-After` header | `routes/auth.js:46` | 2 |
| 10 | No stack trace / internal detail ever leaked to client | All response sites | 1 (confirmation, no fix) |
| 11 | 401 responses correctly identical for "no user" vs "wrong password" (anti-enumeration) | `routes/auth.js:51-54,66` | 1 (confirmation, no fix) |
| 12 | 403/circuit-breaker/retry/fallback | — | N/A — not applicable at current scope |

**Overall error-handling maturity: 5/10.** Message hygiene and status-code selection are genuinely good (correct 401/503 usage, no leakage, careful anti-enumeration behavior) — but two independent, well-understood crash vectors exist (#1, #2) that can take down the entire process on a transient condition unrelated to any single bad request. Fixing #1 and #2 is two small, isolated edits (`db.js` + one wrapper import) and should happen before anything else in this report; #3's `AppError`/centralized-handler refactor then subsumes #6 and #7 as a side effect.
