jest.mock("../src/utils/email", () => ({
  sendVerificationEmail: jest.fn().mockResolvedValue(undefined),
  sendPasswordResetEmail: jest.fn().mockResolvedValue(undefined),
}));

const request = require("supertest");
const { sendVerificationEmail, sendPasswordResetEmail } = require("../src/utils/email");
const app = require("../src/app");
const User = require("../src/models/User");

const CREDENTIALS = { name: "Ada Lovelace", email: "ada@example.com", password: "Str0ngPass!" };

/** Extracts a `name=value` Cookie header from a response's Set-Cookie. */
function extractCookie(res, name) {
  const setCookie = res.headers["set-cookie"] || [];
  const found = setCookie.find((c) => c.startsWith(`${name}=`));
  return found ? found.split(";")[0] : undefined;
}

async function registerAndVerify(overrides = {}) {
  const payload = { ...CREDENTIALS, ...overrides };
  await request(app).post("/api/auth/register").send(payload).expect(201);
  const rawToken = sendVerificationEmail.mock.calls.at(-1)[1];
  await request(app).get(`/api/auth/verify-email/${rawToken}`).expect(200);
  return payload;
}

describe("registration and email verification", () => {
  test("registers a new user and sends a verification email", async () => {
    const res = await request(app).post("/api/auth/register").send(CREDENTIALS);
    expect(res.status).toBe(201);
    expect(sendVerificationEmail).toHaveBeenCalledTimes(1);

    const user = await User.findOne({ email: CREDENTIALS.email });
    expect(user.isVerified).toBe(false);
  });

  test("rejects a weak password", async () => {
    const res = await request(app)
      .post("/api/auth/register")
      .send({ ...CREDENTIALS, password: "weak" });
    expect(res.status).toBe(400);
  });

  test("rejects duplicate email", async () => {
    await request(app).post("/api/auth/register").send(CREDENTIALS).expect(201);
    const res = await request(app).post("/api/auth/register").send(CREDENTIALS);
    expect(res.status).toBe(409);
  });

  test("verifies email with the emailed token", async () => {
    await registerAndVerify();
    const user = await User.findOne({ email: CREDENTIALS.email });
    expect(user.isVerified).toBe(true);
  });

  test("rejects an invalid verification token", async () => {
    const res = await request(app).get("/api/auth/verify-email/not-a-real-token");
    expect(res.status).toBe(400);
  });
});

describe("login", () => {
  test("rejects login before email verification", async () => {
    await request(app).post("/api/auth/register").send(CREDENTIALS).expect(201);
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: CREDENTIALS.email, password: CREDENTIALS.password });
    expect(res.status).toBe(403);
  });

  test("logs in after verification and returns an access token + refresh cookie", async () => {
    await registerAndVerify();
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: CREDENTIALS.email, password: CREDENTIALS.password });

    expect(res.status).toBe(200);
    expect(res.body.accessToken).toEqual(expect.any(String));
    expect(res.body.user.email).toBe(CREDENTIALS.email);
    expect(res.body.user.password).toBeUndefined();
    expect(res.headers["set-cookie"].some((c) => c.startsWith("refreshToken="))).toBe(true);
  });

  test("rejects wrong password with a generic message", async () => {
    await registerAndVerify();
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: CREDENTIALS.email, password: "WrongPass1" });
    expect(res.status).toBe(401);
    expect(res.body.message).toMatch(/invalid email or password/i);
  });

  test("rejects unknown email with the same generic message as wrong password", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: "nobody@example.com", password: "WrongPass1" });
    expect(res.status).toBe(401);
    expect(res.body.message).toMatch(/invalid email or password/i);
  });

  test("locks the account after too many failed attempts", async () => {
    await registerAndVerify();
    for (let i = 0; i < 5; i += 1) {
      await request(app)
        .post("/api/auth/login")
        .send({ email: CREDENTIALS.email, password: "WrongPass1" });
    }
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: CREDENTIALS.email, password: CREDENTIALS.password });
    expect(res.status).toBe(423);
  });
});

