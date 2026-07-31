# Software Design Analysis — express-login-demo

**Scope:** `server.js`, `db.js`, `routes/auth.js`, `schema.sql`, `package.json`, `.env.example` (122 lines of application code total).

**Caveat:** This is a single-endpoint demo app (`POST /api/auth/login`), not a multi-feature service. Several requested checks (microservices boundaries, God objects, circular dependencies) don't have enough surface area to manifest — this is noted explicitly below rather than manufacturing findings to fill the template.

---

## 1. Evaluation

### 1.1 Separation of concerns
Concerns are cleanly separated **between** files, but collapsed **within** `routes/auth.js`:

| File | Responsibility | Assessment |
|---|---|---|
| `server.js` | App bootstrap, middleware wiring, error handler, listen | Single responsibility, clean |
| `db.js` | `pg.Pool` construction/export | Single responsibility, clean |
| `routes/auth.js:27-88` | Validation-result handling + SQL query + password verification + JWT issuance + response shaping, all in one handler | Four concerns in one function (see 1.3) |

### 1.2 Architectural pattern
Not MVC (no models/controllers/views — API only), not layered (no service or repository layer), not microservices (single process). What exists is a **flat Express "routes + shared db handle"** pattern: `server.js` mounts a router, the router talks directly to `pool`. This is a reasonable starting point for a demo but has no layer to add a second data source, a second consumer of `login` logic, or unit tests that don't hit real SQL.

### 1.3 God objects / modules doing too much
No God object exists at this scale (largest file is 90 lines). The closest candidate is the `router.post('/login', ...)` handler in `routes/auth.js:27-88`, which does four distinct things inline:
1. Validation-result handling (27-34)
2. Data access — raw SQL (38-47)
3. Security logic — bcrypt compare + JWT signing (57-78)
4. Response shaping (30-33, 46, 54, 62, 66, 71, 80-87)

Not a defect today (one route, 60 lines), but there is no extraction point (no `userRepository.findByEmail`, no `authService.login`) for when a second route (e.g. `/register`, `/refresh`) needs the same DB-error-handling and response-shaping pattern — it will very likely be copy-pasted (see anti-pattern 3.1).

### 1.4 Dependency flow
```
server.js → routes/auth.js → db.js → pg (external)
```
Unidirectional, no circular dependencies. `db.js` has zero knowledge of `routes/`, and `routes/auth.js` has zero knowledge of `server.js`. This is correct and should be preserved as the app grows.

One **implicit** (not import-graph) coupling: `db.js:4` and `routes/auth.js:69` both read `process.env` directly, relying on `server.js:1` (`require('dotenv').config()`) having executed first. This works today because `require('./routes/auth')` on `server.js:3` happens after line 1, and CommonJS `require` is synchronous — but it's an ordering contract enforced by convention, not by the module graph. See finding 4.

### 1.5 Modularity rating: **5/10**

**Justification:**
- +: Clean, minimal top-level module boundaries (`server` / `db` / `routes`), no circular deps, no premature abstraction.
- −: Zero internal layering in `routes/auth.js` — SQL, auth logic, and HTTP response formatting are fused in one handler with no extraction seam.
- −: Repeated `res.status(x).json({ error: ... })` shape (6 occurrences) and the DB-query-try/catch pattern are not factored into reusable helpers, so the very next route added is likely to duplicate them.
- Scored at the midpoint because the app is too small for the layering gap to have caused actual harm yet — the deduction is for the *absence of a seam*, not for present-day damage.

---

## 2. Architecture diagram

```mermaid
flowchart TD
    subgraph Client
        C[HTTP Client]
    end

    subgraph "express-login-demo (single process)"
        S["server.js<br/>express.json() · error handler · listen()"]
        R["routes/auth.js<br/>POST /api/auth/login<br/>validation → SQL → bcrypt → JWT"]
        D["db.js<br/>pg.Pool singleton"]
    end

    subgraph External
        PG[(PostgreSQL<br/>users table)]
    end

    C -->|"POST /api/auth/login"| S
    S -->|mounts router at /api/auth| R
    R -->|"pool.query() — auth.js:40"| D
    D -->|SQL over TCP| PG
    R -->|"200 + JWT, or 4xx/5xx"| C

    ENV[".env → JWT_SECRET, DATABASE_URL"] -.->|"process.env<br/>(read at require-time / request-time)"| D
    ENV -.-> R
```

**Data flow (happy path):** Client → `server.js` (JSON body parse) → `routes/auth.js` validation middleware → `pool.query(SELECT ... WHERE email = $1)` → `db.js` → PostgreSQL → row returned → `bcrypt.compare` → `jwt.sign` → JSON response.

**External integrations:** PostgreSQL only (via `pg`). No cache, queue, email, or third-party API — so no fan-out or integration-boundary risk to diagram.

**Potential bottlenecks:**
- `bcrypt.compare` (`routes/auth.js:59`) is CPU-bound; it runs on libuv's threadpool, so a burst of concurrent logins competes for a small fixed thread pool (default 4) shared with all other Node I/O in the process. Not a bug, but a scaling limit worth knowing before load-testing.
- `db.js:3-5` constructs `Pool` with no explicit `max` — defaults to 10 connections. Fine for a demo; will silently queue queries under concurrent load once a real workload exists. **Unable to verify actual behavior under load** — would require a load test against a running instance.

