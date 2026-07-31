# SOLID Principles Analysis — express-login-demo

**Scope:** `server.js`, `db.js`, `routes/auth.js` (the only application code; 122 lines total).

**Caveat:** This codebase is plain JavaScript with no `class` declarations, no inheritance, and no TypeScript interfaces. Two of the five principles (Liskov Substitution, Interface Segregation in their strict OOP form) have **no code artifact to evaluate** — they are marked `Not applicable` with the reasoning, rather than forced onto code that doesn't have the relevant shape. This is not a weakness of the app; it's a scoping fact that changes what "compliance" even means here.

---

## 1. Single Responsibility Principle (SRP)

| Module | Reasons to change | Verdict |
|---|---|---|
| `server.js` | App wiring changes (new middleware, new route mount, port/env changes) — one axis | Compliant |
| `db.js` | DB connection config changes — one axis | Compliant |
| `routes/auth.js` | See below — five independent axes | **Violates SRP** |

**Violation — `routes/auth.js:27-88`.** The single `router.post('/login', ...)` handler has at least five distinct reasons to change, each independent of the others:
1. Validation rules change (`routes/auth.js:9-25`)
2. The SQL query or schema changes (`routes/auth.js:40-43`)
3. The password-hashing library/algorithm changes (`routes/auth.js:59`)
4. The token library, claims, or expiry policy changes (`routes/auth.js:74-78`)
5. The HTTP response/error shape changes (`routes/auth.js:30-33, 46, 54, 62, 66, 71, 80-87`)

This is the same shape as the canonical example in the prompt ("`UserController` handling emails, payments, and auth") scaled down to one file: `routes/auth.js` currently plays the role of controller, validator-consumer, repository, password-hashing client, and token-issuing client simultaneously. At 60 lines the cost is low today, but a change to *any one* of the five axes requires editing — and risks breaking — the same function that handles the other four.

**Importance: 6/10**

**Fix — split along the five axes (repository / service / controller):**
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
// services/authService.js — owns axes 2-4 (auth policy)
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
`routes/auth.js` keeps only axes 1 and 5 (validation rules + HTTP shaping), calling `login()` for the rest. This mirrors the extraction already recommended in `audits/design-patterns-analysis.md` §4.2 — the same fix satisfies both the missing-Service-Layer finding and this SRP violation, so implement it once.

---

## 2. Open/Closed Principle (OCP)

**No violation found.** Checked `routes/auth.js` for the specific smell named in the prompt — hardcoded `switch`/`if-else` chains dispatching on a type/kind field that should be polymorphic. The only conditionals present are guard clauses over request/DB state, not type dispatch:
- `routes/auth.js:29` — `if (!errors.isEmpty())`
- `routes/auth.js:44` / `routes/auth.js:58` — `try/catch` around I/O
- `routes/auth.js:53`, `65`, `69` — `if (!user)`, `if (!passwordMatches)`, `if (!process.env.JWT_SECRET)`

None of these branch on a "kind" of anything (e.g., no `if (authType === 'oauth') ... else if (authType === 'password')`) — there is exactly one authentication method in this codebase, so there is no variant behavior to make polymorphic yet. Introducing a `Strategy` interface now would be speculative (flagged the same way in `audits/design-patterns-analysis.md` §3.1 — do not add until a second auth method exists).

**Extending without modifying:** Adding a new route (e.g. `/register`) requires only adding a new file/handler and one mount line in `server.js` (analogous to `server.js:9`) — existing tested code (`routes/auth.js`) is untouched. This is correctly open for extension at the route level.

**Importance: N/A** (compliant; no fix needed)

---

## 3. Liskov Substitution Principle (LSP)

**Not applicable.** There are zero `class ... extends` declarations, zero custom `Error` subclasses, and zero base/derived type relationships anywhere in `server.js`, `db.js`, or `routes/auth.js`. LSP evaluates whether a subtype can replace its supertype without breaking correctness — with no inheritance hierarchy in the codebase, there is nothing to substitute and nothing to violate.

**Unable to verify beyond "not present."** Proof that this remains true (or stops being true) would be a `grep -rn "extends\|class " --include=*.js` on the repo, which currently returns no application-code matches (only inside `node_modules`).

**Importance: N/A**

---

## 4. Interface Segregation Principle (ISP)

**Not applicable in the strict sense** — this is untyped JavaScript with no `interface` declarations, no abstract base classes, and no ports/adapters boundary. There is no "fat interface" for a client to be forced to depend on.

**Analogous concrete smell worth flagging:** `routes/auth.js:5` — `const pool = require('../db')` imports the *entire* `pg.Pool` instance (with `.query()`, `.connect()`, `.end()`, event-emitter methods, etc.), when the handler uses exactly one method: `.query()` (`routes/auth.js:40`). This isn't an ISP violation in the classical sense (no interface was declared and violated), but it's the same underlying cost ISP protects against: the consumer is coupled to a broader surface than it uses, so an unrelated change to `pg.Pool`'s API surface increases the file's blast radius. This resolves as a side effect of the Repository extraction in §1 — once `routes/auth.js` depends on `userRepository.findByEmail()` (a one-method shape) instead of the raw `pool`, the coupling naturally narrows to exactly what's used.