describe("protected route + session lifecycle", () => {
  test("rejects /me without a token", async () => {
    const res = await request(app).get("/api/auth/me");
    expect(res.status).toBe(401);
  });

  test("allows /me with a valid access token", async () => {
    await registerAndVerify();
    const loginRes = await request(app)
      .post("/api/auth/login")
      .send({ email: CREDENTIALS.email, password: CREDENTIALS.password });

    const res = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${loginRes.body.accessToken}`);

    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe(CREDENTIALS.email);
  });

  test("refresh rotates the cookie and old refresh tokens can't be reused", async () => {
    await registerAndVerify();
    const loginRes = await request(app)
      .post("/api/auth/login")
      .send({ email: CREDENTIALS.email, password: CREDENTIALS.password });
    const oldCookie = extractCookie(loginRes, "refreshToken");

    const refreshRes = await request(app).post("/api/auth/refresh").set("Cookie", oldCookie);
    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.accessToken).toEqual(expect.any(String));

    // Replay the pre-rotation refresh token directly - must be rejected.
    const replayRes = await request(app).post("/api/auth/refresh").set("Cookie", oldCookie);
    expect(replayRes.status).toBe(401);
  });

  test("logout invalidates the refresh session", async () => {
    await registerAndVerify();
    const loginRes = await request(app)
      .post("/api/auth/login")
      .send({ email: CREDENTIALS.email, password: CREDENTIALS.password });
    const cookie = extractCookie(loginRes, "refreshToken");

    await request(app).post("/api/auth/logout").set("Cookie", cookie).expect(200);
    const res = await request(app).post("/api/auth/refresh").set("Cookie", cookie);
    expect(res.status).toBe(401);
  });
});

describe("password reset", () => {
  test("forgot-password gives the same generic response whether or not the email exists", async () => {
    await registerAndVerify();
    const known = await request(app).post("/api/auth/forgot-password").send({ email: CREDENTIALS.email });
    const unknown = await request(app)
      .post("/api/auth/forgot-password")
      .send({ email: "nobody@example.com" });

    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(known.body.message).toBe(unknown.body.message);
    expect(sendPasswordResetEmail).toHaveBeenCalledTimes(1);
  });

  test("resets the password with a valid token and invalidates existing sessions", async () => {
    await registerAndVerify();
    const loginRes = await request(app)
      .post("/api/auth/login")
      .send({ email: CREDENTIALS.email, password: CREDENTIALS.password });
    const oldCookie = extractCookie(loginRes, "refreshToken");

    await request(app).post("/api/auth/forgot-password").send({ email: CREDENTIALS.email });
    const rawToken = sendPasswordResetEmail.mock.calls.at(-1)[1];

    const newPassword = "NewStr0ngPass!";
    const resetRes = await request(app)
      .post(`/api/auth/reset-password/${rawToken}`)
      .send({ password: newPassword });
    expect(resetRes.status).toBe(200);

    // Old session (refresh cookie from before the reset) must no longer work.
    const refreshRes = await request(app).post("/api/auth/refresh").set("Cookie", oldCookie);
    expect(refreshRes.status).toBe(401);

    // Old password no longer works, new password does.
    const oldLogin = await request(app)
      .post("/api/auth/login")
      .send({ email: CREDENTIALS.email, password: CREDENTIALS.password });
    expect(oldLogin.status).toBe(401);

    const newLogin = await request(app)
      .post("/api/auth/login")
      .send({ email: CREDENTIALS.email, password: newPassword });
    expect(newLogin.status).toBe(200);
  });

  test("rejects an invalid or expired reset token", async () => {
    const res = await request(app)
      .post("/api/auth/reset-password/not-a-real-token")
      .send({ password: "NewStr0ngPass!" });
    expect(res.status).toBe(400);
  });
});
