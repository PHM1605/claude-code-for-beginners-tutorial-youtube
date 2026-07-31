# Code Duplication Analysis — express-login-demo

**Scope:** `server.js` (25 lines), `db.js` (7 lines), `routes/auth.js` (90 lines), plus `schema.sql`, `.env.example` for the data-duplication check — 122 lines of JS total.

**Methodology note:** No duplication-detection tool (e.g., `jscpd`) is installed in this repo — confirmed by absence from `package.json` devDependencies. All figures below come from exact `grep` matches (shown inline) plus manual structural comparison, not automated token-clone detection. A tool recommendation is included in §6.

---

## 1. Exact duplicates

### 1a. `res.status(500).json({ error: 'Internal server error' })` — 3 occurrences, 2 files
```
server.js:17:        return res.status(500).json({ error: 'Internal server error' });
routes/auth.js:62:   return res.status(500).json({ error: 'Internal server error' });
routes/auth.js:71:   return res.status(500).json({ error: 'Internal server error' });
```
Byte-for-byte identical statement, verified via `grep -n "Internal server error"`. Three independent call sites across two files — a change to this message requires editing all three in lockstep, with nothing enforcing that they stay in sync.

**Duplication:** 1 unique line × 3 occurrences = 2 redundant copies (66% of the 3 occurrences are copies of the first).

**Extraction method:** module-level constant + a `sendError` helper (see §5 utilities module).

**Importance: 4/10**

### 1b. `res.status(401).json({ error: 'Invalid email or password' })` — 2 occurrences, same file
```
routes/auth.js:54:   return res.status(401).json({ error: 'Invalid email or password' });
routes/auth.js:66:   return res.status(401).json({ error: 'Invalid email or password' });
```
This duplication is **deliberate**, not accidental — the comment at `routes/auth.js:51-52` explains both "user not found" and "wrong password" must return the identical message to prevent user enumeration. The duplication itself is correct *behavior*; the risk is purely maintenance-level: because the message is typed out twice, a future edit to one call site (e.g., someone "improving" the wording at line 54 only) would silently reintroduce the enumeration leak this code was written to prevent. Centralizing it removes that failure mode without changing behavior.

**Duplication:** 1 unique line × 2 occurrences = 1 redundant copy.

**Importance: 3/10** (low bug risk today, but the failure mode it protects against — accidental message drift reopening a security issue — is worth the five-minute fix)

---

## 2. Near duplicates

### 2a. Try/catch → log → error-response pattern (2 occurrences)
```js
// routes/auth.js:38-47
let result;
try {
  result = await pool.query(
    'SELECT id, email, name, password_hash FROM users WHERE email = $1',
    [email]
  );
} catch (err) {
  console.error('Database error during login:', err);
  return res.status(503).json({ error: 'Service temporarily unavailable. Please try again later.' });
}
```
```js
// routes/auth.js:57-63
let passwordMatches;
try {
  passwordMatches = await bcrypt.compare(password, user.password_hash);
} catch (err) {
  console.error('bcrypt error during login:', err);
  return res.status(500).json({ error: 'Internal server error' });
}
```
Shared skeleton: `let X; try { X = await fn(...); } catch (err) { console.error(msg, err); return res.status(N).json({ error: msg2 }); }`. Only the awaited call, log message, status code, and error text differ.

**Duplication percentage:** of the two blocks (9 lines + 6 lines = 15 total, excluding blank lines), roughly 5-6 lines of pure control-flow skeleton are shared per block → **~35-40% structural overlap** between the two blocks.

**Recommendation: do not extract yet.** This is exactly two occurrences — below the conventional "rule of three" for introducing an abstraction. A generic `tryAwait(fn, { logMsg, statusCode, errorMsg })` wrapper would save ~4 lines per call site today but would also hide the specific `err` variable from each catch body and add an indirection layer for a pattern that only repeats twice. Revisit if a third async-call-then-respond site is added (e.g., a `/register` route).

**Importance: 2/10**