**Importance: 2/10** (real but minor; fixed for free by the SRP remediation above — no separate action needed)

---

## 5. Dependency Inversion Principle (DIP)

**Violation — no dependency injection anywhere; business logic hardcoded to concretions.**

`routes/auth.js:2-5`:
```js
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
...
const pool = require('../db');
```
The login handler (arguably the "policy" / high-level module here — it decides what constitutes a successful login) is wired directly to three concrete low-level modules: the `bcrypt` library, the `jsonwebtoken` library, and the live `pg.Pool` singleton. There is no parameter, constructor, or factory seam through which a different hasher, signer, or data source could be substituted — every dependency is resolved via a hardcoded `require()` inside the module that also contains the business rule.

**Concrete consequence:** `routes/auth.js`'s login logic cannot be unit-tested (e.g., "returns 401 when `bcrypt.compare` resolves false") without either hitting a real PostgreSQL instance and computing a real bcrypt hash, or reaching for module-mocking tools (`jest.mock('../db')`) as a workaround for the missing seam — module mocking substitutes for DI rather than being DI.

**Note on `new` keyword usage:** the only `new` in the codebase is `new Pool({...})` at `db.js:3`. This is **not** a DIP violation — `db.js` is acting as the composition root for that one resource, which is exactly where concrete construction belongs. The violation is not "a `new` exists," it's that `routes/auth.js` reaches past that composition boundary and pulls in `bcrypt`/`jsonwebtoken` concretions directly into business logic, with no composition root assembling them as injected dependencies.

**Importance: 6/10**

**Fix — invert via a factory that accepts dependencies (small, no DI framework needed):**
```js
// services/authService.js
function createAuthService({ userRepository, comparePassword, signToken }) {
  return {
    async login(email, password) {
      const user = await userRepository.findByEmail(email);
      if (!user) return { ok: false, status: 401, error: 'Invalid email or password' };

      const passwordMatches = await comparePassword(password, user.password_hash);
      if (!passwordMatches) return { ok: false, status: 401, error: 'Invalid email or password' };

      const token = signToken({ sub: user.id, email: user.email });
      return { ok: true, token, user: { id: user.id, email: user.email, name: user.name } };
    },
  };
}
module.exports = { createAuthService };
```
```js
// services/index.js — composition root: the ONLY place concretions are wired
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const userRepository = require('../repositories/userRepository');
const { createAuthService } = require('./authService');

const authService = createAuthService({
  userRepository,
  comparePassword: bcrypt.compare,
  signToken: (payload) => jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: '24h' }),
});
module.exports = { authService };
```
`routes/auth.js` now depends on `authService.login(email, password)` only — a two-argument function, not three concrete libraries. A test can now do:
```js
const { createAuthService } = require('../services/authService');
const service = createAuthService({
  userRepository: { findByEmail: async () => ({ id: 1, email: 'a@b.com', password_hash: 'x' }) },
  comparePassword: async () => false,
  signToken: () => 'unused',
});
// assert service.login(...) returns { ok: false, status: 401, ... } with zero real bcrypt/pg/jwt calls
```

---

## 6. Summary

| Principle | Verdict | Location | Importance |
|---|---|---|---|
| SRP | Violated — 5 reasons to change fused in one handler | `routes/auth.js:27-88` | 6/10 |
| OCP | Compliant — no type-dispatch conditionals found; extension point (new routes) is genuinely open | `routes/auth.js` (whole file), `server.js:9` | N/A |
| LSP | Not applicable — no inheritance hierarchies exist in the codebase | — | N/A |
| ISP | Not applicable (no interfaces); analogous whole-object-dependency smell present but fixed for free by the SRP remediation | `routes/auth.js:5` | 2/10 |
| DIP | Violated — business logic hardcoded to `bcrypt`/`jsonwebtoken`/`pool` concretions, no injection seam | `routes/auth.js:2-5, 40, 59, 74` | 6/10 |

**Overall SOLID compliance: 6/10.** Two of the five principles don't have applicable code shape to violate (LSP, ISP), and OCP is genuinely satisfied given the app's current scope. The two real gaps — SRP and DIP — both stem from the same root cause (`routes/auth.js` acting as controller + service + repository + library client all at once) and are resolved by **one refactor**: extract `repositories/userRepository.js` and a dependency-injected `services/authService.js` as shown in §1 and §5. This also happens to be the identical fix already recommended for the missing Repository/Service-Layer patterns in `audits/design-patterns-analysis.md` §4 — implement it once to close all three findings.
