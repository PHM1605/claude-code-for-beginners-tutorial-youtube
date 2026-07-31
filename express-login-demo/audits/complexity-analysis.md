# Code Complexity Analysis — express-login-demo

**Scope:** `server.js` (25 lines), `db.js` (7 lines), `routes/auth.js` (90 lines) — 122 lines total, verified via `wc -l`. `grep -n "switch\|for (\|for(\|while (\|while(\|class \|function \*"` across all three files returns **zero matches** — no loops, no switch statements, no classes, no generator/recursive functions exist anywhere in this codebase, confirmed by tooling, not assumption. No `.eslintrc*` and no `eslint` devDependency exist either — these metrics are computed manually below since nothing in the repo currently measures them automatically.

There is exactly **one function of any real size** in the entire codebase: the `router.post('/login', ...)` handler at `routes/auth.js:27-88`. Every metric below is anchored to it; the other two files (`server.js`, `db.js`) are wiring/config with no branching worth measuring.

---

## 1. Cyclomatic complexity

**Formula used:** McCabe's M = decision points + 1, counting each `if`, `catch`, `&&`/`||`, and `case` as a decision point (standard ESLint `complexity` rule methodology).

### `routes/auth.js:27-88` — the login handler
Decision points, counted in order:
| Line | Construct |
|---|---|
| 29 | `if (!errors.isEmpty())` |
| 44 | `catch (err)` (DB query) |
| 53 | `if (!user)` |
| 60 | `catch (err)` (bcrypt) |
| 65 | `if (!passwordMatches)` |
| 69 | `if (!process.env.JWT_SECRET)` |

**6 decision points → Cyclomatic Complexity = 7.**

**This is below the 10-threshold the review asked to flag** — stating this plainly rather than manufacturing a violation: **no function in this codebase exceeds cyclomatic complexity 10.** CC 7 is a real number worth recording (see §3 for why it still correlates with a real LOC/coupling finding), but it is not, on its own, a violation of the stated threshold.

**Nested if/else depth:** All 4 `if` statements (lines 29, 53, 65, 69) sit at the **same nesting level** — sequential early-return guard clauses inside the top-level function body, none nested inside another `if`/`else` block. **Max nesting depth = 1** (only the function body itself). This is a genuine strength: the handler uses flat guard clauses rather than a pyramid of nested conditionals, which keeps the CC number from translating into the reading difficulty it would if the same 6 branches were nested inside each other.

**Switch statement complexity:** No `switch` statements exist anywhere in the codebase (confirmed via grep). N/A.

**Importance: N/A** (confirmed clean — no fix needed; recorded for the record since the threshold check was explicitly requested)

---

## 2. Cognitive complexity

**Formula used:** SonarSource's cognitive complexity model — unlike cyclomatic complexity, this model adds a nesting-depth penalty for each level a construct is nested inside another, and does *not* penalize flat sequential guard clauses as heavily.

Since every branch in `routes/auth.js:27-88` is flat (§1), each of the 6 decision points (4 `if` + 2 `catch`) contributes its base +1 with **no nesting multiplier**:

**Cognitive Complexity ≈ 6** — comfortably under SonarQube's default warning threshold of 15.

- **Nested loops and conditions:** None exist (no loops at all in the codebase; no `if` nested inside another `if`). N/A.
- **Recursive calls:** None exist anywhere in the codebase (confirmed via grep for `function *` / self-referential calls — no matches). N/A.
- **Mixed levels of abstraction:** **This is the real finding in this section**, and it doesn't show up in either complexity number because it's not a branching problem — it's a concern-mixing problem. Within the same flat 60-line function, the code moves between four different levels of abstraction with no separation:
  - HTTP-response shaping (`routes/auth.js:30-33, 80-87`)
  - Raw SQL text (`routes/auth.js:41-42`)
  - Password-hashing library call (`routes/auth.js:59`)
  - Token-signing configuration, including the literal `{ expiresIn: '24h' }` policy value (`routes/auth.js:74-78`)

  A reader has to context-switch between "what HTTP status do we return" and "what does this SQL string select" and "what are bcrypt's argument semantics" and "what claims go in this JWT" all within one linear read, with nothing signaling where one concern ends and the next begins beyond blank lines. This is the same underlying issue flagged as an SRP violation in `audits/solid-principles-analysis.md` §1 — restated here specifically because it's the actual source of this function's *readability* cost, which neither complexity number captures on its own.

