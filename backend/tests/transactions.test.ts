import { afterAll, beforeAll, expect, it, describe, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, readFile, writeFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import mongoose, { Types } from "mongoose";
import { DemoModel } from "../src/models/demoModel.js";
import { DemoVersionModel } from "../src/models/demoVersionModel.js";
import { CommentModel } from "../src/models/commentModel.js";
import { AudioCleanupModel } from "../src/models/audioCleanupModel.js";
import { DemoService } from "../src/services/demoService.js";
import { DemoVersionService } from "../src/services/demoVersionService.js";
import { CommentService } from "../src/services/commentService.js";
import request from "supertest";

vi.mock("../src/config/env.js", () => ({
    env: { jwtSecret: "demoroom-test-secret-for-signed-tokens", jwtExpiresIn: "15m" }
}));

const uri = process.env.TEST_REPLICA_SET_URI;

describe.skipIf(!uri)("recording transactions on MongoDB", () => {
    const demos = new DemoService();
    const versions = new DemoVersionService();
    const comments = new CommentService();
    const userId = new Types.ObjectId();
    const originalDirectory = process.cwd();
    let testDirectory: string;

    beforeAll(async () => {
        testDirectory = await mkdtemp(join(tmpdir(), "demoroom-transactions-"));
        process.chdir(testDirectory);
        await mkdir("uploads");
        await mongoose.connect(uri!, { dbName: `demoroom_test_${randomUUID()}`, serverSelectionTimeoutMS: 5_000 });
        await Promise.all([DemoModel.init(), DemoVersionModel.init(), CommentModel.init(), AudioCleanupModel.init()]);
    }, 15_000);

    afterAll(async () => {
        try {
            if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
        } finally {
            await mongoose.disconnect();
            process.chdir(originalDirectory);
            if (testDirectory) await rm(testDirectory, { recursive: true, force: true });
        }
    });

    async function createDemo() {
        const demo = await DemoModel.create({
            title: "Test", description: "Test", userId, bandId: new Types.ObjectId()
        });
        return demo.id as string;
    }

    it("serializes concurrent version uploads and keeps the previous pointer on failure", async () => {
        const id = await createDemo();
        await Promise.all([
            versions.createDemoVersion(id, "uploads/take-one.mp3", "One"),
            versions.createDemoVersion(id, "uploads/take-two.mp3", "Two"),
        ]);
        const history = await versions.getVersionsByDemoId(id);
        expect(history.map(version => version.versionNumber)).toEqual([1, 2]);
        await expect(versions.createDemoVersion(id, "uploads/bad.mp3", "")).rejects.toThrow();
        expect(await DemoVersionModel.countDocuments({ demoId: id })).toBe(2);
        expect((await DemoModel.findById(id))?.currentVersionId).toEqual(history[1]!._id);
    });

    it("rolls back deletion on failure and cleans files only after commit", async () => {
        const id = await createDemo();
        const path = "uploads/delete-me.mp3";
        await writeFile(path, "fixture");
        const version = await versions.createDemoVersion(id, path, "Initial");
        await comments.createComment(id, 1, userId.toString(), "Keep until commit");

        const failure = vi.spyOn(AudioCleanupModel, "insertMany").mockRejectedValueOnce(new Error("Queue unavailable"));
        try {
            await expect(demos.deleteDemo(id)).rejects.toThrow("Queue unavailable");
        } finally {
            failure.mockRestore();
        }
        expect(await DemoModel.findById(id)).not.toBeNull();
        expect(await DemoVersionModel.findById(version._id)).not.toBeNull();
        expect(await CommentModel.countDocuments({ versionId: version._id })).toBe(1);
        await expect(stat(path)).resolves.toBeDefined();

        await expect(demos.deleteDemo(id)).resolves.toBe(true);
        expect(await DemoVersionModel.findById(version._id)).toBeNull();
        expect(await CommentModel.countDocuments({ versionId: version._id })).toBe(0);
        await demos.cleanDeletedAudio();
        await expect(stat(path)).rejects.toMatchObject({ code: "ENOENT" });
        expect(await AudioCleanupModel.countDocuments({ path })).toBe(0);
    });

    it("leaves no children when deletion races a version upload and comment", async () => {
        const id = await createDemo();
        const version = await versions.createDemoVersion(id, "uploads/initial.mp3", "Initial");
        const results = await Promise.allSettled([
            demos.deleteDemo(id),
            versions.createDemoVersion(id, "uploads/concurrent.mp3", "Revision"),
            comments.createComment(id, 1, userId.toString(), "Concurrent comment")
        ]);
        expect(results[0]).toEqual({ status: "fulfilled", value: true });
        expect(await DemoVersionModel.countDocuments({ demoId: id })).toBe(0);
        expect(await CommentModel.countDocuments({ versionId: version._id })).toBe(0);
    });

    it("reclaims abandoned uploads and preserves published audio", async () => {
        const id = await createDemo();
        const abandoned = "uploads/abandoned.mp3";
        const published = "uploads/published.mp3";
        await writeFile(abandoned, "fixture");
        await writeFile(published, "fixture");
        await AudioCleanupModel.create([
            { path: abandoned, staged: true },
            { path: published, staged: true }
        ]);
        await versions.createDemoVersion(id, published, "Published", { staged: true });

        await demos.cleanDeletedAudio();

        await expect(stat(abandoned)).rejects.toMatchObject({ code: "ENOENT" });
        await expect(stat(published)).resolves.toBeDefined();
        await expect(versions.createDemoVersion(id, abandoned, "Expired", { staged: true })).rejects.toThrow("Upload expired");
        expect(await DemoVersionModel.countDocuments({ demoId: id })).toBe(1);
    });

    it("publishes, plays and deletes a private recording through the API", async () => {
        const { default: app } = await import("../src/app.js");
        const { AuthService } = await import("../src/services/auth.js");
        const { BandModel } = await import("../src/models/bandModel.js");
        const band = await BandModel.create({ name: "Test", ownerId: userId, memberIds: [userId] });
        const auth = new AuthService();
        const member = auth.createToken({ sub: userId.toString(), email: "member@example.test" });
        const outsider = auth.createToken({ sub: new Types.ObjectId().toString(), email: "outsider@example.test" });
        const recording = await readFile(new URL("../recordings/sample.mp3", import.meta.url));

        const created = await request(app).post("/api/demos").query({ bandId: band.id })
            .auth(member, { type: "bearer" }).field("title", "Song").field("description", "First take")
            .attach("audio", recording, "song.mp3").expect(201);
        const demo = `/api/demos/${created.body.demo._id}`;
        const audio = `${demo}/versions/1/audio`;
        expect(created.body.demo.currentVersionId).toBe(created.body.firstVersion._id);
        await request(app).get(audio).expect(401);
        await request(app).get(audio).auth(outsider, { type: "bearer" }).expect(404);
        const range = await request(app).get(audio).auth(member, { type: "bearer" })
            .set("Range", "bytes=0-15").expect(206);
        expect(range.body).toEqual(recording.subarray(0, 16));
        expect(range.headers["cache-control"]).toContain("no-store");

        await request(app).post(`${demo}/versions/1/comments`).auth(member, { type: "bearer" })
            .send({ text: "Band notes" }).expect(201);
        await request(app).delete(demo).auth(member, { type: "bearer" }).expect(204);
        await request(app).get(audio).auth(member, { type: "bearer" }).expect(404);
        await demos.cleanDeletedAudio();
        await expect(stat(created.body.firstVersion.audioPath)).rejects.toMatchObject({ code: "ENOENT" });
    });
    it("restores a signed-in browser after refreshing a direct link and clears it on logout", async () => {
        const { default: app } = await import("../src/app.js");
        const browser = request.agent(app);
        const account = { username: "Browser", email: "browser@example.test", password: "example password for test" };
        await browser.post("/api/users/register").send(account).expect(201);
        const login = await browser.post("/api/users/login")
            .send({ email: account.email, password: account.password }).expect(200);
        expect(login.headers["set-cookie"]?.[0]).toContain("HttpOnly");
        const restored = await browser.get("/api/users/session").expect(200);
        expect(restored.body).toEqual(login.body);
        expect(restored.headers["cache-control"]).toContain("no-store");
        await browser.post("/api/users/logout").expect(204);
        await browser.get("/api/users/session").expect(401);
    });

    it("keeps a stable link private across approvals, revisions and member removal", async () => {
        const { default: app } = await import("../src/app.js");
        const { AuthService } = await import("../src/services/auth.js");
        const { BandModel } = await import("../src/models/bandModel.js");
        const { UserModel } = await import("../src/models/userModel.js");
        await BandModel.init();
        const auth = new AuthService();
        const listener = await UserModel.create({
            username: "Listener", email: "listener@example.test", passwordHash: "fixture"
        });
        const owner = auth.createToken({ sub: userId.toString(), email: "owner@example.test" });
        const listenerToken = auth.createToken({ sub: listener.id, email: listener.email });
        const forwarded = auth.createToken({ sub: new Types.ObjectId().toString(), email: "forwarded@example.test" });
        const asOwner = { Authorization: `Bearer ${owner}` };
        const asListener = { Authorization: `Bearer ${listenerToken}` };
        const asForwarded = { Authorization: `Bearer ${forwarded}` };
        const original = await readFile(new URL("../recordings/sample.mp3", import.meta.url));

        const uploads = await Promise.all(["Song", "Another song"].map(title =>
            request(app).post("/api/demos").set(asOwner).field("title", title)
                .field("description", "Private notes").attach("audio", original, "song.mp3").expect(201)
        ));
        const [created, other] = uploads;
        expect(created!.body.demo.bandId).toBe(other!.body.demo.bandId);
        const band = created!.body.demo.bandId;
        const demo = `/api/demos/${created!.body.demo._id}`;
        const shares = demo + "/sharing";
        const v1 = created!.body.firstVersion._id;
        await request(app).get(shares).set(asOwner).expect(200, { token: null, listeners: [] });
        await request(app).put(shares).set(asListener).send({ enabled: true }).expect(404);
        const links = await Promise.all([0, 1].map(() =>
            request(app).put(shares).set(asOwner).send({ enabled: true }).expect(200)
        ));
        const { token } = links[0]!.body;
        expect(links[1]!.body.token).toBe(token);
        const link = "/api/shared/" + token;
        const details = await request(app).get(demo).set(asOwner).expect(200);
        const list = await request(app).get("/api/demos").set(asOwner).expect(200);
        expect(JSON.stringify([details.body, list.body])).not.toContain(token);
        expect(list.body.find((item: { title: string }) => item.title === "Song")).toMatchObject({
            sharingEnabled: true, versionNumber: 1
        });

        await request(app).get(link).expect(401);
        await request(app).get(link).set(asListener).expect(200, { state: "request" });
        await request(app).get(link + "/audio/" + v1).set(asListener).expect(404);
        await request(app).post(link + "/comments").set(asListener).send({ versionId: v1, text: "Denied" }).expect(404);
        await Promise.all([0, 1].map(() => request(app).post(link + "/request").set(asListener).expect(204)));
        await request(app).get(link).set(asListener).expect(200, { state: "pending" });
        const pending = await request(app).get(shares).set(asOwner).expect(200);
        expect(pending.body.listeners).toEqual([{ id: listener.id, name: "Listener", approved: false }]);
        await request(app).put(shares + "/" + listener.id).set(asOwner).expect(200);

        const approved = await request(app).get(link).set(asListener).expect(200);
        expect(approved.body).toMatchObject({ title: "Song", version: { id: v1, number: 1 }, comments: [] });
        expect(approved.body).not.toHaveProperty("description");
        expect(approved.body.version).not.toHaveProperty("audioPath");
        const copy = await request(app).get(link + "/audio/" + v1).set(asListener).expect(200);
        expect(Buffer.isBuffer(copy.body)).toBe(true);
        expect(original.equals(copy.body)).toBe(false);
        await request(app).get(link + "/audio/" + v1).set(asListener).set("Range", "bytes=0-15").expect(206);
        await request(app).get(demo + "/versions/1/audio").set(asListener).expect(404);
        await BandModel.updateOne({ _id: band }, { $addToSet: { memberIds: listener._id } });
        const memberOriginal = await request(app).get(demo + "/versions/1/audio").set(asListener).expect(200);
        expect(original.equals(memberOriginal.body)).toBe(true);
        await request(app).post(demo + "/versions/1/comments").set(asOwner).send({ text: "Band notes" }).expect(201);
        await request(app).post(link + "/comments").set(asListener).send({ versionId: v1, text: "Mix notes" }).expect(201);
        const privateThread = await request(app).get(demo + "/versions/1/comments").set(asOwner).expect(200);
        expect(privateThread.body.map((comment: { text: string }) => comment.text)).toEqual(["Band notes"]);
        const heart = await request(app).put(link + "/reaction").set(asListener).send({ reaction: "heart" }).expect(200);
        expect(heart.body).toMatchObject({ mine: "heart", counts: { heart: 1 } });

        const next = await request(app).post(demo + "/versions").set(asOwner)
            .field("changeNote", "Second mix").attach("audio", original, "v2.mp3").expect(201);
        const v2 = next.body._id;
        const second = await request(app).get(link).set(asListener).expect(200);
        expect(second.body).toMatchObject({
            version: { id: v2, number: 2 }, comments: [], reactions: { mine: "heart", counts: { heart: 1 } }
        });
        const secondOriginal = await request(app).get(demo + "/versions/2/audio").set(asListener).expect(200);
        expect(original.equals(secondOriginal.body)).toBe(true);
        await request(app).get(link + "/audio/" + v1).set(asListener).expect(404);
        await request(app).post(link + "/comments").set(asListener).send({ versionId: v1, text: "Late draft" }).expect(409);
        const history = await request(app).get(demo + "/versions/1/listener-comments").set(asOwner).expect(200);
        expect(history.body).toEqual([{ id: expect.any(String), name: "Listener", text: "Mix notes" }]);
        await request(app).get(link).set(asForwarded).expect(200, { state: "request" });

        await BandModel.updateOne({ _id: band }, { $pull: { memberIds: listener._id } });
        await request(app).get(demo + "/versions/1/audio").set(asListener).expect(404);
        await request(app).get(demo + "/versions/2/audio").set(asListener).expect(404);
        await request(app).get(link + "/audio/" + v2).set(asListener).expect(200);
        await request(app).delete(shares + "/" + listener.id).set(asOwner).expect(200);
        await request(app).get(link + "/audio/" + v2).set(asListener).expect(404);
        await request(app).put(link + "/reaction").set(asListener).send({ reaction: "fire" }).expect(404);
        await request(app).post(link + "/comments").set(asListener).send({ versionId: v2, text: "Denied" }).expect(404);
        await request(app).put(shares).set(asOwner).send({ enabled: false }).expect(200);
        await request(app).get(link).set(asOwner).expect(404);
        const replacement = await request(app).put(shares).set(asOwner).send({ enabled: true }).expect(200);
        expect(replacement.body.token).not.toBe(token);
        await request(app).get("/api/shared/" + replacement.body.token).set(asListener).expect(200, { state: "request" });
        await request(app).delete(demo).set(asOwner).expect(204);
        await demos.cleanDeletedAudio();
        await expect(stat(`uploads/listen-${v2}.mp3`)).rejects.toMatchObject({ code: "ENOENT" });
    }, 30_000);

});
