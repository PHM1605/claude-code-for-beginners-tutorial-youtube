# Testing Implementation Analysis — express-login-demo

**Scope:** entire repository. **Headline finding, confirmed by direct inspection, not inference:**

```
find . -iname "*.test.js" -o -iname "*.spec.js" -o -iname "*test*" (excluding node_modules) → 0 results
find . -type d -iname "test*" (excluding node_modules)                                       → 0 results
package.json "scripts"                                                                        → { "start", "dev" } — no "test" script
package.json "devDependencies"                                                                → { "nodemon" } — no jest/mocha/supertest/chai/sinon/vitest
node_modules/{jest,mocha,supertest,chai,sinon,vitest}                                         → none installed
.github/ (CI config)                                                                          → does not exist
```

**There are zero tests in this project, no test framework installed, no test script, and no CI to run tests even if they existed.** This changes the shape of this report: §2 (Test Quality) and §3 (Test Patterns) have no code to evaluate — those sections state that plainly rather than inventing quality judgments about tests that don't exist. §1 and §4 do real work: enumerating exactly what's uncovered, grounded in the actual code paths already traced in `audits/error-flow-trace.md`. §5 provides a concrete, runnable starting test suite.

---

## 1. Test coverage

| Type | Coverage | Evidence |
|---|---|---|
| Unit tests | **0%** | No test files exist; no coverage tool configured to even measure this |
| Integration tests | **None** | No `supertest`/`request` usage anywhere; no DB-integration test setup |
| E2E tests | **None** | No browser-driven or full-stack test tooling present |

**Importance: 10/10** — this is the single most severe finding across every audit performed on this codebase to date. An authentication endpoint that verifies passwords and issues JWTs has no automated verification of any of its behavior — every fix recommended in `audits/error-handling-analysis.md`, `audits/error-flow-trace.md`, and `audits/solid-principles-analysis.md` currently relies entirely on manual review to confirm it doesn't regress.

### Uncovered critical paths
Enumerated from the actual code, cross-referenced against the exhaustive path trace already done in `audits/error-flow-trace.md` — every one of these is currently unverified by any automated check:

| Path | Code | Currently verified by |
|---|---|---|
| Successful login → 200 + token + user | `routes/auth.js:80-87` | Nothing |
| Missing/invalid email or short password → 400 | `routes/auth.js:9-25,29-34` | Nothing |
| Malformed JSON body → 400 | `server.js:12-15` | Nothing |
| DB query failure → 503 | `routes/auth.js:38-47` | Nothing |
| User not found → 401 | `routes/auth.js:49,53-55` | Nothing |
| Wrong password → 401, **identical message to "not found"** (anti-enumeration) | `routes/auth.js:65-67` | Nothing — this specific security property has no regression test |
| `bcrypt.compare` throws (corrupted hash) → 500 | `routes/auth.js:58-63` | Nothing |
| `JWT_SECRET` missing → 500 | `routes/auth.js:69-72` | Nothing |
| `jwt.sign` throws → currently hangs/crashes (known gap, `audits/error-flow-trace.md` Path 4d) | `routes/auth.js:74-78` | Nothing — and this gap itself was found by manual code reading, not by a failing test |
| `password_hash` never leaks into the response body | `routes/auth.js:82-86` | Nothing — currently correct by inspection only, with no regression protection |

---

## 2. Test quality

**Unable to verify — no test files exist to evaluate against any of these criteria.** Proof that any of the following hold would require `.test.js`/`.spec.js` files under a `test/`/`__tests__/` directory; none exist (confirmed above).

- Test naming clarity: N/A
- Arrange-Act-Assert pattern: N/A
- Test independence: N/A
- Mock usage appropriateness: N/A
- Test data management: N/A

**Importance: N/A** (nothing to score — the finding is captured entirely in §1)

---

## 3. Test patterns

**Unable to verify — same reason as §2.** Noting what a *sound* pattern would look like for this specific app, since "adherence to the pyramid" is more useful stated forward-looking than left blank:

