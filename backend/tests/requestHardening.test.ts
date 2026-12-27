import request from "supertest";
import { afterAll, expect, it, vi } from "vitest";

vi.stubEnv("NODE_ENV", "production");
vi.stubEnv("EMAIL_VERIFICATION_REQUIRED", "false");
vi.stubEnv("JWT_SECRET", "test-only-signing-key-with-at-least-32-characters");
vi.stubEnv("TRUST_SINGLE_PROXY", "false");
vi.stubEnv("REGISTRATION_ENABLED", "false");
vi.stubEnv("SUPPORT_EMAIL", "support@example.test");
vi.stubEnv("LEGAL_CONFIG_FILE", "");
const { default: app } = await import("../src/app.js");
afterAll(() => vi.unstubAllEnvs());

it("protects API responses including unauthenticated errors", async () => {
    const response = await request(app).get("/api/users/me").expect(401);
    expect(response.headers).toMatchObject({
        "cache-control": "private, no-store",
        "referrer-policy": "no-referrer",
        "x-content-type-options": "nosniff",
        "x-frame-options": "DENY"
    });
    expect(response.headers).not.toHaveProperty("x-powered-by");
});

it("disables registration when closed and hides API docs in production", async () => {
    await request(app).post("/api/users/register").send({}).expect(403, { message: "Account registration is closed." });
    await request(app).get("/api-docs/").expect(404);
    await request(app).get("/openapi.json").expect(404);
});

it("publishes the operator's support contact without requiring sign-in", async () => {
    await request(app).get("/api/support").expect(200, { email: "support@example.test" });
});

it("keeps the legal routes readable before sign-in and uses the general reporting contact as a fallback", async () => {
    await request(app).get("/api/legal").expect(200, {
        privacy: null, copyright: { email: "support@example.test" }
    });
});

it("limits login attempts before parsing an untrusted password request", async () => {
    for (let attempt = 0; attempt < 25; attempt++) {
        await request(app).post("/api/users/login").send({}).expect(400);
    }
    const response = await request(app).post("/api/users/login").send({}).expect(429);
    expect(Number(response.headers["retry-after"])).toBeGreaterThan(0);
    expect(response.headers["cache-control"]).toContain("no-store");
});
