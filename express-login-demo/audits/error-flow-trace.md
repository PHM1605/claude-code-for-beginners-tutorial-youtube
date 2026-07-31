# Error Flow Trace — express-login-demo

**Scope:** `server.js`, `db.js`, `routes/auth.js`. Builds on `audits/error-handling-analysis.md` — this report traces each error end-to-end (origin → catch → transform → log → user → system state) rather than evaluating categories in isolation. Findings that were already identified there are restated briefly with a cross-reference rather than re-derived from scratch.

**Two of the five requested paths do not exist in this codebase**, confirmed by `grep -rn "require('fs')\|fetch(\|axios\|http.request\|https.request\|readFile\|writeFile" server.js db.js routes/auth.js` → no matches:
- **Third-party API timeout:** Not applicable. The only external dependency is PostgreSQL via `pg`, reached over the Postgres wire protocol, not an HTTP API — this is traced under Path 1. **Unable to verify beyond "not present"** — proof of a real third-party-API path would be a `fetch`/`axios`/`http(s).request` call with timeout configuration, none of which exist in this repo.
- **File system errors:** Not applicable. No `fs` module usage, no `express.static(...)`, no file-upload middleware (no `multer` in `package.json`). **Unable to verify beyond "not present"** — proof would be a `require('fs')` call or upload middleware, neither of which exist.

---

## Path 1 — Database connection failure

Two distinct origin points exist under this one label, handled completely differently:

### 1a. Failure during an active query
- **Origin:** `pool.query(...)` rejects — `routes/auth.js:40-43`
- **Caught:** `routes/auth.js:44` (`catch (err)`)
- **Transformed:** original `err` (which may contain connection strings, host/port, or driver internals) is discarded after logging; client gets a static string — `routes/auth.js:46`
- **Logged:** `console.error('Database error during login:', err)` — full error object, no request context (IP/path/timestamp) — `routes/auth.js:45`
- **User sees:** `503 { error: 'Service temporarily unavailable. Please try again later.' }`
- **System state:** Consistent. The query is a read (`SELECT`), so there is no partial-write risk regardless of where the failure occurs.

