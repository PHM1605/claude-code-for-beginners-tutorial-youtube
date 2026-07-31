# Design Pattern Usage Analysis — express-login-demo

**Scope:** `server.js`, `db.js`, `routes/auth.js` (the only application code; 122 lines total).

**Caveat:** This is a single-endpoint demo (`POST /api/auth/login`). Several requested categories (Factory, Builder, Adapter for third parties beyond libs, Proxy, Strategy, Observer, Command, DTO, Domain Model) have **no code to evaluate** because the app has no use case that would call for them yet. Those are marked `Not present / Not applicable` rather than padded with speculative findings, per the instruction not to invent context.

---

## 1. Creational Patterns

### 1.1 Singleton — `db.js:1-7`
```js
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
module.exports = pool;
```
**Found. Correctly implemented.** Node's `require` cache means every `require('../db')` (used at `routes/auth.js:5`) resolves to the exact same `Pool` instance — this is the idiomatic Node.js singleton (module-cache singleton), not a class with `getInstance()`, which would be unnecessary ceremony here. Appropriate: a connection pool is explicitly designed to be shared process-wide.

- **Appropriate for use case:** Yes.
- **Implemented correctly:** Yes.
- **Simpler solution possible:** No — this already is the simplest correct form.

**Importance: 1/10** (informational confirmation, no action needed)

**Gap — no logger singleton:** There is no equivalent shared logger; `console.error` is called ad hoc at `server.js:16`, `routes/auth.js:45`, `routes/auth.js:61`, `routes/auth.js:70`. Not wrong at this scale, but if structured logging (request IDs, log levels, JSON output) is ever needed, there's no seam — every call site would need editing individually.

**Importance: 3/10**

**Remediation (optional, only worth doing once log volume/structure matters):**
```js
// logger.js
module.exports = {
  error: (...args) => console.error(new Date().toISOString(), ...args),
};
```
Then `const logger = require('../logger')` replacing `console.error` call sites.

### 1.2 Factory pattern
**Not present.** No functions abstract varying object construction (e.g., no `createUser()`, no `createErrorResponse(type)` factory). The JWT payload at `routes/auth.js:75` and query params at `routes/auth.js:41-42` are simple literals — there's no branching construction logic that would justify a factory.

- **Appropriate/needed:** No — nothing in this codebase constructs objects with enough variation to warrant one.

**Importance: N/A**

### 1.3 Builder pattern
**Not present**, and not needed. The one candidate — express-validator's fluent chain at `routes/auth.js:10-24` (`body('email').trim().notEmpty()...`) — **is** a builder-style fluent API, but it's the third-party library's pattern, not custom code in this repo. There's no multi-step object assembly in application code that would call for a custom builder.

**Importance: N/A**

---

## 2. Structural Patterns

### 2.1 Adapter pattern (third-party integrations)
**Not present.** `routes/auth.js` calls `pool.query()` (line 40), `bcrypt.compare()` (line 59), and `jwt.sign()` (line 74) directly against their native library APIs — there is no wrapping layer between the route handler and any of the three third-party libraries (`pg`, `bcrypt`, `jsonwebtoken`).

- **Appropriate:** At one call site each, a dedicated adapter would be over-engineering today.
- **Missing-pattern risk:** If `bcrypt` were ever swapped for `argon2`, or `jsonwebtoken` for another signer, the change touches `routes/auth.js` directly rather than an isolated seam. This is the same underlying gap as the missing Repository/Service layer (§4).

