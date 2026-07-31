# Naming & Readability Analysis — express-login-demo

**Scope:** `server.js`, `db.js`, `routes/auth.js` (122 lines total), plus `schema.sql` for SQL-side naming.

**Headline:** this is a genuinely well-named codebase for its size — confirmed by direct inspection, not assumed. Most sections below report **compliance**, not violations. Where a real finding exists, it's narrow and cited precisely; padding this report with manufactured severity would misrepresent the code.

---

## 1. Naming conventions

### Variables — descriptive, not cryptic
Every variable of any lifetime reads clearly: `result`, `user`, `passwordMatches`, `errors`, `email`, `password`, `token`, `loginValidationRules`, `pool`, `app`, `authRoutes`, `PORT`. None of the `u`-for-`user`-style cryptic naming the prompt warns against appears anywhere. **Confirmed clean.**

One narrow exception worth noting, not fixing: `(e) => ({ field: e.path, message: e.msg })` at `routes/auth.js:32` uses a single-letter parameter `e` for an express-validator error object. In a one-line `.map()` callback whose entire scope is that expression, this is a common, low-risk idiom (the type is obvious from `errors.array()` two lines above) — different in kind from a single-letter name carrying meaning across a whole function body, which is what the `u`-vs-`user` example warns against. Noting it for completeness; not recommending a change.

**Importance: 1/10** (informational)

### Functions — verb-based, clear intent
**No named functions exist anywhere in this codebase** — confirmed via `grep -n "function "` across all three files, zero matches. Every piece of logic lives in an anonymous arrow function: the route handler (`routes/auth.js:27`), the error middleware (`server.js:12`), the `.map()` callback (`routes/auth.js:32`), and the `app.listen` callback (`server.js:21`). This means the "verb-based, clear intent" check has no named-function surface to evaluate against — it's a real gap, but a different one than "badly named functions": it's *zero named functions*.

**Concrete cost:** an anonymous handler produces an anonymous stack-trace frame. If `routes/auth.js:27`'s handler throws, a stack trace shows `at routes/auth.js:27:34`, not `at handleLogin (routes/auth.js:27:34)` — worse debuggability for free.

**Importance: 3/10**

**Remediation:**
```js
// routes/auth.js:27 — name the handler
router.post('/login', loginValidationRules, async function handleLogin(req, res) {
  // ...body unchanged...
});
```
```js
// server.js:12 — name the error handler (arity must stay 4 — see §4)
app.use(function handleError(err, req, res, next) {
  // ...body unchanged...
});
```

### Classes — noun-based, single responsibility
**Not applicable.** No `class` declarations exist anywhere in the codebase (confirmed in `audits/solid-principles-analysis.md` §3 via the same grep). Nothing to evaluate.

### Constants — UPPER_CASE consistency
`PORT` (`server.js:20`) is the only true scalar constant in the codebase and correctly uses `UPPER_CASE`. Environment variables (`DATABASE_URL`, `JWT_SECRET`, `PORT` in `.env.example`) correctly follow the universal `UPPER_SNAKE_CASE` env-var convention. `loginValidationRules` (`routes/auth.js:9`) is `const` but holds a complex config array, not a primitive value — `camelCase` is the correct convention here per standard JS style (UPPER_CASE is reserved for primitive, truly-fixed values); this is not a violation. **Confirmed clean.**

**Magic values not yet promoted to named constants** — two real instances:
1. `8` (minimum password length) appears **twice**, independently: as the actual rule at `routes/auth.js:23` (`isLength({ min: 8 })`) and again inside the human-readable message at `routes/auth.js:24` (`'Password must be at least 8 characters long'`). These are two hand-typed copies of the same fact with nothing keeping them in sync — changing the policy requires remembering to edit both.
2. `'24h'` (JWT expiry) at `routes/auth.js:77` — a policy value embedded directly in the token-signing call with no name describing what it represents.

**Importance: 3/10**

**Remediation:**
```js
// routes/auth.js — add near the top, after imports
const MIN_PASSWORD_LENGTH = 8;
const JWT_EXPIRY = '24h';

// line 23-24
.isLength({ min: MIN_PASSWORD_LENGTH })
.withMessage(`Password must be at least ${MIN_PASSWORD_LENGTH} characters long`)

// line 77
{ expiresIn: JWT_EXPIRY }
```
Note: HTTP status codes (`400, 401, 500, 503, 200`) are **not** flagged as magic numbers — they're universally recognized literals in web development, and extracting them to named constants (`HTTP_UNAUTHORIZED = 401`) in a codebase this size would be over-engineering for no readability gain.