**Importance: 5/10**

---

## 3. Lines of code metrics

| Metric | Threshold | Actual | Verdict |
|---|---|---|---|
| Function length | > 50 lines | `routes/auth.js:27-88` = **62 lines** | **Exceeds threshold** |
| File length | > 300 lines | `routes/auth.js` = 90, `server.js` = 25, `db.js` = 7 | Compliant — all files far under |
| Class length | > 500 lines | No classes exist anywhere in this codebase | N/A |

**Finding — the login handler exceeds the 50-line function threshold.** `routes/auth.js:27-88` (the full `router.post(...)` statement, opening line through closing `});`) spans 62 lines. This is the one LOC-metric violation in the codebase, and it's the concrete, measurable symptom of the abstraction-mixing described in §2: the function is long specifically *because* it's doing validation-response-handling, data access, password verification, and token issuance sequentially in one place, not because any individual piece of logic is inherently long.

**Importance: 4/10**

**Refactoring recommendation — split by concern, not by line count.** This is the same extraction already recommended in `audits/design-patterns-analysis.md` §4.2 and `audits/solid-principles-analysis.md` §1/§5; presented here with the complexity numbers before/after to make the size/complexity payoff concrete:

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
```js
// services/authService.js — CC = 3 (2 ifs + base 1), 22 lines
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
  return { ok: true, token, user: { id: user.id, email: user.email, name: user.name } };
}
module.exports = { login };
```
```js
// routes/auth.js — CC = 2 (1 if + base 1), ~14 lines
router.post('/login', loginValidationRules, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({
      error: 'Validation failed',
      details: errors.array().map((e) => ({ field: e.path, message: e.msg })),
    });
  }
  const { email, password } = req.body;
  const result = await login(email, password);
  if (!result.ok) return res.status(result.status).json({ error: result.error });
  return res.status(200).json({ token: result.token, user: result.user });
});
```
**Result:** the single CC-7/62-line function becomes three functions of CC 2, CC 3, and CC 1 (the repository has zero branches), each under 25 lines, each independently testable without a real database or bcrypt computation (see the DIP finding in `audits/solid-principles-analysis.md` §5 for the testability argument in full).

Note: `try/catch` around `pool.query`/`bcrypt.compare` (present in the original at `routes/auth.js:38-47, 57-63`) is omitted from this snippet only to isolate the LOC/CC comparison — it should be retained in the actual `authService.login` implementation, consistent with the error-handling recommendations in `audits/error-flow-trace.md`.

---

## 4. Coupling metrics

Computed using Robert Martin's package-coupling model: **Ca** (afferent — how many modules depend on this one), **Ce** (efferent — how many modules this one depends on), **Instability I = Ce / (Ca + Ce)**, restricted to the app's own 3 files (a formal Ca/Ce analysis is only meaningful across more than one internal dependency edge, but the numbers are still reportable and — notably — clean here).

| Module | Ca (internal) | Ce (internal) | Instability I | External (`node_modules`) efferent deps |
|---|---|---|---|---|
| `server.js` | 0 | 1 (`./routes/auth`) | 1.0 | `dotenv`, `express` (2) |
| `routes/auth.js` | 1 | 1 (`../db`) | 0.5 | `bcrypt`, `jsonwebtoken`, `express-validator` (3) |
| `db.js` | 1 | 0 | 0.0 | `pg` (1) |

**Dependency direction check (Stable Dependencies Principle — dependencies should point toward increasing stability, i.e. toward lower I):** `server.js` (I=1.0, unstable) → `routes/auth.js` (I=0.5) → `db.js` (I=0.0, stable). Direction is correct at every edge: nothing stable depends on something less stable. **No violation found — confirmed compliant.**

**Importance: N/A** (confirmed clean, recorded since instability index was explicitly requested)

