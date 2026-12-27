import { BandModel } from "../src/models/bandModel.js";
import { DemoVersionModel } from "../src/models/demoVersionModel.js";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { DemoModel } from "../src/models/demoModel.js";
import { UserModel } from "../src/models/userModel.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { errorHandler } from "../src/middleware/errorHandler.js";
import { AuthService } from "../src/services/auth.js";

vi.mock("../src/config/env.js", () => ({
    env: { jwtSecret: "demoroom-test-secret-for-signed-tokens", jwtExpiresIn: "15m" }
}));

// Replace database calls so these tests do not change real demos.
const services = vi.hoisted(() => ({
    getAllDemos: vi.fn(),
    getDemoById: vi.fn(),
    editDemo: vi.fn(),
    createDemoWithVersion: vi.fn(),
    deleteDemo: vi.fn(),
    removeUpload: vi.fn(),
    createDemoVersion: vi.fn(),
    getVersionsByDemoId: vi.fn(),
    getVersionById: vi.fn(),
    getBandById: vi.fn(),
    getBandsByUserId: vi.fn(),
    getCommentsByVersionId: vi.fn(),
    createComment: vi.fn()
}));

vi.mock("../src/services/demoService.js", () => ({
    DemoService: class {
        getAllDemos = services.getAllDemos;
        getDemoById = services.getDemoById;
        editDemo = services.editDemo;
        removeUpload = services.removeUpload;
        deleteDemo = services.deleteDemo;
    }
}));

vi.mock("../src/services/demoVersionService.js", () => ({
    DemoVersionService: class {
        createDemoWithVersion = services.createDemoWithVersion;
        createDemoVersion = services.createDemoVersion;
        getVersionsByDemoId = services.getVersionsByDemoId;
        getVersionById = services.getVersionById;
    }
}));

vi.mock(import("../src/services/bandService.js"), async importOriginal => ({
    BandService: class extends (await importOriginal()).BandService {
        findBandById = services.getBandById;
        getBandsByUserId = services.getBandsByUserId;
    }
}));

// Upload fixtures go in a temporary folder, away from real recordings.
const originalDirectory = process.cwd();
const testDirectory = mkdtempSync(path.join(tmpdir(), "demoroom-tests-"));
process.chdir(testDirectory);

const bandRoutes = (await import("../src/routes/bandRoutes.js")).default;
const demoRoutes = (await import("../src/routes/demoRoutes.js")).default;
const versionRoutes = (await import("../src/routes/versionRoutes.js")).default;
const commentRoutes = (await import("../src/routes/commentRoutes.js")).default;

const demoId = "507f1f77bcf86cd799439011";
const bandId = "507f1f77bcf86cd799439012";
const userId = "507f1f77bcf86cd799439013";
const missingId = "507f1f77bcf86cd799439099";
const otherUserId = "507f1f77bcf86cd799439015";
const otherBandId = "507f1f77bcf86cd799439016";
const versionId = "507f1f77bcf86cd799439014";
const audioUrl = `/api/demos/${demoId}/versions/1/audio`;

const sharedRoutes = (await import("../src/routes/sharedRoutes.js")).default;
const app = express();
app.use(express.json());

const authService = new AuthService();
const token = authService.createToken({ sub: userId, email: "owner@example.test" });

app.use("/api/bands", bandRoutes);
app.use("/api/shared", sharedRoutes);
app.use("/api/demos", demoRoutes);
app.use("/api/demos/:id/versions", versionRoutes);
app.use("/api/demos/:id/versions/:versionId/comments", commentRoutes);
app.use(errorHandler);

let demo: any;

beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(AuthService.prototype, "requireSession").mockResolvedValue(undefined);

    demo = {
        _id: demoId,
        bandId,
        userId,
        title: "Guitar idea",
        description: "First draft"
    };

    services.getAllDemos.mockImplementation((bandIds?: string[]) => {
        const demos = [demo, { ...demo, _id: missingId, bandId: otherBandId }];
        return Promise.resolve(bandIds ? demos.filter(item => bandIds.includes(item.bandId)) : demos);
    });
    services.getDemoById.mockResolvedValue(demo);
    services.createDemoWithVersion.mockResolvedValue({ demo, firstVersion: { versionNumber: 1 } });
    services.deleteDemo.mockResolvedValue(true);
    services.createDemoVersion.mockResolvedValue({ versionNumber: 1 });
    services.getVersionsByDemoId.mockResolvedValue([{ _id: versionId }]);
    services.getBandById.mockResolvedValue({ memberIds: [userId] });
    services.getBandsByUserId.mockResolvedValue([{ _id: bandId }]);
});

afterAll(() => {
    process.chdir(originalDirectory);

    // Remove only the temporary directory created by this test file.
    if (
        path.dirname(testDirectory) === path.resolve(tmpdir()) &&
        path.basename(testDirectory).startsWith("demoroom-tests-")
    ) {
        rmSync(testDirectory, { recursive: true });
    }
});

describe("Bearer authentication", () => {
    it("rejects an edit without a token before looking up the demo", async () => {
        await request(app).patch(`/api/demos/${demoId}`)
            .send({ title: "New title" })
            .expect(401);

        expect(services.getDemoById).not.toHaveBeenCalled();
    });

    it("rejects an invalid token", async () => {
        await request(app).patch(`/api/demos/${demoId}`)
            .set("Authorization", "Bearer invalid-token")
            .send({ title: "New title" })
            .expect(401);

        expect(services.getDemoById).not.toHaveBeenCalled();
    });

    it("rejects an edit from a signed-in user who does not own the demo", async () => {
        services.getBandById.mockResolvedValue({ memberIds: [userId, otherUserId] });
        const otherToken = authService.createToken({
            sub: otherUserId,
            email: "other@example.test"
        });

        await request(app).patch(`/api/demos/${demoId}`)
            .set("Authorization", `Bearer ${otherToken}`)
            .send({ title: "New title" })
            .expect(403, { message: "Only the demo creator can edit or delete it" });

        expect(services.editDemo).not.toHaveBeenCalled();
    });
});

describe("Current band membership", () => {
    it("rejects anonymous playback from a copied audio URL", async () => {
        writeFileSync("uploads/take.mp3", "ID3 fixture");
        services.getVersionById.mockResolvedValue({ audioPath: "uploads/take.mp3" });

        await request(app).get(audioUrl).expect(401);
        expect(services.getVersionById).not.toHaveBeenCalled();
    });

    it.each([
        ["get", ""],
        ["get", "/versions"],
        ["get", "/versions/1"],
        ["get", "/versions/1/audio"],
        ["get", "/versions/1/comments"],
        ["post", "/versions/1/comments"]
    ] as const)("rejects %s /api/demos/{id}%s after membership is removed", async (method, suffix) => {
        services.getBandById.mockResolvedValue({ memberIds: [] });
        writeFileSync("uploads/take.mp3", "ID3 fixture");
        services.getVersionById.mockResolvedValue({ _id: versionId, audioPath: "uploads/take.mp3" });
        services.getCommentsByVersionId.mockResolvedValue([]);
        services.createComment.mockResolvedValue({ text: "My comment" });

        await request(app)[method](`/api/demos/${demoId}${suffix}`)
            .set("Authorization", `Bearer ${token}`)
            .send({ text: "My comment" })
            .expect(403);
    });

    it("returns no demos when the caller belongs to no bands", async () => {
        services.getBandsByUserId.mockResolvedValue([]);

        await request(app).get("/api/demos")
            .set("Authorization", `Bearer ${token}`)
            .expect(200, []);
    });
});

