import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import mongoose from "mongoose";
import { SMTPServer } from "smtp-server";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { UserModel } from "../src/models/userModel.js";
import { UserService } from "../src/services/userService.js";

const uri = process.env.TEST_MONGODB_URI;
type Api = ReturnType<typeof request>;

describe.skipIf(!uri)("Email verification with loopback SMTP", () => {
    let api: Api;
    let auth: import("../src/services/auth.js").AuthService;
    let smtp: SMTPServer;
    let rejectMail = false;
    let client = 0;
    const inbox: { to: string; text: string }[] = [];
    const password = "river mosaic telescope fennel 291";
    const newerPassword = "lavender treadle notebook grove 829";
    const post = (path: string) => api.post("/api/users/" + path).set("X-Forwarded-For", `192.0.2.${client}`);
    const register = (email: string) => post("register").send({ username: "Verification Fixture", email, password });
    const logIn = (email: string, secret = password) => post("login").send({ email, password: secret });
    const resend = (email: string, secret = password) => post("email-verification/resend").send({ email, password: secret });
    const verify = (code: string, secret = password) => post("email-verification/confirm").send({ code, password: secret });
    const decline = (code: string) => post("email-verification/decline").send({ code });
    const messages = (email: string) => inbox.filter(message => message.to === email);
    const codeFrom = (text: string) => {
        const link = /http:\/\/localhost:4200\/verify-email#([A-Za-z0-9_-]{43})/.exec(text);
        if (!link) throw new Error("Missing verification URL");
        return link[1]!;
    };

    beforeAll(async () => {
        smtp = new SMTPServer({
            disabledCommands: ["AUTH", "STARTTLS"],
            authOptional: true, disableReverseLookup: true,
            onRcptTo(address, _session, callback) {
                if (rejectMail || !address.address.endsWith("@example.test")) callback(new Error("Recipient rejected"));
                else callback();
            },
            onData(stream, session, callback) {
                let raw = "";
                stream.setEncoding("utf8").on("data", chunk => { raw += chunk; });
                stream.once("end", () => {
                    inbox.push({ to: session.envelope.rcptTo[0]!.address, text: raw.replace(/=\r?\n/g, "") });
                    callback();
                });
            }
        });
        await new Promise<void>((resolve, reject) => {
            smtp.once("error", reject);
            smtp.listen(0, "127.0.0.1", resolve);
        });
        const { port } = smtp.server.address() as AddressInfo;
        vi.stubEnv("EMAIL_VERIFICATION_REQUIRED", "true");
        vi.stubEnv("JWT_SECRET", "test-email-verification-signing-key-only");
        vi.stubEnv("PUBLIC_ORIGIN", "http://localhost:4200");
        vi.stubEnv("SMTP_URL", `smtp://127.0.0.1:${port}`);
        vi.stubEnv("SMTP_FROM", "verification@example.test");
        vi.stubEnv("REGISTRATION_ENABLED", "true");
        vi.stubEnv("TRUST_SINGLE_PROXY", "true");

        const { default: app } = await import("../src/app.js");
        const { AuthService } = await import("../src/services/auth.js");
        auth = new AuthService();
        await mongoose.connect(uri!, { dbName: "email_verification_test_" + randomUUID() });
        await UserModel.init();
        api = request(app);
    });

    beforeEach(() => { client++; });

    afterAll(async () => {
        if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
        await mongoose.disconnect();
        if (smtp) await new Promise<void>(resolve => smtp.close(resolve));
        vi.unstubAllEnvs();
    });

    it("requires the account password, consumes the link once and keeps duplicates generic", async () => {
        const email = "signup@example.test";
        const pending = { verificationRequired: true };
        await register(email).expect(202, pending);
        await register(email).expect(202, pending);
        expect(messages(email)).toHaveLength(1);
        const code = codeFrom(messages(email)[0]!.text);
        const account = await UserModel.findOne({ email }).select("+verificationCodeHash +pendingRegistrationExpiresAt").lean();
        expect(account!.verificationCodeHash).toMatch(/^[a-f0-9]{64}$/);
        expect(account!.verificationCodeHash).not.toBe(code);
        expect(account!.pendingRegistrationExpiresAt).toBeInstanceOf(Date);
        await logIn(email).expect(403).expect(response => expect(response.body.code).toBe("EMAIL_VERIFICATION_REQUIRED"));
        await verify(code, "incorrect password").expect(400);

        const race = await Promise.all([verify(code), verify(code)]);
        expect(race.map(response => response.status).sort()).toEqual([204, 400]);
        const { body } = await logIn(email).expect(200);
        await api.get("/api/users/me").set("Authorization", "Bearer " + body.token).expect(200);
        expect(await UserModel.exists({ email, pendingRegistrationExpiresAt: { $exists: true } })).toBeNull();
    });

    it("rotates browser refresh cookies and revokes them on logout and when sessions end", async () => {
        const email = "browser-session@example.test";
        await register(email).expect(202);
        await verify(codeFrom(messages(email)[0]!.text)).expect(204);
        const headers = { "X-DemoRoom-Session": "browser", "X-Forwarded-Proto": "https" };
        const getCookie = (response: request.Response) => String(response.headers["set-cookie"]?.[0]);
        const browser = await post("login").set(headers).send({ email, password, rememberMe: true }).expect(200);
        const original = getCookie(browser);
        expect(original).toMatch(/HttpOnly/i);
        expect(original).toMatch(/SameSite=Strict/i);
        expect(original).toMatch(/; Secure/i);
        const expires = original.match(/; Expires=([^;]+)/i)?.[1];
        expect(Date.parse(expires ?? "")).toBeGreaterThan(Date.now() + 29 * 86_400_000);
        expect(browser.body.refreshable).toBe(true);
        expect(browser.body.refreshToken).toBeUndefined();
        const cookie = (value: string) => value.split(";")[0]!;
        const refresh = (value: string) => post("session").set(headers).set("Cookie", cookie(value));
        await post("session").set("Cookie", cookie(original)).expect(401);
        const race = await Promise.all([refresh(original), refresh(original)]);
        expect(race.map(response => response.status).sort()).toEqual([200, 401]);
        const winner = race.find(response => response.status === 200)!;
        const rotated = getCookie(winner);
        expect(cookie(rotated)).not.toBe(cookie(original));
        expect(rotated).toContain("Expires=" + expires);
        // The logout request may already carry the old cookie when refresh wins.
        await api.delete("/api/users/session").set(headers).set("Cookie", cookie(original))
            .set("Authorization", "Bearer " + browser.body.token).expect(204);
        await refresh(rotated).expect(401);
        await api.get("/api/users/me").set("Authorization", "Bearer " + winner.body.token).expect(401);

        const next = await logIn(email).set(headers).expect(200);
        expect(getCookie(next)).not.toMatch(/; (Expires|Max-Age)=/i);
        const sessionRotation = await refresh(getCookie(next)).expect(200);
        expect(getCookie(sessionRotation)).not.toMatch(/; (Expires|Max-Age)=/i);
        await api.delete("/api/users/me/sessions").set("Authorization", "Bearer " + sessionRotation.body.token).expect(204);
        await refresh(getCookie(sessionRotation)).expect(401);
    });

    it("lets a legacy account resend and keeps the previous link usable after failed delivery", async () => {
        const email = "legacy@example.test";
        const account = await new UserService().createUser("Legacy", email, password);
        const oldSession = "Bearer " + auth.createToken({ sub: account.id });
        await api.get("/api/users/me").set("Authorization", oldSession).expect(401);
        await resend(email, "wrong password").expect(401);
        await resend(email).expect(204);
        await resend(email).expect(409);
        const initialCode = codeFrom(messages(email)[0]!.text);
        await UserModel.updateOne({ email }, { $set: { verificationSentAt: new Date(Date.now() - 180_000) } });
        rejectMail = true;
        const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
        try {
            await resend(email).expect(503);
        } finally {
            rejectMail = false;
            log.mockRestore();
        }
        expect(messages(email)).toHaveLength(1);
        await decline(initialCode).expect(400);
        await verify(initialCode).expect(204);
        await api.get("/api/users/me").set("Authorization", oldSession).expect(401);
        const { body } = await logIn(email).expect(200);
        const recovery = await api.post("/api/users/me/recovery-code")
            .set("Authorization", "Bearer " + body.token).send({ currentPassword: password }).expect(200);
        await api.post("/api/users/recover").send({ email, code: recovery.body.code, password: newerPassword }).expect(204);
        const notice = messages(email).at(-1)!.text;
        expect(notice).toContain("Your DemoRoom password was reset");
        expect(notice).not.toContain(recovery.body.code);
        await logIn(email, newerPassword).expect(200);
    });

    it("rejects expired links, rotates the code on resend and denies access for expired pending signups", async () => {
        const email = "expiry@example.test";
        await register(email).expect(202);
        const old = codeFrom(messages(email)[0]!.text);
        await UserModel.updateOne({ email }, { $set: {
            verificationSentAt: new Date(Date.now() - 180_000), verificationExpiresAt: new Date(0)
        } });
        await verify(old).expect(400);
        await resend(email).expect(204);
        const rotated = codeFrom(messages(email)[1]!.text);
        expect(rotated).not.toBe(old);
        await verify(old).expect(400);
        await UserModel.updateOne({ email }, { $set: { pendingRegistrationExpiresAt: new Date(0) } });
        await verify(rotated).expect(400);
        const indexes = await UserModel.collection.indexes();
        expect(indexes.some(index => index.key.pendingRegistrationExpiresAt === 1 && index.expireAfterSeconds === 0)).toBe(true);
    });

    it("lets a mailbox owner decline a pending signup and register again", async () => {
        const email = "decline@example.test";
        await register(email).expect(202);
        const originalCode = codeFrom(messages(email)[0]!.text);
        await decline(originalCode).expect(204);
        await decline(originalCode).expect(400);
        expect(await UserModel.exists({ email })).toBeNull();
        await register(email).expect(202);
        const currentCode = codeFrom(messages(email)[1]!.text);
        await verify(currentCode).expect(204);
        await decline(currentCode).expect(400);
        await logIn(email).expect(200);
    });

    it("keeps a registration recoverable when the initial message fails", async () => {
        const email = "retry-signup@example.test";
        const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
        rejectMail = true;
        try {
            await register(email).expect(202, { verificationRequired: true });
        } finally {
            rejectMail = false;
            log.mockRestore();
        }
        expect(messages(email)).toHaveLength(0);
        await resend(email).expect(204);
        await verify(codeFrom(messages(email)[0]!.text)).expect(204);
    });

    it("revokes the browser session before a refresh even when the account budget is exhausted", async () => {
        const email = "logout-budget@example.test";
        await register(email).expect(202);
        await verify(codeFrom(messages(email)[0]!.text)).expect(204);
        const headers = { "X-DemoRoom-Session": "browser" };
        const browser = await logIn(email).set(headers).expect(200);
        const cookie = (browser.headers["set-cookie"]![0] as string).split(";")[0]!;
        const bearer = "Bearer " + browser.body.token;
        // Exhaust the shared budget using requests that stop before any credential work.
        let limited = false;
        for (let attempt = 0; attempt <= 300 && !limited; attempt++) {
            limited = (await post("session").set(headers)).status === 429;
        }
        expect(limited).toBe(true);
        const logout = await api.delete("/api/users/session").set(headers)
            .set("Cookie", cookie).set("Authorization", bearer).expect(204);
        expect(logout.headers["set-cookie"]![0]).toContain("demoroom_refresh=;");
        await api.get("/api/users/me").set("Authorization", bearer).expect(401);
        // The endpoint is still rate-limited, so check the refresh credential directly.
        await expect(auth.refreshBrowserSession(cookie.slice("demoroom_refresh=".length))).rejects.toThrow("session has ended");
    }, 20_000);
});