---

## 3. Anti-patterns identified

### 3.1 Duplicated response-shaping (copy-paste risk, not yet copy-paste)
`res.status(N).json({ error: ... })` is repeated 6 times in `routes/auth.js` (lines 30-33, 46, 54, 62, 66, 71) with no shared helper. Low harm today; high risk that the next route (`/register`, `/refresh`) copies the whole handler including this pattern instead of extracting it.

**Severity: 3/10**

**Fix (drop-in, no behavior change):**
```js
// routes/auth.js — add near the top
const fail = (res, status, error, details) =>
  res.status(status).json(details ? { error, details } : { error });

// then, e.g. line 53-55:
if (!user) {
  return fail(res, 401, 'Invalid email or password');
}
```

### 3.2 Missing data-access abstraction
`routes/auth.js:40-43` embeds raw SQL directly in the HTTP handler:
```js
result = await pool.query(
  'SELECT id, email, name, password_hash FROM users WHERE email = $1',
  [email]
);
```
This couples the route layer directly to SQL text and the `pg` API. There is no `models/` or `repositories/` seam, so a second query (registration, password reset, profile fetch) has nowhere to go except "inline it again in another route file."

**Severity: 4/10** (real gap, but zero-cost today since only one query exists)

**Fix:**
```js
// db/users.js (new file)
const pool = require('../db');

async function findByEmail(email) {
  const { rows } = await pool.query(
    'SELECT id, email, name, password_hash FROM users WHERE email = $1',
    [email]
  );
  return rows[0] || null;
}

module.exports = { findByEmail };
```
```js
// routes/auth.js — replace lines 38-49
const { findByEmail } = require('../db/users');
...
let user;
try {
  user = await findByEmail(email);
} catch (err) {
  console.error('Database error during login:', err);
  return res.status(503).json({ error: 'Service temporarily unavailable. Please try again later.' });
}
if (!user) {
  return res.status(401).json({ error: 'Invalid email or password' });
}
```

### 3.3 Fail-slow config validation for `JWT_SECRET`
`routes/auth.js:69-72` checks `process.env.JWT_SECRET` **at request time**, inside the handler:
```js
if (!process.env.JWT_SECRET) {
  console.error('JWT_SECRET is not configured');
  return res.status(500).json({ error: 'Internal server error' });
}
```
This means a missing secret is only discovered by the first user who tries to log in in production, after `bcrypt.compare` has already run — rather than at process boot.

**Severity: 5/10** (correctness is fine; operability is not — this is exactly the kind of misconfiguration that should be a boot-time crash, not a runtime 500)

**Fix — fail fast at startup:**
```js
// server.js — after require('dotenv').config()
if (!process.env.JWT_SECRET) {
  console.error('FATAL: JWT_SECRET is not configured');
  process.exit(1);
}
```
Once this is added, `routes/auth.js:69-72` can be deleted — the invariant is now guaranteed at import time.

### 3.4 Implicit env-load-order coupling
`db.js:3-5` and `routes/auth.js:69` read `process.env.*` directly; both rely on `server.js:1`'s `dotenv.config()` having run first. This is correct today (CommonJS `require` is synchronous, so the order in `server.js` lines 1-3 guarantees it), but it is an **ordering contract, not an enforced dependency** — e.g., a future test file that does `require('./db')` without first requiring `dotenv` would get an unconfigured pool with no error.

**Severity: 2/10** (currently harmless; would only bite in a not-yet-existing test suite or alternate entry point)

**Fix (optional, only worth doing once a second entry point/test suite exists):** call `require('dotenv').config()` at the top of `db.js` itself, or inject the connection string as a parameter instead of reading `process.env` inside the module.

### 3.5 Spaghetti code / tight coupling between unrelated modules / circular dependencies
**Not present.** Dependency graph is a clean line (`server → routes → db → pg`), each file has one clear owner, and there's no evidence of two modules reaching into each other's internals.

### 3.6 God classes
**Not present** at current scope. Revisit `routes/auth.js:27-88` once a second route is added — if that route duplicates the DB-error-handling/response-shaping pattern verbatim, extract 3.1–3.2 before a third route lands.

---

## 4. Findings summary

| # | Finding | File:Line | Severity (1-10) | Status |
|---|---|---|---|---|
| 1 | Response-shape duplication, no helper | `routes/auth.js:30-71` | 3 | Fix above |
| 2 | No data-access abstraction (SQL inline in route) | `routes/auth.js:40-43` | 4 | Fix above |
| 3 | `JWT_SECRET` validated at request time, not boot time | `routes/auth.js:69-72` | 5 | Fix above |
| 4 | Implicit `dotenv` load-order dependency | `db.js:3-5`, `routes/auth.js:69` | 2 | Fix above (optional now) |
| 5 | `pg.Pool` has no explicit `max`/timeout config | `db.js:3-5` | 2 | Unable to verify impact without a load test; default `max: 10` may be too low/high depending on deployment target |
| 6 | No token-verification middleware to assess | N/A | — | Unable to verify — no protected routes exist in this codebase yet to prove or disprove correct JWT verification |

**Overall modularity: 5/10.** No structural anti-patterns (spaghetti, circular deps, God objects) exist at this scale; the gap is entirely the *absence of a layering seam* inside `routes/auth.js`, which costs nothing today but should be paid down (findings 1-2) before a second route is added.