### Private methods — underscore convention
**Not applicable.** No classes, no methods (only plain functions), so there is no private/public method boundary to name. Nothing to evaluate.

---

## 2. Naming consistency

### camelCase vs snake_case mixing
JS-side naming is consistently `camelCase` throughout: `loginValidationRules`, `passwordMatches`, `validationResult`, `authRoutes`. SQL-side naming is consistently `snake_case` throughout: `password_hash`, `created_at` (`schema.sql:2-6`) — this is the correct, expected convention for each language and is **not** a violation; SQL and JS are allowed to each follow their own idiom.

**One real, narrow crossover exists:** `user.password_hash` at `routes/auth.js:59` — because the query result row is used unmapped, the DB's `snake_case` column name flows directly into JS code as a property accessor, becoming the one `snake_case` identifier touched by otherwise-consistent `camelCase` JS. This is the same underlying gap as the missing DTO/mapping layer already flagged in `audits/design-patterns-analysis.md` §4.3 — restated here specifically as a naming-consistency finding, not a new issue.

**Importance: 2/10** (resolves as a side effect of the repository/DTO extraction already recommended elsewhere — not worth a standalone fix)

**Remediation (only worth doing alongside that extraction, not standalone):**
```js
// repositories/userRepository.js — map the DB row to a camelCase shape at the boundary
async function findByEmail(email) {
  const { rows } = await pool.query(
    'SELECT id, email, name, password_hash FROM users WHERE email = $1',
    [email]
  );
  const row = rows[0];
  if (!row) return null;
  return { id: row.id, email: row.email, name: row.name, passwordHash: row.password_hash };
}
```

### Abbreviation consistency
`req`, `res`, `err`, `next` are used consistently throughout both files, never spelled out (`request`/`response`) in one place and abbreviated in another. These are standard Express/Node idioms, not cryptic shorthand. **Confirmed clean.**

### Domain terminology usage
`login`, `user`, `password`, `email`, `token` — consistent vocabulary throughout; no synonym-drift (e.g., never switching between "user" and "account", or "login" and "signin" for the same concept). **Confirmed clean.**

### British vs American spelling
**Not applicable.** No words with British/American spelling variants (`authorize`/`authorise`, `color`/`colour`, etc.) appear anywhere in this codebase's identifiers, strings, or comments. Nothing to evaluate.

---

## 3. Code readability

### Self-documenting code
Confirmed strong: `loginValidationRules`, `passwordMatches`, `validationResult(req)`, `errors.isEmpty()` all read as plain English describing exactly what they do, with no need to open a definition to understand intent at the call site.

### Need for comments
Exactly **2 comments** exist in the entire codebase:
- `server.js:11` — explains *why* the fallback handler exists
- `routes/auth.js:51-52` — explains the *non-obvious security rationale* for returning an identical message on both "user not found" and "wrong password"