describe("Demo CRUD", () => {
    it("creates a demo with valid data", async () => {
        const response = await request(app).post("/api/demos").set("Authorization", `Bearer ${token}`)
            .field("title", "Guitar idea")
            .field("description", "First draft")
            .field("bandId", bandId)
            .attach("audio", Buffer.from("ID3 test fixture"), "test.mp3");

        expect(response.status).toBe(201);
        expect(response.body.demo._id).toBe(demoId);
        expect(response.body.firstVersion.versionNumber).toBe(1);
        expect(services.getDemoById).not.toHaveBeenCalled();
    });

    it("rejects a demo with an empty title", async () => {
        const response = await request(app).post("/api/demos").set("Authorization", `Bearer ${token}`)
            .field("title", "")
            .field("description", "First draft")
            .field("bandId", bandId)
            .attach("audio", Buffer.from("ID3 test fixture"), "test.mp3");

        expect(response.status).toBe(400);
        expect(services.createDemoWithVersion).not.toHaveBeenCalled();
    });

    it("lists demos from the user's current bands", async () => {
        const response = await request(app).get("/api/demos").set("Authorization", `Bearer ${token}`);

        expect(response.status).toBe(200);
        expect(response.body).toHaveLength(1);
        expect(response.body[0]._id).toBe(demoId);
        expect(services.getBandsByUserId).toHaveBeenCalledWith(userId);
        expect(services.getAllDemos).toHaveBeenCalledWith([bandId]);
    });

    it("gets one demo", async () => {
        services.getDemoById.mockResolvedValue({ ...demo, toJSON: () => demo });
        services.getBandById.mockResolvedValue({ _id: bandId, name: "Duo", memberIds: [userId] });
        const response = await request(app).get(`/api/demos/${demoId}`).set("Authorization", `Bearer ${token}`);

        expect(response.status).toBe(200);
        expect(response.body.title).toBe("Guitar idea");
        expect(response.body.artist).toEqual({ name: "Duo", bandId });
    });

    it("returns 404 when deleting a missing demo", async () => {
        services.getDemoById.mockResolvedValue(null);

        const response = await request(app).delete(`/api/demos/${missingId}`).set("Authorization", `Bearer ${token}`);

        expect(response.status).toBe(404);
    });

    it("updates a demo with PUT", async () => {
        services.editDemo.mockResolvedValue({ ...demo, title: "New title" });
        const response = await request(app).put(`/api/demos/${demoId}`).set("Authorization", `Bearer ${token}`)
            .send({ title: "New title", description: "New description" });

        expect(response.status).toBe(200);
        expect(response.body.title).toBe("New title");
        expect(services.editDemo).toHaveBeenCalledWith(demoId, userId, {
            title: "New title", description: "New description", tempo: undefined, key: undefined
        });
    });

    it("returns 404 when updating a missing demo", async () => {
        services.getDemoById.mockResolvedValue(null);
        const response = await request(app).put(`/api/demos/${missingId}`).set("Authorization", `Bearer ${token}`)
            .send({ title: "New title", description: "New description" });

        expect(response.status).toBe(404);
    });

    it("rejects invalid PUT data", async () => {
        const response = await request(app).put(`/api/demos/${demoId}`).set("Authorization", `Bearer ${token}`)
            .send({ title: "", description: "First draft" });

        expect(response.status).toBe(400);
        expect(services.editDemo).not.toHaveBeenCalled();
    });

    it("deletes a demo", async () => {
        const response = await request(app).delete(`/api/demos/${demoId}`).set("Authorization", `Bearer ${token}`);

        expect(response.status).toBe(204);
        expect(services.deleteDemo).toHaveBeenCalledWith(demoId, userId);
    });

    it("returns 404 when deleting a missing demo", async () => {
        services.deleteDemo.mockResolvedValue(false);
        const response = await request(app).delete(`/api/demos/${missingId}`).set("Authorization", `Bearer ${token}`);

        expect(response.status).toBe(404);
    });
});