This sub-path is well-handled. Only gap: no request context in the log line (already noted in `audits/error-handling-analysis.md` finding #6).

### 1b. Idle-client fault (connection drop unrelated to any in-flight query)
- **Origin:** `pg.Pool`'s `'error'` event — an `EventEmitter` emission, not a promise rejection, so it is **structurally invisible** to the `try/catch` at `routes/auth.js:38-47`
- **Caught:** **Nowhere.** `db.js:1-7` never calls `pool.on('error', ...)`.
- **Transformed:** N/A — never reaches any handler.
- **Logged:** Nothing.
- **User sees:** Nothing directly — but per Node's `EventEmitter` contract, an `'error'` event with zero listeners throws and **terminates the process**. Every in-flight request across the entire server fails simultaneously, not just the one connection.
- **System state:** **Inconsistent by definition** — abrupt process death drops all in-flight requests with no response sent, regardless of what those requests were doing.

**Importance: 9/10** (same finding as `audits/error-handling-analysis.md` #1, restated here because the trace makes the blast radius explicit: this is not a per-request failure, it's a whole-process failure with no catch point anywhere in the call graph.)

**Remediation:**
```js
// db.js — add before module.exports
pool.on('error', (err) => {
  console.error('Unexpected error on idle PostgreSQL client:', err);
});
```

---

## Path 2 — Third-party API timeout

**Unable to verify / Not applicable.** No code path exists. See scope note above.

---

## Path 3 — Invalid user input

Two origin points, both well-behaved:

### 3a. Malformed JSON body
- **Origin:** `express.json()` body-parser throws synchronously during parsing — `server.js:7`
- **Caught:** Express routes body-parser errors to the next error-handling middleware automatically (this is one of the few cases where Express 4 *does* auto-forward) — arrives at `server.js:12`
- **Transformed:** `err.type === 'entity.parse.failed'` check → `{error: 'Malformed JSON in request body'}` — `server.js:13-14`
- **Logged:** **Not logged** — this branch returns before reaching `console.error` at `server.js:16`.
- **User sees:** `400 { error: 'Malformed JSON in request body' }`
- **System state:** Consistent — rejected before any route logic runs.

### 3b. Well-formed JSON, invalid field values (bad email format, short password)
- **Origin:** `loginValidationRules` middleware chain — `routes/auth.js:9-25`
- **Caught:** N/A (not an exception) — collected via `validationResult(req)` — `routes/auth.js:28`
- **Transformed:** express-validator's internal error objects mapped to `{field, message}` pairs — `routes/auth.js:32`
- **Logged:** **Not logged.**
- **User sees:** `400 { error: 'Validation failed', details: [{field, message}, ...] }` — clear and actionable.
- **System state:** Consistent — rejected before `pool.query` (`routes/auth.js:40`) is ever reached.

**Observation, not a defect:** both 3a and 3b are consistently unlogged, matching a coherent (if implicit) pattern across this codebase: *expected client-input errors (4xx) are never logged; only unexpected/server-side errors (5xx) are.* This is defensible — but it does mean there is zero log-based visibility into validation-failure volume (e.g., no way to notice a client-side bug flooding malformed requests, or a scripted attack probing the validator).

**Importance: 3/10**

---

## Path 4 — Authentication failure

Four origin points converge under this one label, with meaningfully different handling — this is the path most worth tracing carefully, since "authentication failure" is not actually a single code path in this codebase.

### 4a. No such user
- **Origin:** `result.rows[0]` is `undefined` — `routes/auth.js:49` — **not an exception**, a normal empty-result response from a valid query
- **Caught:** N/A — handled as plain control flow: `if (!user)` — `routes/auth.js:53`
- **Transformed:** N/A
- **Logged:** **Not logged.**
- **User sees:** `401 { error: 'Invalid email or password' }`
- **System state:** Consistent, read-only.

### 4b. Wrong password
- **Origin:** `bcrypt.compare(...)` resolves `false` — `routes/auth.js:59` — **not an exception**, a normal negative comparison result
- **Caught:** N/A — control flow: `if (!passwordMatches)` — `routes/auth.js:65`
- **Logged:** **Not logged.**
- **User sees:** `401 { error: 'Invalid email or password' }` — **identical message to 4a**, by design (comment at `routes/auth.js:51-52` explains this prevents user enumeration). Confirmed correct.
- **System state:** Consistent, read-only.

**4a and 4b combined — real gap:** neither produces any log line, anywhere. This means the server has **zero audit trail for failed login attempts** — no signal to detect credential stuffing or brute-force activity (same as `audits/error-handling-analysis.md` finding #6, restated here specifically because the trace shows it applies to *both* independent failure origins, not just one).

**Importance: 4/10**

### 4c. `bcrypt.compare()` throws (e.g., corrupted `password_hash` in the DB)
- **Origin:** `routes/auth.js:59`
- **Caught:** `routes/auth.js:60` (`catch (err)`)
- **Transformed:** discarded after logging, mapped to generic message — `routes/auth.js:62`
- **Logged:** `console.error('bcrypt error during login:', err)` — `routes/auth.js:61`
- **User sees:** `500 { error: 'Internal server error' }` — **not 401.** Correctly classified: a malformed stored hash is a server-side data problem, not a credential problem, even though it surfaces from the same `bcrypt.compare` call as 4b.
- **System state:** Consistent, read-only.

This distinction (4b vs 4c: same function call, two completely different failure classes routed to different status codes) is correctly handled and worth confirming as a strength, not a gap.

### 4d. `jwt.sign()` throws — **missing error boundary, on the success path**
- **Origin:** `routes/auth.js:74-78` — reached only *after* the user has correctly authenticated (password matched, `JWT_SECRET` present)
- **Caught:** **Nowhere.** No `try/catch` wraps this call, and — because `package.json:13` pins Express `^4.19.2` — the framework does not auto-forward a synchronous throw (or rejected promise) from inside an `async` route handler to `next(err)`.
- **Transformed:** N/A — never reaches any handler.
- **Logged:** Nothing.
- **User sees:** **Nothing.** The request hangs with no response ever sent. Depending on Node's default `--unhandled-rejections=throw` behavior (default since Node 15), the unobserved rejected promise can terminate the process — meaning a user who did everything correctly (right email, right password) is the one whose request triggers a whole-server failure, not a malicious or malformed request.
- **System state:** **Inconsistent** — if the process crashes mid-response, any other in-flight requests are dropped too.

**Importance: 8/10** (same finding as `audits/error-handling-analysis.md` #2 — restated here because the trace shows precisely *where* in the authentication-success path the missing boundary sits: it is the very last step, after all the validation and security checks have already succeeded.)

**Remediation:** wrap the handler so this and any future throw is forwarded correctly:
```js
// middleware/asyncHandler.js (new file)
const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};
module.exports = asyncHandler;
```
```js
// routes/auth.js:27 — wrap the existing handler, no internal restructure needed
const asyncHandler = require('../middleware/asyncHandler');
router.post('/login', loginValidationRules, asyncHandler(async (req, res) => {
  // ...existing body unchanged...
}));
```

### 4e. `JWT_SECRET` missing (adjacent to, not itself, an auth failure)
- **Origin:** `routes/auth.js:69` — a config check, occurring after successful credential verification
- **Caught:** N/A — plain `if` check
- **Logged:** `console.error('JWT_SECRET is not configured')` — `routes/auth.js:70`
- **User sees:** `500 { error: 'Internal server error' }` — a user with correct credentials gets a server error, not a 401. Correct classification (it *is* a server bug), but worth noting as a distinct branch in the trace: this is the one place a fully-successful authentication can still fail, and unlike 4d it *is* caught and logged.
- **System state:** Consistent.

---

## Path 5 — File system errors

**Unable to verify / Not applicable.** No code path exists. See scope note above.

---

## Error flow diagram

```mermaid
flowchart TD
    subgraph Origins["Error Origin Points"]
        O1["pool.query() rejects\nroutes/auth.js:40"]
        O2["pool 'error' event\n(idle client fault)\ndb.js — no listener"]
        O3["express.json() parse failure\nserver.js:7"]
        O4["express-validator rule failure\nroutes/auth.js:9-25"]
        O5["user not found\nroutes/auth.js:49"]
        O6["bcrypt.compare() throws\nroutes/auth.js:59"]
        O7["bcrypt.compare() → false\nroutes/auth.js:65"]
        O8["JWT_SECRET missing\nroutes/auth.js:69"]
        O9["jwt.sign() throws\nroutes/auth.js:74 — UNGUARDED"]
    end

    subgraph Transform["Transformation Layer"]
        T1["try/catch\nroutes/auth.js:38-47"]
        T2["try/catch\nroutes/auth.js:57-63"]
        T3["if-checks (control flow,\nnot exception handling)"]
        T4["Express body-parser\n(auto-forwarded)"]
        T5["validationResult()\nroutes/auth.js:28-34"]
        T6["NONE registered"]
        T7["NONE — Express 4 does not\nauto-forward async throws"]
    end

    subgraph Final["Final Handling Point"]
        F1["503 json\nroutes/auth.js:46"]
        F2["401 json\nroutes/auth.js:54,66"]
        F3["500 json\nroutes/auth.js:62,71"]
        F4["server.js:12-18\ncentralized handler → 400"]
        F5["400 json\nroutes/auth.js:30-33"]
        F6["NONE — process crash"]
        F7["NONE — hung request /\npossible process crash"]
    end

    O1 --> T1 --> F1
    O2 --> T6 --> F6
    O3 --> T4 --> F4
    O4 --> T5 --> F5
    O5 --> T3 --> F2
    O6 --> T2 --> F3
    O7 --> T3 --> F2
    O8 -->|"caught, logged"| F3
    O9 --> T7 --> F7

    style O2 fill:#e05555,color:#fff
    style O9 fill:#e05555,color:#fff
    style T6 fill:#e05555,color:#fff
    style T7 fill:#e05555,color:#fff
    style F6 fill:#e05555,color:#fff
    style F7 fill:#e05555,color:#fff
```

**Recovery mechanisms across all paths: none exist**, and — consistent with `audits/error-handling-analysis.md` §4 — that's appropriate for a stateless, read-only login endpoint (no retry/circuit-breaker/fallback is warranted) *except* for the two red-highlighted paths above, where "recovery" today means "the process manager restarts the crashed server," which is not a designed recovery mechanism, it's the absence of one.

---

## Anti-patterns

| Anti-pattern | Found? | Evidence |
|---|---|---|
| Swallowed exceptions (empty catch blocks) | **Not present** | Both `catch` blocks (`routes/auth.js:44, 60`) log and respond; neither is empty. Confirmed clean. |
| Errors used for flow control | **Not present** | "No user" and "wrong password" are handled via plain `if` checks on normal return values (`routes/auth.js:53, 65`), not by catching a thrown "not found" exception. Confirmed clean — this is the correct approach. |
| Inconsistent error formats | **Not present** | Every error response across both files uses the same `{ error: string }` shape, with one case adding an optional `details` array (`routes/auth.js:32`). Confirmed consistent. |
| Missing error boundaries | **Found** — two instances | (1) `db.js` — no `pool.on('error', ...)`. (2) `routes/auth.js:27` — async handler not wrapped, leaving `jwt.sign` at line 74 unguarded. See Path 1b and Path 4d above. |
| Generic catch-all hiding specific errors | **Not currently, but latent** | `server.js:12-18` is a last-resort catch-all, which is correct practice *today* — but it only ever sees two kinds of input (body-parser errors, or truly unexpected throws), since `routes/auth.js` never calls `next(err)`. The moment `asyncHandler` (recommended above) is added and errors start flowing through `next(err)`, this handler **will** become a generic-500-for-everything catch-all unless it's updated to read `err.statusCode`/`err.isOperational` first. Flagging this now so the two fixes land together. |

**Importance (generic catch-all becoming a real gap once wired up): 5/10** — preventive, not yet a live bug, but will become one as soon as Path 1b/4d are fixed without this companion change.

**Also missing — a process-level safety net.** Neither `server.js` nor any other file registers `process.on('unhandledRejection', ...)` or `process.on('uncaughtException', ...)`. This is a weaker, defense-in-depth fix compared to closing the two specific boundaries above (treating the symptom rather than the cause), so it's lower priority — but worth adding as a last-resort net once the specific fixes are in place, so an *unknown* future gap doesn't silently crash the process the same way.

**Importance: 3/10**

---

## Standardized error handling template

This materializes the fixes above into one consistent shape, so every future route follows the same pattern instead of each one inventing its own error handling (as `routes/auth.js` currently does across its 6 response sites).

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

```js
// middleware/asyncHandler.js
const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};
module.exports = asyncHandler;
```

```js
// db.js — close the idle-client boundary
const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

pool.on('error', (err) => {
  console.error('Unexpected error on idle PostgreSQL client:', err);
});

module.exports = pool;
```

```js
// server.js — replace lines 11-18: 404 handler + AppError-aware centralized handler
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
// Template usage — any future route follows this shape
const asyncHandler = require('../middleware/asyncHandler');
const AppError = require('../errors/AppError');

router.post('/example', validationRules, asyncHandler(async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    throw new AppError('Validation failed', 400, errors.array().map((e) => ({ field: e.path, message: e.msg })));
  }
  // ...business logic...
  // any thrown AppError → controlled status + message
  // any other thrown Error (bug, config issue) → logged, generic 500
  return res.status(200).json({ /* ... */ });
}));
```

This single template closes every boundary identified in this trace: `asyncHandler` fixes Path 4d, `pool.on('error', ...)` fixes Path 1b, and the `statusCode`/`isOperational`-aware centralized handler prevents the latent generic-catch-all anti-pattern from becoming real once errors start flowing through `next(err)`.

---

## Findings summary

| # | Finding | Path | File:Line | Importance (1-10) |
|---|---|---|---|---|
| 1 | No `pool.on('error', ...)` — idle-client fault has no catch point, crashes whole process | 1b | `db.js:1-7` | 9 |
| 2 | `jwt.sign()` unguarded on the auth-success path — Express 4 doesn't auto-forward async throws | 4d | `routes/auth.js:27,74-78` | 8 |
| 3 | Centralized handler will become a generic catch-all once `next(err)` starts being used, unless made `statusCode`-aware first | latent, all paths | `server.js:12-18` | 5 |
| 4 | Failed-login attempts (unknown user + wrong password) produce zero log signal | 4a, 4b | `routes/auth.js:53,65` | 4 |
| 5 | No process-level `unhandledRejection`/`uncaughtException` safety net (defense-in-depth, lower priority than #1/#2) | all | `server.js` (missing) | 3 |
| 6 | 4xx client-input errors consistently unlogged — coherent pattern, but zero visibility into validation-failure volume | 3a, 3b | `server.js:13-14`, `routes/auth.js:30-33` | 3 |
| 7 | No swallowed exceptions, no errors-as-control-flow, consistent `{error}` response shape | all | — | 1 (confirmation, no fix) |
| 8 | `bcrypt.compare()` throw (4c) vs `false` (4b) correctly routed to different status codes (500 vs 401) | 4c vs 4b | `routes/auth.js:59-66` | 1 (confirmation, no fix) |

**Overall:** the trace confirms the codebase has good hygiene where it *does* have a catch point (consistent formats, correct status-code selection, no flow-control-by-exception) — the entire risk surface is concentrated in exactly two missing boundaries (#1, #2), both of which sit outside any existing `try/catch` and both of which fail the *whole process*, not just the request in flight. Fix those two first; everything else in this report is either already-mitigated risk or a preventive note for when the two fixes land.