**Tightly coupled module — `routes/auth.js`.** It has the highest total efferent coupling in the codebase: 1 internal dependency (`../db`) plus 3 external libraries (`bcrypt`, `jsonwebtoken`, `express-validator`) called directly with no adapter/seam (already flagged as a DIP violation in `audits/solid-principles-analysis.md` §5 and an Adapter-pattern gap in `audits/design-patterns-analysis.md` §2.1). The complexity-metrics lens adds a concrete number to that finding: **4 total outgoing dependencies concentrated in one 62-line function**, versus 1-2 in every other module in the codebase. The refactor in §3 reduces the controller's efferent coupling from 4 to 1 (just `authService`).

**Importance: 5/10** (same underlying finding as the DIP/Adapter gaps already reported — not a new severity, restated here with the coupling-metric evidence)

---

## 5. Cohesion analysis

**At file granularity: high, confirmed clean.** Each file's name matches its single purpose — `server.js` (app wiring), `db.js` (connection singleton), `routes/auth.js` (auth HTTP routes) — and nothing is scattered across files that shouldn't be (e.g., no SQL in `server.js`, no HTTP-status logic in `db.js`).

**At function granularity: the one function that exists has low cohesion despite being a single unit.** There's only one function of substance in the codebase, so classical "are related functions grouped together" doesn't apply (there's nothing to group) — but the more precise question, "does this function do one cohesive thing," has a concrete answer: it doesn't. `routes/auth.js:27-88` bundles 5 unrelated concerns (validation-result handling, data access, password verification, token issuance, response shaping — enumerated with citations in `audits/solid-principles-analysis.md` §1) that happen to be co-located because they're all part of "handling this one HTTP request," not because they share a single responsibility. This is the same finding as §2's "mixed levels of abstraction" and §1's SRP violation, viewed through a third lens — all three point at the same 62 lines and the same fix.

**Importance: bundled with §2/§3 findings above — not a separate action item**

---

## 6. Findings summary

| # | Finding | File:Line | Importance (1-10) |
|---|---|---|---|
| 1 | Login handler exceeds 50-line function threshold (62 lines) | `routes/auth.js:27-88` | 4 |
| 2 | Mixed levels of abstraction in one function (SQL + hashing + token config + HTTP shaping) | `routes/auth.js:27-88` | 5 |
| 3 | Highest efferent coupling in codebase — 4 outgoing deps (1 internal + 3 external libs) with no seam | `routes/auth.js:2-5` | 5 |
| 4 | No lint/complexity tooling configured — these numbers are manual, nothing prevents drift as routes are added | repo root (no `.eslintrc*`, no `eslint` devDependency) | 3 |
| 5 | Cyclomatic complexity: no function exceeds 10 (highest is 7) | `routes/auth.js:27-88` | N/A (confirmed clean) |
| 6 | No nested if/else beyond depth 1; no switch statements anywhere | `routes/auth.js` (whole file) | N/A (confirmed clean) |
| 7 | No files over 300 lines, no classes over 500 lines (no classes exist) | all files | N/A (confirmed clean) |
| 8 | Dependency direction follows Stable Dependencies Principle at every edge; no instability violations | `server.js`, `routes/auth.js`, `db.js` | N/A (confirmed clean) |

**Overall complexity posture: healthy for its size, with one concentrated hotspot.** Every raw threshold explicitly named in the request (CC>10, file>300, class>500, nested switch/loop complexity) comes back clean when actually measured against the code — this codebase is not complex by the numbers. The one real, measurable issue is that all of the codebase's complexity budget is spent in a single 62-line, 4-dependency function that mixes four levels of abstraction; findings #1-#3 are three measurements of that one hotspot, not three independent problems, and are resolved together by the single extraction shown in §3. Finding #4 (no lint tooling) is the only genuinely separate item — worth adding so future growth doesn't quietly cross the thresholds that are currently clean by inspection rather than by enforcement.

**Remediation for #4:**
```json
// .eslintrc.json (new file)
{
  "env": { "node": true, "es2021": true },
  "extends": "eslint:recommended",
  "parserOptions": { "ecmaVersion": 2021 },
  "rules": {
    "complexity": ["warn", 10],
    "max-lines-per-function": ["warn", 50],
    "max-lines": ["warn", 300]
  }
}
```
```json
// package.json — add to "scripts"
"lint": "eslint ."
```
(Requires adding `eslint` as a devDependency: `npm install --save-dev eslint`.)