describe("Recording playback", () => {
    it("streams a bundled recording for a legacy Windows upload", async () => {
        mkdirSync("recordings", { recursive: true });
        writeFileSync("recordings/ratchet-crew.mp3", "ID3 fixture");
        services.getVersionById.mockResolvedValue({
            audioPath: "C:\\old\\uploads\\4bb38d80-2612-4b6b-9a78-c245a424c42a.mp3"
        });
        const response = await request(app).get(audioUrl)
            .set("Authorization", `Bearer ${token}`)
            .set("Range", "bytes=0-2");
        expect(response.status).toBe(206);
        expect(response.body.toString()).toBe("ID3");
    });

    it("serves a relative upload to a member with private cache controls", async () => {
        writeFileSync("uploads/take.mp3", "ID3 fixture");
        services.getVersionById.mockResolvedValue({ audioPath: "uploads/take.mp3" });
        await request(app).get(audioUrl)
            .set("Authorization", `Bearer ${token}`)
            .expect(200)
            .expect("Cache-Control", "private, no-store");
    });

    it("rejects paths outside the recording folders", async () => {
        writeFileSync("private.mp3", "ID3 fixture");
        services.getVersionById.mockResolvedValue({ audioPath: "uploads/../private.mp3" });
        await request(app).get(audioUrl).set("Authorization", `Bearer ${token}`).expect(404);
    });
});

describe("Version upload", () => {
    it("creates a version with an MP3 and change note", async () => {
        const response = await request(app).post(`/api/demos/${demoId}/versions`).set("Authorization", `Bearer ${token}`)
            .field("changeNote", "Added chorus")
            .attach("audio", Buffer.from("ID3 test fixture"), "take.MP3")
            .timeout({ deadline: 2000 });

        expect(response.status).toBe(201);
        expect(response.body.versionNumber).toBe(1);
        expect(services.createDemoVersion).toHaveBeenCalledWith(
            demoId,
            expect.stringMatching(/\.mp3$/),
            "Added chorus",
            userId
        );
    });
});

const share = `/api/demos/${demoId}/share`;
const listeners = `${share}/listeners`;
const owner = { Authorization: `Bearer ${token}` };

describe("Creator sharing", () => {
    it.each([
        ["get", share], ["put", share], ["get", listeners],
        ["put", `${listeners}/${otherUserId}`], ["delete", `${listeners}/${otherUserId}`]
    ] as const)("protects %s %s from anonymous users, former members and non-creators", async (method, url) => {
        await request(app)[method](url).expect(401);
        services.getBandById.mockResolvedValue({ memberIds: [otherUserId] });
        await request(app)[method](url).set(owner).expect(403);
        const member = authService.createToken({ sub: otherUserId, email: "member@example.test" });
        await request(app)[method](url).set("Authorization", `Bearer ${member}`).expect(403);
    });

    it("requires authentication and demo ownership to revoke sharing", async () => {
        await request(app).delete(share).expect(401);
        const member = authService.createToken({ sub: otherUserId, email: "member@example.test" });
        await request(app).delete(share).set("Authorization", `Bearer ${member}`).expect(403);
    });

    it("hides private fields even for freshly constructed demos", async () => {
        const created = new DemoModel({
            ...demo, shareToken: "secret", listenToken: "guest-secret", pendingIds: [otherUserId], listenerIds: [missingId]
        });
        expect(created.shareToken).toBe("secret");
        services.getAllDemos.mockResolvedValue([created]);
        const list = await request(app).get("/api/demos").set(owner).expect(200);
        for (const field of ["shareToken", "listenToken", "pendingIds", "listenerIds"]) {
            expect(list.body[0]).not.toHaveProperty(field);
        }
    });
});

it("requires authentication for a personal library", async () => {
    await request(app).put("/api/bands/personal").expect(401);
});