### 2b. Validation-rule chains for `email` and `password` (2 occurrences, `routes/auth.js:10-24`)
```js
body('email').trim().notEmpty().withMessage('Email is required').bail().isEmail()...
body('password').notEmpty().withMessage('Password is required').bail().isLength({ min: 8 })...
```
Both chains follow `<presence check>.withMessage(...).bail().<specific rule>.withMessage(...)`. This is idiomatic `express-validator` usage — chains are *meant* to read this way per-field — not a DRY violation worth fighting. Extracting a "required field" helper would make the validator config less readable, not more, for only two fields.

**Importance: 1/10** (informational — flagging that this was checked and is not a real finding, not recommending action)

---

## 3. Structural duplicates

### 3a. `res.status(N).json({ error: ..., [details] })` shape — 8 occurrences, 2 files
```
server.js:14        400  'Malformed JSON in request body'
server.js:17        500  'Internal server error'
routes/auth.js:30-33 400  'Validation failed' + details
routes/auth.js:46   503  'Service temporarily unavailable. Please try again later.'
routes/auth.js:54   401  'Invalid email or password'
routes/auth.js:62   500  'Internal server error'
routes/auth.js:66   401  'Invalid email or password'
routes/auth.js:71   500  'Internal server error'
```
(The success response at `routes/auth.js:80-87` uses `res.status(200).json({...})` too but has an entirely different payload shape — a token + user object, not an `{error}` shape — so it's excluded from this count; it's not part of the same repeated pattern.)

Every error response in the application is built by hand-writing `res.status(N).json({ error: '...' })` at the call site — there is no shared response-shaping function anywhere in the codebase.

**Duplication percentage:** these 8 call sites total ~11 lines (7 single-line calls + the 4-line multi-line block at `routes/auth.js:30-33`) out of 122 total lines of application code → **≈ 9% of the entire codebase's lines are instances of this one repeated shape.** This is the single highest-value extraction target in the codebase.

**Extraction method:** a small shared function, not a class — this is a stateless formatting concern, not an object with identity or lifecycle.

**Refactoring effort: ~15-20 minutes** — mechanical replacement at 8 call sites across 2 files, no behavior change, low risk (see §5 for the utility module and before/after diffs).

**Importance: 5/10**

---

## 4. Data duplication

### 4a. Repeated string constants
Covered in full in §1 (`'Internal server error'` ×3, `'Invalid email or password'` ×2) — restating here specifically under the "repeated constants" lens the request asked for, since these are the concrete instances of that category. No new findings beyond §1.

### 4b. Schema duplication — column list duplicated between `schema.sql` and `routes/auth.js`
```sql
-- schema.sql:1-7
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  email VARCHAR(255) UNIQUE NOT NULL,
  name VARCHAR(255) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```
```js
// routes/auth.js:41
'SELECT id, email, name, password_hash FROM users WHERE email = $1'
```
The column set `id, email, name, password_hash` is defined once as the source of truth in `schema.sql`, then re-typed as a literal string in the query at `routes/auth.js:41`. Nothing keeps them in sync — renaming a column in the schema silently breaks the query with no compile-time signal, only a runtime SQL error. This is inherent to using raw SQL without a query builder/ORM, and for a **single query** in the whole codebase, introducing an ORM to solve it would be disproportionate — noting the gap, not recommending a framework change.

**Importance: 3/10**

**Remediation — proportionate fix (a named constant, not an ORM):**
```js
// repositories/userRepository.js (aligns with the repository extraction already
// recommended in audits/design-patterns-analysis.md §4.1 — same file, same change)
const USER_LOGIN_COLUMNS = 'id, email, name, password_hash';

async function findByEmail(email) {
  const { rows } = await pool.query(
    `SELECT ${USER_LOGIN_COLUMNS} FROM users WHERE email = $1`,
    [email]
  );
  return rows[0] || null;
}
```
This doesn't eliminate the schema/query duplication (that would require a schema-introspecting query builder), but it does concentrate the one place it needs to be updated to a single named constant instead of an inline string, and self-documents which columns the login path actually depends on.

### 4c. Configuration duplication — `PORT` default value
`server.js:20`: `const PORT = process.env.PORT || 3000;` vs. `.env.example:1`: `PORT=3000`. The literal `3000` appears in both the code fallback and the example env file. This is the conventional, expected pattern for `.env.example` files (documenting the default the code already falls back to) — not a DRY violation worth fixing.

**Importance: 1/10** (informational — checked, not a real finding)