- **Test pyramid, as it should apply here:** this is a headless JSON API with exactly one external dependency (PostgreSQL) and no UI — a classic browser-driven E2E layer is not the right top of the pyramid for this app; the closest equivalent is a small number of true database-integration tests. A sound pyramid for `express-login-demo` looks like: **many fast request/response tests with the DB layer faked** (majority, see §5 Phase 1) **+ a handful of true integration tests against a real test database** (minority, see §5 Phase 3) **+ no separate E2E layer** (not applicable to a headless API). This is proposed in §5, not evaluated here, since nothing currently exists to evaluate.
- **Anti-patterns (testing implementation vs. behavior), brittle tests, test speed:** N/A — cannot assess anti-patterns in code that doesn't exist.

**Importance: N/A**

---

## 4. Missing tests

Consolidating §1's coverage table into the four categories requested, plus items not yet listed:

### Error scenarios
All six error-response paths in the table above (validation, malformed JSON, DB failure, not-found, wrong-password, bcrypt-throw, missing-secret) — zero covered.

### Edge cases
- Email normalization: `.normalizeEmail()` (`routes/auth.js:18`) lowercases/canonicalizes the email before the DB lookup — no test confirms a mixed-case input (`User@Example.COM`) still matches a stored lowercase email.
- Empty request body / missing `Content-Type` header — no test confirms this is handled (routed to validation failure) rather than crashing.
- Password exactly at the boundary (`7` vs `8` characters) — no test confirms the `isLength({ min: 8 })` boundary (`routes/auth.js:23`) is inclusive/exclusive as intended.

### Security tests
- **Anti-enumeration regression test** (already flagged above) — the single most security-relevant behavior in this codebase (`routes/auth.js:51-54,66`) has no test proving "user not found" and "wrong password" return byte-identical responses. This is exactly the kind of property a future refactor could silently break without anyone noticing.
- **Response body never contains `password_hash`** — no regression test; see §5 example.
- SQL injection resistance on the `email` field — the query is already correctly parameterized (`$1` placeholder, `routes/auth.js:41-43`), so there's no live vulnerability, but there's also no test asserting an injection-style email (e.g., `' OR '1'='1`) is treated as an ordinary (non-matching) string rather than executed as SQL.

### Performance tests
**Not currently warranted** — consistent with the judgment already made in `audits/error-handling-analysis.md` §4 (no circuit breaker/retry needed at this scale). A single-endpoint demo app with no measured production traffic doesn't justify load-testing infrastructure yet. If/when it does, `autocannon` or `k6` against the running server would be the appropriate tool — noted for completeness, not recommended as near-term work.

**Importance: 8/10** for the error-scenario and anti-enumeration security-test gaps specifically (these are the highest-value, cheapest tests to add); **2/10** for performance tests (correctly out of scope for now).

---

## 5. Test improvement plan

### Phase 0 — prerequisite: make the app testable without side effects
`server.js:20-23` calls `app.listen(...)` **unconditionally at module load time**, and `module.exports = app` (`server.js:25`) exports that same already-listening app. Any test file that does `require('../server')` — including the plan below — would bind a real OS port as a side effect, which `supertest` doesn't need (it drives the `app` object directly, no bound socket required) and which risks port conflicts in CI or parallel test runs.

**Fix — the standard Node guard, applied once:**
```js
// server.js:20-23 — replace
const PORT = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });
}
```

**Importance: 6/10** (blocks clean test setup; five-line fix)

### Phase 1 — fast request/response tests against the current code, no refactor required
Uses Jest + Supertest with `../db` mocked, so these tests run without a real Postgres connection and exercise `routes/auth.js` exactly as it exists today.

```json
// package.json — additions
"scripts": {
  "start": "node server.js",
  "dev": "nodemon server.js",
  "test": "jest",
  "test:coverage": "jest --coverage"
},
"devDependencies": {
  "nodemon": "^3.1.4",
  "jest": "^29.7.0",
  "supertest": "^7.0.0"
}
```