const uri = process.env.TEST_MONGODB_URI;
describe.skipIf(!uri)("Share lifecycle in MongoDB", () => {
    const database = `demoroom_test_${randomUUID().replaceAll("-", "")}`;

    beforeAll(async () => {
        await mongoose.connect(uri!, { dbName: database, serverSelectionTimeoutMS: 5000 });
        await DemoModel.init();
        await BandModel.init();
        await UserModel.create([otherUserId, missingId].map((_id, index) => ({
            _id, username: `Guest ${index}`, email: `guest${index}@example.test`, passwordHash: "fixture"
        })));
    });

    afterAll(async () => {
        if (mongoose.connection.name === database) await mongoose.connection.dropDatabase();
        await mongoose.disconnect();
    });

    beforeEach(async () => {
        await DemoModel.deleteMany({});
        await DemoModel.create(demo);
        await BandModel.create({ _id: bandId, name: "Group", ownerId: otherUserId, memberIds: [userId] });
    });

    afterEach(async () => {
        await BandModel.deleteOne({ _id: bandId });
    });

    describe("Shared playback", () => {
        afterAll(async () => {
            await DemoVersionModel.deleteMany({});
        });

        const link = "/api/shared/" + "a".repeat(43);
        const guest = { Authorization: "Bearer " + authService.createToken({ sub: otherUserId, email: "guest@example.test" }) };
        const copy = Buffer.from("listening copy only");
        const version = { demoId, versionNumber: 1, audioPath: "uploads/source.mp3", changeNote: "private" };

        beforeEach(async () => {
            await DemoVersionModel.deleteMany({});
            await DemoVersionModel.create({ ...version, _id: versionId });
            await DemoModel.updateOne({ _id: demoId }, { shareToken: link.split("/").pop(), currentVersionId: versionId });
            mkdirSync("listening-copies", { recursive: true });
            writeFileSync("listening-copies/" + versionId + ".mp3", copy);
        });

        it.each(["audio", "download"])("limits original %s to current members", async route => {
            const original = Buffer.from("ID3 original");
            writeFileSync(version.audioPath, original);
            services.getVersionById.mockResolvedValue(version);
            services.getBandsByUserId.mockResolvedValue([{ _id: otherBandId }]);
            const read = () => request(app).get(audioUrl.replace("/audio", "/" + route));
            await read().expect(401);
            await read().set(guest).expect(403);
            await DemoModel.updateOne({ _id: demoId }, { listenerIds: [otherUserId] });
            await read().set(guest).set("Range", "bytes=0-2").expect(403);
            const response = await read().set(owner).expect(200).expect("Cache-Control", "private, no-store");
            expect(response.body).toEqual(original);
            expect(services.getVersionById).toHaveBeenCalledWith(demoId, 1);
            if (route === "download") {
                expect(response.headers["content-disposition"]).toMatch(/^attachment; filename=(?:"demo-v1\.mp3"|demo-v1\.mp3)$/);
            }
            const part = await read().set(owner).set("Range", "bytes=0-2").expect(206);
            expect(part.body).toEqual(original.subarray(0, 3));
            services.getBandById.mockResolvedValue({ memberIds: [] });
            await read().set(owner).expect(403);
            const shared = await request(app).get(link + "/audio/1").set(guest).expect(200);
            expect(shared.body).toEqual(copy);
        });

        it("keeps one reaction per account through retries, changes and new mixes", async () => {
            const url = link + "/reaction";
            const counts = { like: 0, fire: 0, applause: 0, mindBlown: 0 };
            await DemoModel.updateOne({ _id: demoId }, { listenerIds: [otherUserId] });
            await request(app).get(url).set(guest).expect(200, { counts, mine: null });
            const put = (kind: string) => request(app).put(url).set(guest).send({ kind });
            await put("invalid").expect(400);
            await request(app).put(url).set(guest).send({ kind: "fire", userId }).expect(400);
            await Promise.all([put("like").expect(200), put("like").expect(200)]);
            await put("like").expect(200, { counts: { ...counts, like: 1 }, mine: "like" });
            const switched = { counts: { ...counts, fire: 1 }, mine: "fire" };
            await put("fire").expect(200, switched);
            const second = await DemoVersionModel.create({ ...version, versionNumber: 2 });
            await DemoModel.updateOne({ _id: demoId }, { currentVersionId: second._id });
            await request(app).get(url).set(guest).expect(200, switched);
            await request(app).get(url).set(owner).expect(200, { ...switched, mine: null });
            await request(app).put(url).set(owner).send({ kind: "fire" })
                .expect(200, { counts: { ...counts, fire: 2 }, mine: "fire" });
            await request(app).delete(url).set(guest).expect(200, { ...switched, mine: null });
            await request(app).get(url).set(owner).expect(200, switched);

            const { DemoService } = await vi.importActual<typeof import("../src/services/demoService.js")>("../src/services/demoService.js");
            await new DemoService().deleteDemo(demoId, userId);
            expect(await mongoose.connection.collection("reactions").countDocuments()).toBe(0);
        });

        it("checks authorisation on every reaction request", async () => {
            const url = link + "/reaction";
            for (const method of ["get", "put", "delete"] as const) {
                const call = () => method === "put" ? request(app).put(url).send({ kind: "applause" }) : request(app)[method](url);
                await call().expect(401);
                await call().set(guest).expect(403, { pending: false });
            }
            await DemoModel.updateOne({ _id: demoId }, { $unset: { shareToken: 1 } });
            await request(app).get(url).set(owner).expect(404);
            await request(app).put(url).set(owner).send({ kind: "mindBlown" }).expect(404);
            await request(app).delete(url).set(owner).expect(404);
        });

        it("keeps listener feedback separate, authorised and tied to the current mix", async () => {
            const { CommentModel } = await import("../src/models/commentModel.js");
            const { CommentService } = await vi.importActual<typeof import("../src/services/commentService.js")>("../src/services/commentService.js");
            const service = new CommentService();
            const url = link + "/versions/1/comments";
            const history = audioUrl.replace("/audio", "/listener-comments");
            await CommentModel.collection.insertOne({
                versionId: new mongoose.Types.ObjectId(versionId), userId: new mongoose.Types.ObjectId(userId), text: "legacy"
            });
            const scope = { demoId: new mongoose.Types.ObjectId(demoId), bandId: new mongoose.Types.ObjectId(bandId),
                versionId: new mongoose.Types.ObjectId(versionId), viewerId: userId, audience: "band" as const };
            await mongoose.connection.transaction(session => service.publish(scope, "private", undefined, session));
            await DemoModel.updateOne({ _id: demoId }, { listenerIds: [otherUserId] });
            for (const body of [{ text: " " }, { text: "x", author: userId }, { text: "x", audience: "band" }]) {
                await request(app).post(url).set(guest).send(body).expect(400);
            }
            const post = () => request(app).post(url).set(guest).send({ text: " Great chorus " });
            const created = await post().expect(201);
            expect(created.body).toEqual({ id: expect.any(String), createdAt: expect.any(String), authorName: "Guest 0", author: { id: otherUserId, username: "Guest 0", hasPhoto: false }, text: "Great chorus" });
            await request(app).get(url).set(owner).expect(200, [created.body]);
            expect((await service.list(scope)).map(c => c.text)).toEqual(["legacy", "private"]);
            const second = await DemoVersionModel.create({ ...version, versionNumber: 2 });
            await DemoModel.updateOne({ _id: demoId }, { currentVersionId: second._id });
            await post().expect(409);
            await request(app).get(link + "/versions/2/comments").set(guest).expect(200, []);
            services.getVersionById.mockResolvedValue({ _id: versionId });
            await request(app).get(history).set(guest).expect(403);
            await request(app).get(history).set(owner).expect(200, [created.body]);
            await request(app).delete(listeners + "/" + otherUserId).set(owner).expect(204);
            await request(app).get(url).set(guest).expect(403);
            await post().expect(403);
        });

        it.each(["metadata", "audio", "range"])("checks access anew for %s", async kind => {
            const read = () => {
                const get = request(app).get(kind === "metadata" ? link : link + "/audio/1");
                return kind === "range" ? get.set("Range", "bytes=0-9") : get;
            };
            await read().expect(401).expect("Cache-Control", /no-store/).expect("Referrer-Policy", "no-referrer");
            await read().set(guest).expect(403, { pending: false });
            const ask = () => request(app).post(link + "/request").set(guest).expect(202, "");
            await Promise.all([ask(), ask()]);
            await request(app).get(listeners).set(owner).expect(200).expect(res => { expect(res.body).toHaveLength(1); });
            await read().set(guest).expect(403, { pending: true });
            await request(app).put(listeners + "/" + otherUserId).set(owner).expect(204);
            const result = await read().set(guest).expect(kind === "range" ? 206 : 200).expect("Cache-Control", /no-store/);
            if (kind !== "metadata") expect(result.body).toEqual(kind === "range" ? copy.subarray(0, 10) : copy);
            await request(app).get(audioUrl).set(guest).expect(403);
            await request(app).delete(listeners + "/" + otherUserId).set(owner).expect(204);
            await read().set(guest).expect(403, { pending: false });
            await request(app).delete(share).set(owner).expect(204);
            await read().set(owner).expect(404);
            await request(app).post(link + "/request").set(guest).expect(404);
        });

        it("returns an unsatisfiable range without leaking file paths", async () => {
            await request(app).get(link + "/audio/1").set(owner).set("Range", "bytes=999-")
                .expect(416).expect(res => { expect(res.body).toHaveLength(0); }).expect("Content-Range", "bytes */" + copy.length);
        });

        it("checks live band membership and binds the current version to its demo", async () => {
            await BandModel.updateOne({ _id: bandId }, { $addToSet: { memberIds: otherUserId } });
            await request(app).get(link).set(guest).expect(200);
            await BandModel.updateOne({ _id: bandId }, { $pull: { memberIds: otherUserId } });
            await request(app).get(link).set(guest).expect(403);
            const next = await DemoVersionModel.create({ ...version, versionNumber: 2 });
            await DemoModel.updateOne({ _id: demoId }, { currentVersionId: next._id });
            const reopened = await request(app).get(link).set(owner).expect(200);
            expect(reopened.body).toEqual({ title: demo.title, versionNumber: 2, createdAt: expect.any(String) });
            await request(app).get(link + "/audio/1").set(owner).expect(404);
            await request(app).get(link + "/audio/2").set(owner).expect(503);
            await DemoVersionModel.updateOne({ _id: next._id }, { demoId: missingId });
            await request(app).get(link).set(owner).expect(404);
        });

        it("limits requests per account across links", async () => {
            await request(app).post(link + "/request").expect(401);
            for (let i = 0; i < 10; i++) await request(app).post(link + "/request").set(owner).expect(202);
            await request(app).post(link + "x/request").set(owner).expect(429);
            await request(app).post(link + "x/request").set(guest).expect(404);
        });
    });
    it("creates an idempotent personal library alongside ordinary bands", async () => {
        const ownerId = new mongoose.Types.ObjectId(userId);
        await BandModel.collection.insertMany(["My demos", "Group"].map(name => ({
            name, ownerId, memberIds: [ownerId]
        })));
        const personal = () => request(app).put("/api/bands/personal").set(owner)
            .send({ ownerId: otherUserId, memberIds: [otherUserId] }).expect(200);
        const [first, concurrent] = await Promise.all([personal(), personal()]);
        const repeat = await personal();
        expect(first.body).toMatchObject({ name: "My demos", ownerId: userId, memberIds: [userId], personal: true });
        expect(concurrent.body._id).toBe(first.body._id);
        expect(repeat.body._id).toBe(first.body._id);
        expect(await BandModel.countDocuments({ ownerId })).toBe(3);
        await expect(BandModel.create({ name: "Duplicate", ownerId, personal: true }))
            .rejects.toMatchObject({ code: 11000 });
    });

    it("lists sharing state and only the demo's own current version without private fields", async () => {
        const { DemoService } = await vi.importActual<typeof import("../src/services/demoService.js")>(
            "../src/services/demoService.js"
        );
        const service = new DemoService();
        services.getAllDemos.mockImplementation(ids => service.getAllDemos(ids));
        await DemoVersionModel.create({
            _id: versionId, demoId, versionNumber: 4, audioPath: "test.mp3", changeNote: "Draft"
        });
        await DemoModel.updateOne({ _id: demoId }, {
            currentVersionId: versionId, shareToken: "secret", listenToken: "guest-secret", pendingIds: [otherUserId], listenerIds: [missingId]
        });
        const demos = await request(app).get("/api/demos").set(owner).expect(200);
        expect(demos.body[0]).toMatchObject({ shared: true, approvalLink: true, listenOnlyLink: true, currentVersionNumber: 4 });
        for (const field of ["shareToken", "listenToken", "pendingIds", "listenerIds"]) {
            expect(demos.body[0]).not.toHaveProperty(field);
        }
        await DemoModel.create({ ...demo, _id: missingId, currentVersionId: versionId });
        const list = await request(app).get("/api/demos").set(owner).expect(200);
        expect(list.body).toContainEqual(expect.objectContaining({
            _id: missingId, shared: false, currentVersionNumber: null
        }));
    });

    it("returns the stored winner on concurrent and repeated enables", async () => {
        await request(app).get(share).set(owner).expect(200, { path: null });
        const enable = () => request(app).put(share).set(owner).expect(200);
        const [first, second] = await Promise.all([enable(), enable()]);
        expect(first.body.path).toMatch(/^\/s\/[A-Za-z0-9_-]{43}$/);
        expect(second.body.path).toBe(first.body.path);
        expect((await enable()).body).toEqual(first.body);
        await request(app).get(share).set(owner).expect(200, first.body);
    });

    it("rejects an approval racing with a new link and a new request by the same listener", async () => {
        await request(app).put(share).set(owner).expect(200);
        const filter = { _id: new mongoose.Types.ObjectId(demoId) };
        await DemoModel.updateOne(filter, { pendingIds: [otherUserId] });

        // Rotate the link just before MongoDB receives the stale approval write.
        const collection = DemoModel.collection;
        const update = collection.updateOne.bind(collection);
        const write = vi.spyOn(collection, "updateOne").mockImplementationOnce(async (...args) => {
            await update(filter, { $set: { shareToken: "replacement" } });
            return update(...args);
        });
        try {
            await request(app).put(`${listeners}/${otherUserId}`).set(owner).expect(404);
            expect(write).toHaveBeenCalledOnce();
        } finally {
            write.mockRestore();
        }
        await request(app).get(listeners).set(owner).expect(200, [
            { id: otherUserId, username: "Guest 0", status: "pending" }
        ]);
    });

    it("requires a request, removes one listener independently and clears all access on revoke", async () => {
        const first = await request(app).put(share).set(owner).expect(200);
        const approve = (id: string) => request(app).put(`${listeners}/${id}`).set(owner);
        await approve(otherUserId).expect(404);
        await DemoModel.updateOne({ _id: demoId }, { pendingIds: [otherUserId, missingId] });
        const ordinary = await DemoModel.findById(demoId).lean();
        for (const field of ["shareToken", "listenToken", "pendingIds", "listenerIds"]) {
            expect(ordinary).not.toHaveProperty(field);
        }
        await approve(otherUserId).expect(204);
        const list = await request(app).get(listeners).set(owner).expect(200);
        expect(list.body).toEqual(expect.arrayContaining([
            { id: otherUserId, username: "Guest 0", status: "approved" },
            { id: missingId, username: "Guest 1", status: "pending" }
        ]));
        await approve(missingId).expect(204);
        await request(app).delete(`${listeners}/${otherUserId}`).set(owner).expect(204);
        await request(app).get(listeners).set(owner).expect(200, [
            { id: missingId, username: "Guest 1", status: "approved" }
        ]);
        await DemoModel.updateOne({ _id: demoId }, { pendingIds: [otherUserId] });
        await request(app).delete(share).set(owner).expect(204);
        await request(app).get(share).set(owner).expect(200, { path: null });
        const fresh = await request(app).put(share).set(owner).expect(200);
        expect(fresh.body.path).not.toBe(first.body.path);
        await request(app).get(listeners).set(owner).expect(200, []);
        await approve(otherUserId).expect(404);
    });
});