**Importance: 4/10** (bundled with the Service Layer recommendation below — see §4.2, don't fix in isolation)

### 2.2 Facade pattern
**Not present.** `db.js` re-exports the raw `pg.Pool` instance with zero simplification of its interface — it is a shared instance holder, not a facade. No facade is currently needed since there is only one external system (PostgreSQL) and one query.

**Importance: N/A**

### 2.3 Decorator pattern (middleware)
**Not present as a custom pattern.** Express's middleware registration (`app.use(express.json())` at `server.js:7`, `app.use('/api/auth', authRoutes)` at `server.js:9`) is structurally closer to **Chain of Responsibility** (each middleware decides whether to call `next()`) than to Decorator (wrapping an object to add behavior while preserving its interface). See §3.3 for the correct classification and evaluation — listing it there to avoid double-counting the same code under two pattern names.

**Importance: N/A** (reclassified, evaluated under 3.3)

### 2.4 Proxy pattern (caching, lazy loading)
**Not present.** No caching layer exists in front of `pool.query()` (`routes/auth.js:40`), and none is obviously warranted — the query is an indexed unique-key lookup (`email` is `UNIQUE NOT NULL` per `schema.sql:3`), not an expensive or repeatedly-fetched resource.

- **Appropriate to add now:** No — would be premature optimization with no evidence of need. **Unable to verify** whether login volume justifies caching; would require production traffic/latency data this repo doesn't contain.

**Importance: N/A**

---

## 3. Behavioral Patterns

### 3.1 Strategy pattern (payment processing, auth method)
**Not present.** Only one authentication method exists (email + password). A Strategy pattern (pluggable `AuthStrategy` interface for password/OAuth/API-key) would be speculative — there is no second strategy to abstract over yet, and introducing the interface now would be YAGNI.

- **Recommendation:** Do not add. Revisit only if/when a second auth method (OAuth, magic link, API key) is actually added — at that point, extract the interface these two strategies share.

**Importance: N/A**

### 3.2 Observer pattern (event handling)
**Not present.** No `EventEmitter` usage, no pub/sub, no `app.on(...)` custom events in application code. Nothing in this app (a single synchronous request/response flow) has a one-to-many notification need.

**Importance: N/A**

### 3.3 Chain of Responsibility (middleware chain)
**Found. Correctly implemented**, via Express's built-in middleware mechanism:
1. `server.js:7` — `express.json()` body parser
2. `server.js:9` — router mounted at `/api/auth`
3. `routes/auth.js:27` — `loginValidationRules` array runs as ordered middleware before the handler
4. `server.js:12-18` — 4-arg error-handling middleware, correctly registered *after* the routes (required by Express for it to catch downstream errors)

Each link either handles the request or passes it on (`next()`), exactly matching the pattern. Registration order is correct and load-bearing (the error handler at `server.js:12` would silently not fire if placed before line 9).

- **Appropriate:** Yes — this is the standard, correct way to compose request handling in Express.
- **Implemented correctly:** Yes.
- **Simpler solution:** No — this is already the minimal idiomatic form.

**Importance: 1/10** (informational confirmation)

**Enhancement worth flagging (fits *this* pattern, not a new one):** There is no rate-limiting link in the chain. Login endpoints are a standard brute-force/credential-stuffing target, and the fix is naturally "add one more middleware to the existing correctly-used chain," not a new pattern.

**Importance: 6/10** (security-adjacent, cheap to add, fits the existing architecture with zero redesign)

**Remediation:**
```js
// server.js — add before mounting authRoutes
const rateLimit = require('express-rate-limit'); // new dependency
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 20 });
app.use('/api/auth/login', loginLimiter);
app.use('/api/auth', authRoutes);
```

### 3.4 Command pattern (task queuing)
**Not present**, and not applicable — there is no job/task queue, no deferred or undoable operations in this codebase.

**Importance: N/A**

---

## 4. Domain Patterns

### 4.1 Repository pattern (data access)
**Not present.** Raw SQL is embedded directly in the route handler:
```js
// routes/auth.js:40-43
result = await pool.query(
  'SELECT id, email, name, password_hash FROM users WHERE email = $1',
  [email]
);
```
There is no `repositories/` or `models/` module — the HTTP layer is coupled directly to SQL text and the `pg` result-shape (`result.rows[0]`, line 49).

- **Appropriate:** For one query, arguable either way. **Missing-pattern cost:** the moment a second query is needed (registration, password reset, profile fetch), it has nowhere to go except "inline it again in another route file," and any schema/column change requires grepping route handlers instead of one repository file.

**Importance: 5/10**

**Remediation:**
```js
// repositories/userRepository.js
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

### 4.2 Service layer pattern
**Not present.** Business/security logic — password verification (`routes/auth.js:57-63`), JWT issuance (`routes/auth.js:69-78`) — lives directly inside the route handler alongside HTTP concerns (status codes, JSON shaping). There is no `services/authService.js` separating "what login means" from "how it's exposed over HTTP."

- **Appropriate:** For a single route, defensible. **Missing-pattern cost:** this logic cannot be reused (e.g., by a CLI script, a test, or a future `/refresh` route) without either duplicating it or importing the Express route module itself, which is the wrong dependency direction.

**Importance: 5/10** (same underlying gap as 4.1 and 2.1 — fix together, not as three separate changes)

**Remediation — combined with 4.1 and 2.1, since all three are one refactor:**
```js
// services/authService.js
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { findByEmail } = require('../repositories/userRepository');

async function login(email, password) {
  const user = await findByEmail(email);
  if (!user) return { ok: false, status: 401, error: 'Invalid email or password' };

  const passwordMatches = await bcrypt.compare(password, user.password_hash);
  if (!passwordMatches) return { ok: false, status: 401, error: 'Invalid email or password' };

  const token = jwt.sign(
    { sub: user.id, email: user.email },
    process.env.JWT_SECRET,
    { expiresIn: '24h' }
  );
  return {
    ok: true,
    token,
    user: { id: user.id, email: user.email, name: user.name },
  };
}

module.exports = { login };
```
```js
// routes/auth.js — handler becomes a thin controller
const { login } = require('../services/authService');
...
router.post('/login', loginValidationRules, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({
      error: 'Validation failed',
      details: errors.array().map((e) => ({ field: e.path, message: e.msg })),
    });
  }

  const { email, password } = req.body;
  let result;
  try {
    result = await login(email, password);
  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }

  if (!result.ok) {
    return res.status(result.status).json({ error: result.error });
  }
  return res.status(200).json({ token: result.token, user: result.user });
});
```
Note: this example assumes `JWT_SECRET` is validated once at boot (see the separate architecture audit, `audits/architecture-analysis.md` finding 3), removing the need for the request-time check that was at `routes/auth.js:69-72`.

### 4.3 DTO / Value objects
**Not present.** The public user shape `{ id, email, name }` is constructed inline at `routes/auth.js:82-86` rather than via a named, reusable projection. Low cost today (used once); would duplicate the moment a second endpoint returns user data.

**Importance: 2/10**

**Remediation (only worth doing alongside 4.2, not standalone):**
```js
// inside services/authService.js or a shared dtos.js
const toPublicUser = (user) => ({ id: user.id, email: user.email, name: user.name });
```

### 4.4 Domain model pattern
**Not present** — `user` is a raw DB row (`result.rows[0]`, `routes/auth.js:49`) passed around as a plain object, with `password_hash` accessed directly (`routes/auth.js:59`) rather than through a `User` model method like `user.verifyPassword(password)`. This is an anemic-data style, but for a single stateless read-then-verify operation it is not clearly wrong — introducing a `User` class now would add a layer with no behavior beyond what `passwordService`/`authService` would already own.

**Importance: 2/10**

---

## 5. Findings summary

| # | Pattern | Status | File:Line | Importance (1-10) |
|---|---|---|---|---|
| 1 | Singleton — DB pool | Present, correct | `db.js:1-7` | 1 (confirmation) |
| 2 | Singleton — logger | Missing | N/A (ad hoc `console.error` at `server.js:16`, `routes/auth.js:45,61,70`) | 3 |
| 3 | Factory | Not applicable | — | N/A |
| 4 | Builder | Not applicable (library-only) | `routes/auth.js:10-24` | N/A |
| 5 | Adapter (pg/bcrypt/jsonwebtoken) | Missing | `routes/auth.js:40,59,74` | 4 (fix with #7) |
| 6 | Facade | Not applicable | — | N/A |
| 7 | Decorator (middleware) | Reclassified — see Chain of Responsibility | `server.js:7,9` | N/A |
| 8 | Proxy (caching) | Not applicable / unproven need | — | N/A |
| 9 | Strategy (auth method) | Not applicable (single method) | — | N/A |
| 10 | Observer | Not applicable | — | N/A |
| 11 | Chain of Responsibility (middleware) | Present, correct | `server.js:7-18`, `routes/auth.js:27` | 1 (confirmation) |
| 12 | Chain of Responsibility — missing rate-limit link | Missing | `server.js:9` (insertion point) | 6 |
| 13 | Command | Not applicable | — | N/A |
| 14 | Repository | Missing | `routes/auth.js:40-43` | 5 (fix with #7, #15) |
| 15 | Service layer | Missing | `routes/auth.js:57-78` | 5 (fix with #6, #14) |
| 16 | DTO / value object | Missing | `routes/auth.js:82-86` | 2 |
| 17 | Domain model | Missing (anemic), acceptable at scale | `routes/auth.js:49,59` | 2 |

**Overall:** The two patterns actually in use — the module-cache Singleton for the DB pool and Express's Chain of Responsibility for middleware — are both textbook-correct and need no changes. The rest of the "missing" findings (#5, #14, #15, #16) are one coherent gap, not four independent ones: there is no layering seam between HTTP and business/data logic. Recommend addressing #5 + #14 + #15 + #16 as a single refactor (shown combined in §4.2) rather than four separate patches, and treat #12 (rate limiting) as the one standalone, higher-priority item since it's security-relevant and independent of the layering work.