```js
// __tests__/auth.login.test.js
jest.mock('../db', () => ({ query: jest.fn() }));

const request = require('supertest');
const bcrypt = require('bcrypt');
const pool = require('../db');
const app = require('../server');

const TEST_PASSWORD = 'correct-horse-battery';
let TEST_HASH;

beforeAll(async () => {
  TEST_HASH = await bcrypt.hash(TEST_PASSWORD, 10);
});

beforeEach(() => {
  jest.clearAllMocks();
  process.env.JWT_SECRET = 'test-secret';
});

describe('POST /api/auth/login', () => {
  it('returns 400 when email is missing', async () => {
    const res = await request(app).post('/api/auth/login').send({ password: TEST_PASSWORD });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Validation failed');
    expect(res.body.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'email' })])
    );
  });

  it('returns 400 when password is shorter than 8 characters', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'user@example.com', password: 'short' });
    expect(res.status).toBe(400);
  });

  it('returns 400 for malformed JSON body', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{not valid json');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Malformed JSON in request body' });
  });

  it('returns 503 when the database query fails', async () => {
    pool.query.mockRejectedValueOnce(new Error('connection refused'));
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'user@example.com', password: TEST_PASSWORD });
    expect(res.status).toBe(503);
  });

  it('returns 401 with a generic message when the user does not exist', async () => {
    pool.query.mockResolvedValueOnce({ rows: [] });
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'nobody@example.com', password: TEST_PASSWORD });
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'Invalid email or password' });
  });

  it('returns the identical 401 body for wrong password as for unknown user (anti-enumeration)', async () => {
    pool.query.mockResolvedValueOnce({
      rows: [{ id: 1, email: 'user@example.com', name: 'Test User', password_hash: TEST_HASH }],
    });
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'user@example.com', password: 'wrong-password' });
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'Invalid email or password' });
  });

  it('never includes password_hash in a successful response body', async () => {
    pool.query.mockResolvedValueOnce({
      rows: [{ id: 1, email: 'user@example.com', name: 'Test User', password_hash: TEST_HASH }],
    });
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'user@example.com', password: TEST_PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.user).not.toHaveProperty('password_hash');
    expect(JSON.stringify(res.body)).not.toContain(TEST_HASH);
  });

  it('returns 500 when JWT_SECRET is not configured', async () => {
    delete process.env.JWT_SECRET;
    pool.query.mockResolvedValueOnce({
      rows: [{ id: 1, email: 'user@example.com', name: 'Test User', password_hash: TEST_HASH }],
    });
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'user@example.com', password: TEST_PASSWORD });
    expect(res.status).toBe(500);
  });

  it('returns a valid token and public user fields on success', async () => {
    pool.query.mockResolvedValueOnce({
      rows: [{ id: 1, email: 'user@example.com', name: 'Test User', password_hash: TEST_HASH }],
    });
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'user@example.com', password: TEST_PASSWORD });
    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user).toEqual({ id: 1, email: 'user@example.com', name: 'Test User' });
  });
});
```

**Note on the `jwt.sign`-throws scenario** (`routes/auth.js:74-78`, the known unguarded path from `audits/error-flow-trace.md` Path 4d): a test for it —
```js
it('returns 500 if jwt.sign throws', async () => {
  jest.spyOn(require('jsonwebtoken'), 'sign').mockImplementation(() => { throw new Error('signing failed'); });
  pool.query.mockResolvedValueOnce({ rows: [{ id: 1, email: 'user@example.com', name: 'Test User', password_hash: TEST_HASH }] });
  const res = await request(app).post('/api/auth/login').send({ email: 'user@example.com', password: TEST_PASSWORD });
  expect(res.status).toBe(500);
});
```
— **will currently hang/timeout against unpatched code**, since nothing catches the throw (Express 4 does not auto-forward async-handler rejections). Add this test *together with* the `asyncHandler` fix already given in `audits/error-flow-trace.md` §4d — it will fail (timeout) before that fix and pass after, making it a genuine regression test for that specific gap rather than a test that has to be written blind.

**Effort: ~1-2 hours** for Phase 0 + Phase 1 in full, covering every path in the §1 table except the `jwt.sign` case (which is gated on the separate error-handling fix).