Both explain the **why**, not the **what** — exactly the calibration good practice recommends (a comment justified by a hidden constraint or rationale a reader couldn't infer from the code alone). Neither is redundant with what the code already says. **This is a genuine strength, not a gap** — flagging it as a positive finding rather than manufacturing a "needs more comments" complaint that isn't true.

**Importance: N/A** (confirmed clean)

### Magic numbers/strings
Covered in §1 (password-length `8` duplicated, `'24h'` unlabeled). No new findings here.

### Complex boolean expressions
Every conditional in the codebase is a single negation — `!errors.isEmpty()`, `!user`, `!passwordMatches`, `!process.env.JWT_SECRET`. Confirmed via the earlier complexity audit: **zero `&&`/`||` compound conditions exist anywhere.** **Confirmed clean — no violation.**

### Ternary operator abuse
**Zero ternary operators (`? :`) exist anywhere in the codebase** — confirmed via `grep -n "? .*:"`, no matches. The one `||` usage (`process.env.PORT || 3000`, `server.js:20`) is a standard default-value idiom, not a ternary, and is appropriately simple. **Confirmed clean — nothing to abuse.**

---

## 4. Function signatures

| Function | Params | Assessment |
|---|---|---|
| `(req, res) => {...}` — login handler, `routes/auth.js:27` | 2 | Fine |
| `(err, req, res, next) => {...}` — error middleware, `server.js:12` | 4 | **Exceeds the ">3 is a smell" guideline in raw count, but this is Express's mandated error-middleware signature** — Express distinguishes error-handling middleware from regular middleware specifically by checking `fn.length === 4`. Reducing this arity would break the framework's dispatch mechanism; this is a justified, framework-imposed exception, not a violation. |
| `(e) => ({...})` — validator-error mapper, `routes/auth.js:32` | 1 | Fine |
| `() => {...}` — `app.listen` callback, `server.js:21` | 0 | Fine |

**Boolean parameters:** none exist — no function in this codebase accepts a boolean flag argument. **Confirmed clean, no violation.**

**Optional parameter handling:** no user-defined function in the current codebase has optional parameters to evaluate (all are library calls or fixed-arity handlers). **Not applicable** — will become relevant once the service/repository functions recommended in `audits/design-patterns-analysis.md` §4.2 are introduced; those should document optional params with JSDoc at that time.

**Return type clarity:** codebase is untyped JS with no JSDoc return annotations. For the current anonymous handlers (which return Express `Response` objects via `res.json(...)`, not meaningful domain values), this isn't costly. **Forward-looking recommendation, not a current-code fix:** once `authService.login()` (proposed in prior audits) returns a structured `{ ok, status, error }` / `{ ok, token, user }` shape, that shape isn't obvious from the name alone and should carry a JSDoc block:
```js
/**
 * @returns {Promise<{ok: true, token: string, user: object} | {ok: false, status: number, error: string}>}
 */
async function login(email, password) { /* ... */ }
```

**Importance: N/A for current code (no violation); apply the JSDoc pattern above when the extraction from prior audits lands**

---

## 5. Naming convention guide

Codifying what this codebase already does well, plus the two fixes from §1, as a short reference for future additions:

```markdown
# express-login-demo naming conventions

## JavaScript identifiers
- Variables & functions: camelCase (`passwordMatches`, `findByEmail`)
- True scalar constants: UPPER_SNAKE_CASE (`PORT`, `MIN_PASSWORD_LENGTH`, `JWT_EXPIRY`)
- Config objects/arrays held in `const`: camelCase, NOT upper-case (`loginValidationRules`)
- Classes (if introduced): PascalCase nouns; instances: camelCase
- Express handler params: always `req, res` (and `next`, `err` when applicable) — never spelled out

## SQL / database
- Table and column names: snake_case (`password_hash`, `created_at`) — matches Postgres convention
- Map snake_case DB rows to camelCase JS objects at the repository boundary — never let a raw
  `row.snake_case_column` reference leak past the data-access layer into business logic or routes

## Constants worth naming, not inlining
- Any numeric/string literal referenced more than once, or that encodes a policy decision
  (password length, token TTL, retry counts) — give it a name even if it's currently used once,
  if a human-readable message describes the same value (see MIN_PASSWORD_LENGTH above)

## Functions
- Name every function that could plausibly appear in a stack trace, including Express handlers —
  use named function expressions (`async function handleLogin(req, res) {}`), not bare arrows,
  for anything registered as route/middleware

## Comments
- Only write a comment for a WHY a reader couldn't infer from the code (security rationale,
  a workaround, a non-obvious constraint) — never restate WHAT the next line does
```

---

## 6. Findings summary

| # | Finding | File:Line | Importance (1-10) |
|---|---|---|---|
| 1 | No named functions anywhere — all handlers anonymous, weaker stack traces | `routes/auth.js:27`, `server.js:12,21`, `routes/auth.js:32` | 3 |
| 2 | Password-length `8` duplicated between rule and message, `'24h'` JWT expiry unnamed | `routes/auth.js:23-24,77` | 3 |
| 3 | `user.password_hash` — one snake_case identifier crossing into otherwise-consistent camelCase JS | `routes/auth.js:59` | 2 |
| 4 | Single-letter `e` param in one-line map callback | `routes/auth.js:32` | 1 (informational, no action recommended) |
| 5 | Variable/function/constant naming, abbreviation consistency, domain terminology | whole codebase | N/A — confirmed clean |
| 6 | Comment density and quality (2 comments, both WHY not WHAT) | `server.js:11`, `routes/auth.js:51-52` | N/A — confirmed clean |
| 7 | No complex boolean expressions, no ternary operators anywhere | whole codebase | N/A — confirmed clean |
| 8 | No boolean parameters; only arity concern (`err,req,res,next`) is framework-mandated | `server.js:12` | N/A — justified exception, not a violation |

**Overall: this codebase reads cleanly.** The three real findings (#1-#3) are all small, independent, and cheap — none of them compound into a larger readability problem the way the complexity/duplication hotspot in `routes/auth.js` does in the earlier audits. Recommend picking them up opportunistically (e.g., alongside the repository/service extraction already recommended in prior reports) rather than as a dedicated pass.