---

## 5. Utilities module

Consolidates the two extraction-worthy findings (§1, §3a) into one small, drop-in module — the shared `{error}` response shape and the two literal message strings that get reused.

```js
// utils/http.js
const MESSAGES = {
  INVALID_CREDENTIALS: 'Invalid email or password',
  INTERNAL_SERVER_ERROR: 'Internal server error',
};

function sendError(res, statusCode, message, details) {
  const body = { error: message };
  if (details) body.details = details;
  return res.status(statusCode).json(body);
}

module.exports = { MESSAGES, sendError };
```

**`routes/auth.js` — before/after at the 6 affected call sites:**
```js
const { MESSAGES, sendError } = require('../utils/http');

// line 30-33
if (!errors.isEmpty()) {
  return sendError(res, 400, 'Validation failed', errors.array().map((e) => ({ field: e.path, message: e.msg })));
}

// line 46
return sendError(res, 503, 'Service temporarily unavailable. Please try again later.');

// line 54
return sendError(res, 401, MESSAGES.INVALID_CREDENTIALS);

// line 62
return sendError(res, 500, MESSAGES.INTERNAL_SERVER_ERROR);

// line 66
return sendError(res, 401, MESSAGES.INVALID_CREDENTIALS);

// line 71
return sendError(res, 500, MESSAGES.INTERNAL_SERVER_ERROR);
```

**`server.js` — before/after at the 2 affected call sites:**
```js
const { MESSAGES, sendError } = require('./utils/http');

// line 14
if (err.type === 'entity.parse.failed') {
  return sendError(res, 400, 'Malformed JSON in request body');
}
// line 17
return sendError(res, 500, MESSAGES.INTERNAL_SERVER_ERROR);
```

**Combined refactoring effort: ~20-25 minutes total** (§1 + §3a bundled — same underlying change, one PR): create `utils/http.js` (~5 min), update 6 call sites in `routes/auth.js` (~10 min), update 2 call sites in `server.js` (~5 min), smoke-test all 6 response paths (~5 min). Zero behavior change — every status code and message stays identical, only the construction is centralized.

---

## 6. Findings summary

| # | Finding | Occurrences | File:Line | Duplication % | Importance (1-10) |
|---|---|---|---|---|---|
| 1 | `'Internal server error'` / 500 response, exact duplicate | 3 | `server.js:17`, `routes/auth.js:62,71` | 2 of 3 redundant | 4 |
| 2 | `'Invalid email or password'` / 401 response, exact duplicate (deliberate) | 2 | `routes/auth.js:54,66` | 1 of 2 redundant | 3 |
| 3 | `res.status(N).json({error,...})` structural shape | 8 | `server.js:14,17`; `routes/auth.js:30-33,46,54,62,66,71` | ~9% of total codebase lines | 5 |
| 4 | try/catch-log-respond near-duplicate | 2 | `routes/auth.js:38-47,57-63` | ~35-40% block overlap | 2 (defer — below rule of three) |
| 5 | Validation-chain near-duplicate | 2 | `routes/auth.js:10-24` | N/A — idiomatic library usage | 1 (no action) |
| 6 | Schema column list duplicated in raw SQL query | 2 | `schema.sql:2-5`, `routes/auth.js:41` | N/A (cross-format) | 3 |
| 7 | `PORT` default duplicated in code + `.env.example` | 2 | `server.js:20`, `.env.example:1` | N/A — conventional | 1 (no action) |

**Overall: ~9% of the codebase's lines are directly attributable to one repeated pattern (§3), plus a handful of literal string duplicates (§1, §2) that ride along with it.** All of it is addressed by the single `utils/http.js` module in §5 — one file, ~20-25 minutes, no behavior change. Everything else checked (validation chains, try/catch pattern at only 2 occurrences, `.env.example` default) is either idiomatic and not worth fighting, or genuinely below the threshold where extraction pays for itself.

**Tooling recommendation:** since duplication here was found manually, consider adding `jscpd` for ongoing automated detection as the codebase grows past hand-inspectable size:
```json
// package.json — add to "scripts"
"check-duplication": "jscpd . --ignore \"node_modules/**\" --threshold 5"
```
(Requires `npm install --save-dev jscpd`.)