### Phase 2 — once the repository/service extraction lands
`audits/solid-principles-analysis.md` §5 and `audits/design-patterns-analysis.md` §4.2 both already recommend extracting `authService.login(email, password)` with injected dependencies. Once that exists, add fast, DB-free unit tests directly against it — no `jest.mock`, no Express, no HTTP layer:
```js
// __tests__/authService.test.js
const { createAuthService } = require('../services/authService');

test('rejects when user is not found', async () => {
  const service = createAuthService({
    userRepository: { findByEmail: async () => null },
    comparePassword: async () => true,
    signToken: () => 'unused',
  });
  const result = await service.login('nobody@example.com', 'irrelevant');
  expect(result).toEqual({ ok: false, status: 401, error: 'Invalid email or password' });
});
```
This is strictly faster and more isolated than Phase 1's supertest-driven tests, and doesn't need to be written until that refactor lands — Phase 1 already provides full coverage in the meantime.

### Phase 3 — a small number of true database-integration tests
Phase 1's mocked `pool.query` proves the route handles whatever shape the DB *would* return, but never runs the actual SQL string (`routes/auth.js:41-43`) against the actual schema (`schema.sql`) — a real column rename or typo in the query would not be caught by any Phase 1 test. Recommend a small number (not the majority) of tests against a real ephemeral test database:
```js
// __tests__/integration/auth.login.db.test.js — requires a running test Postgres
// (e.g. via a docker-compose service or a CI Postgres container)
const request = require('supertest');
const app = require('../../server');
const pool = require('../../db');

beforeAll(async () => {
  await pool.query(`INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3)`,
    ['integration@example.com', 'Integration User', await require('bcrypt').hash('correct-horse-battery', 10)]);
});

afterAll(async () => {
  await pool.query(`DELETE FROM users WHERE email = $1`, ['integration@example.com']);
  await pool.end();
});

test('logs in against a real database row', async () => {
  const res = await request(app)
    .post('/api/auth/login')
    .send({ email: 'integration@example.com', password: 'correct-horse-battery' });
  expect(res.status).toBe(200);
});
```
This is the layer that actually validates `schema.sql` and `routes/auth.js:41-43` agree with each other (the schema-duplication risk flagged in `audits/duplication-analysis.md` §4b).

**Effort: ~1 hour**, plus one-time CI setup for a test database service.

### Optional — CI enforcement
No `.github/` directory exists (confirmed above). Once Phase 1 exists, a minimal workflow makes it enforced rather than opt-in:
```yaml
# .github/workflows/test.yml
name: test
on: [push, pull_request]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20 }
      - run: npm ci
      - run: npm test
```

---

## 6. Findings summary

| # | Finding | Importance (1-10) |
|---|---|---|
| 1 | Zero tests, zero test framework, zero CI — no automated verification of any behavior in an auth endpoint | 10 |
| 2 | No regression test for the anti-enumeration property (identical 401 for not-found vs. wrong-password) | 8 |
| 3 | No regression test that `password_hash` never appears in a response body | 8 |
| 4 | `server.js` binds a real port on `require`, blocking clean test setup | 6 |
| 5 | No test would currently catch the `jwt.sign`-throw gap already found by manual review (`audits/error-flow-trace.md` Path 4d) | 7 |
| 6 | No DB-integration layer — a real schema/query mismatch would go undetected even with full Phase-1 coverage | 4 |
| 7 | No CI configuration to enforce tests run automatically | 3 |
| 8 | Performance tests absent | 2 (correctly out of scope for now) |

**Overall: this is the highest-priority gap identified across the full audit series.** Every other report in `audits/` (error handling, error flow, complexity, duplication, naming) recommends specific code changes to `routes/auth.js`, `server.js`, and `db.js` — none of those changes currently have any regression protection. Recommend Phase 0 + Phase 1 above (~1-2 hours total) before making any of the other recommended refactors, so each subsequent change can be verified against a real test suite instead of manual re-reading.
