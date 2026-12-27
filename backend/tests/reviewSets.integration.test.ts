import { randomBytes, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import app from "../src/app.js";
import { BandModel } from "../src/models/bandModel.js";
import { DemoModel } from "../src/models/demoModel.js";
import { DemoVersionModel } from "../src/models/demoVersionModel.js";
import { AuthService } from "../src/services/auth.js";
import { DemoService } from "../src/services/demoService.js";
import * as listeningCopies from "../src/services/listeningCopy.js";
import { listeningCopyPath } from "../src/services/listeningCopy.js";
import { makeTestRecording, removeTestRecording } from "./recordingFixture.js";

vi.mock("../src/config/env.js", () => ({
    env: { jwtSecret: "demoroom-test-secret-for-signed-tokens", jwtExpiresIn: "15m" }
}));

const uri = process.env.TEST_MONGODB_URI;
const api = request(app);
const id = () => new mongoose.Types.ObjectId().toString();
const token = (sub: string) => "Bearer " + new AuthService().createToken({ sub, email: sub + "@example.test" });
const header = "Authorization";
const exec = promisify(execFile);

describe.skipIf(!uri)("Private review and listening sets", () => {
    let recording: string;

    beforeAll(async () => {
        vi.spyOn(AuthService.prototype, "requireSession").mockResolvedValue(undefined);
        recording = await makeTestRecording();
        await mongoose.connect(uri!, { dbName: "review_sets_test_" + randomUUID() });
    });

    afterAll(async () => {
        vi.restoreAllMocks();
        await removeTestRecording(recording);
        if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
        await mongoose.disconnect();
    });

    async function demo(owner: string, bandId: string, title: string, listenerIds: string[] = []) {
        const shareToken = randomBytes(32).toString("base64url");
        const song = await DemoModel.create({ title, description: "Test", userId: owner, bandId, shareToken, listenerIds });
        const mix = await DemoVersionModel.create({
            demoId: song.id, versionNumber: 1, durationSeconds: 30, audioPath: "unused.mp3", changeNote: "First"
        });
        await song.updateOne({ currentVersionId: mix.id });
        return { song, mix, shareToken };
    }

    it("lists only current demos explicitly shared with the signed-in listener", async () => {
        const owner = id(), listener = id(), stranger = id();
        const band = await BandModel.create({ name: "Inbox", ownerId: owner, memberIds: [owner] });
        const { song, mix, shareToken } = await demo(owner, band.id, "Approved", [listener]);
        const pending = await demo(owner, band.id, "Pending");
        await pending.song.updateOne({ $addToSet: { pendingIds: listener } });
        const revoked = await demo(owner, band.id, "Revoked", [listener]);
        await revoked.song.updateOne({ $unset: { shareToken: 1 } });
        const missing = await demo(owner, band.id, "Missing current version", [listener]);
        await missing.song.updateOne({ currentVersionId: mix.id });

        const inbox = "/api/shared";
        const details = inbox + "/" + song.id;
        const list = (viewer: string) => api.get(inbox).set(header, token(viewer));
        await api.get(inbox).expect(401);
        await list(owner).expect(200, []);
        await list(stranger).expect(200, []);
        await list(listener).expect("Cache-Control", /no-store/).expect(200, [
            { id: song.id, title: "Approved", versionNumber: 1 }
        ]);
        await api.get(details).set(header, token(stranger)).expect(404);
        await api.post(details + "/request").set(header, token(stranger)).expect(404);
        await api.get(details).set(header, token(listener)).expect(200);
        await api.get(details + "/versions/1/comments").set(header, token(listener)).expect(200, []);

        const newer = await DemoVersionModel.create({
            demoId: song.id, versionNumber: 2, audioPath: "unused.mp3", changeNote: "New mix"
        });
        await song.updateOne({ currentVersionId: newer.id });
        await list(listener).expect(200, [{ id: song.id, title: "Approved", versionNumber: 2 }]);
        const file = listeningCopyPath(newer.id);
        await mkdir("listening-copies", { recursive: true });
        await writeFile(file, "audio fixture");
        try {
            const audio = (version: number) => api.get(details + "/audio/" + version)
                .set(header, token(listener)).set("Range", "bytes=0-4");
            await audio(1).expect(404);
            await audio(2).expect(206);
            await song.updateOne({ $pull: { listenerIds: listener } });
            await list(listener).expect(200, []);
            await audio(2).expect(404);
            await api.get(details + "/reaction").set(header, token(listener)).expect(404);
            await api.get(inbox + "/" + shareToken).set(header, token(listener)).expect(403);
        } finally {
            await rm(file, { force: true });
        }
    });

    it("denies audio when approval ends while the listening copy is being prepared", async () => {
        const owner = id(), listener = id();
        const band = await BandModel.create({ name: "Revocation", ownerId: owner, memberIds: [owner] });
        const { song, mix, shareToken } = await demo(owner, band.id, "Private mix", [listener]);
        const file = listeningCopyPath(mix.id);
        await mkdir("listening-copies", { recursive: true });
        await writeFile(file, "audio fixture");
        const encode = vi.spyOn(listeningCopies, "ensureListeningCopy").mockImplementationOnce(async () => {
            await song.updateOne({ $pull: { listenerIds: listener } });
            return file;
        });
        try {
            await api.get(`/api/shared/${shareToken}/audio/1`).set(header, token(listener)).expect(404);
            expect(encode).toHaveBeenCalledWith(mix.id);
        } finally {
            encode.mockRestore();
            await rm(file, { force: true });
        }
    });

    it("lets a creator publish a version text alternative only to permitted listeners", async () => {
        const owner = id(), member = id(), listener = id(), stranger = id();
        const band = await BandModel.create({ name: "Alternatives", ownerId: owner, memberIds: [owner, member] });
        const { song, shareToken } = await demo(owner, band.id, "Mix", [listener]);
        const edit = `/api/demos/${song.id}/versions/1/audio-alternative`;
        const share = `/api/shared/${shareToken}`;
        const audioAlternative = "Spoken introduction.\nSoft acoustic percussion follows.";
        await api.put(edit).set(header, token(member)).send({ audioAlternative }).expect(404);
        await api.put(edit).set(header, token(owner)).send({ audioAlternative }).expect(200, { audioAlternative });
        expect((await api.get(share).set(header, token(listener)).expect(200)).body.audioAlternative).toBe(audioAlternative);
        expect((await api.get(share).set(header, token(stranger)).expect(403)).body).not.toHaveProperty("audioAlternative");
        await api.put(edit).set(header, token(owner)).send({ audioAlternative: "" }).expect(200);
        expect((await api.get(share).set(header, token(listener)).expect(200)).body).not.toHaveProperty("audioAlternative");
    });

    it("withdraws recordings from band, approval, listen-only, set and sync routes", async () => {
        const owner = id(), listener = id();
        const band = await BandModel.create({ name: "My demos", ownerId: owner, personal: true, memberIds: [owner] });
        const { song, mix, shareToken } = await demo(owner, band.id, "Withdrawn", [listener]);
        await mix.updateOne({ audioPath: recording });
        const base = `/api/demos/${song.id}`;
        const guest = (await api.put(base + "/share/listen").set(header, token(owner)).expect(200)).body.path;
        const set = (await api.post("/api/listening-sets").set(header, token(owner))
            .send({ title: "Test set", demoIds: [song.id] }).expect(201)).body.path;
        const credential = (await api.post("/api/sync/demo/" + song.id).set(header, token(owner))
            .send({ latest: true }).expect(200)).body.token;
        const manifest = () => api.get("/api/sync/manifest").set(header, "Sync " + credential);
        const setUrl = "/api/listening-sets/shared/" + set.split("/").at(-1);
        const share = "/api/shared/" + shareToken;

        await api.get(base + "/versions/1/download").set(header, token(owner)).expect(200);
        await api.get(share).set(header, token(listener)).expect(200);
        await api.get("/api/shared" + guest).expect(200);
        await api.get(setUrl).set(header, token(listener)).expect(200);
        await manifest().expect(200);

        const address = new URL(uri!);
        address.pathname = "/" + mongoose.connection.name;
        const locate = exec(process.execPath, ["scripts/moderate.mjs", "recording", "locate"], {
            env: { ...process.env, PUBLIC_ORIGIN: "https://demo.example.test", MONGODB_URI: address.toString() },
            timeout: 15_000
        });
        locate.child.stdin!.end("https://demo.example.test" + set);
        const located = JSON.parse((await locate).stdout);
        expect(located).toEqual([{ demoId: song.id, title: song.title }]);

        const moderate = (action: string) => exec(process.execPath, ["scripts/moderate.mjs", "recording", action, song.id], {
            env: { ...process.env, MONGODB_URI: address.toString() }, timeout: 15_000
        });
        await moderate("withdraw");
        await api.get(base + "/versions/1/download").set(header, token(owner)).expect(404);
        await api.get(share).set(header, token(listener)).expect(404);
        await api.get("/api/shared" + guest).expect(404);
        await api.get(setUrl).set(header, token(listener)).expect(404);
        await manifest().expect(404);
        await api.put(base + "/share/listen").set(header, token(owner)).expect(404);

        await moderate("restore");
        await api.get(base + "/versions/1/download").set(header, token(owner)).expect(200);
        await api.get(share).set(header, token(listener)).expect(404);
        await api.get("/api/shared" + guest).expect(404);
    }, 30_000);

    it("restores a legacy original exactly once, keeps approvals and cleans up losing files", async () => {
        const owner = id(), member = id(), listener = id();
        const band = await BandModel.create({ name: "Mixes", ownerId: owner, memberIds: [owner, member] });
        const { song, mix, shareToken } = await demo(owner, band.id, "Restore", [listener]);
        const current = await DemoVersionModel.create({
            demoId: song.id, versionNumber: 7, audioPath: recording, changeNote: "Later"
        });
        await song.updateOne({ currentVersionId: current.id, reviewVersionId: current.id });
        const versions = "/api/demos/" + song.id + "/versions/";
        const restore = (user: string, version = 1) => api.post(versions + version + "/restore").set(header, token(user));
        const body = { currentVersionId: current.id };
        const shared = "/api/shared/" + shareToken;
        const files = async (dir: string) => (await readdir(dir)).sort();
        await mkdir("listening-copies", { recursive: true });
        const uploads = await files("uploads");
        const copies = await files("listening-copies");
        try {
            await api.post(versions + "1/restore").send(body).expect(401);
            await restore(listener).send(body).expect(403);
            await restore(member).send({ ...body, audioPath: recording }).expect(400);
            await restore(member, 7).send(body).expect(409);
            await restore(member, 2).send(body).expect(404);
            await restore(member).send(body).expect(404);
            await mix.updateOne({ audioPath: "recordings/" + randomUUID() + ".mp3" });
            await restore(member).send(body).expect(404);
            expect((await DemoModel.findById(song.id))?.currentVersionId).toEqual(current._id);
            await mix.updateOne({ audioPath: "C:\\old\\" + recording.replace("/", "\\") });
            const results = await Promise.all([restore(member).send(body), restore(owner).send(body)]);
            expect(results.map(r => r.status).sort()).toEqual([201, 409]);
            const restored = results.find(r => r.status === 201)!.body;
            expect(restored).toMatchObject({ versionNumber: 8, changeNote: "Restored from version 1" });
            expect(restored.audioPath).toMatch(/^uploads\/[\da-f-]+\.mp3$/);
            expect((await readFile(restored.audioPath)).equals(await readFile(recording))).toBe(true);
            await restore(member).send(body).expect(409);
            expect((await api.get(shared).set(header, token(listener)).expect(200)).body.versionNumber).toBe(8);
            expect(await files("listening-copies")).toEqual(copies);
            const play = () => api.get(shared + "/audio/8").set(header, token(listener)).set("Range", "bytes=0-4");
            await Promise.all([play(), play()].map(req => req.expect(206).expect("Content-Type", /audio\/webm/)));
            await api.get(shared + "/versions/8/comments").set(header, token(listener)).expect(200, []);
            expect(await DemoVersionModel.countDocuments({ demoId: song.id })).toBe(3);
            expect((await files("uploads")).length).toBe(uploads.length + 1);
            expect((await files("listening-copies")).length).toBe(copies.length + 1);
        } finally {
            await new DemoService().deleteDemo(song.id, owner);
        }
        expect(await files("uploads")).toEqual(uploads);
        expect(await files("listening-copies")).toEqual(copies);
    }, 20_000);

    it("hides unapproved tracks and checks their access on every audio request, including after revocation", async () => {
        const owner = id();
        const listener = id();
        const stranger = id();
        const band = await BandModel.create({ name: "Set band", ownerId: owner, memberIds: [owner] });
        const first = await demo(owner, band.id, "First", [listener]);
        const second = await demo(owner, band.id, "Second");
        const foreign = await demo(stranger, band.id, "Foreign");
        const lists = "/api/listening-sets";
        await api.post(lists).set(header, token(owner)).send({ title: "Test set", demoIds: [foreign.song.id] }).expect(400);
        const create = await api.post(lists).set(header, token(owner)).send({
            title: "Test set", demoIds: [second.song.id, first.song.id]
        }).expect(201);
        const path = lists + "/shared/" + create.body.path.split("/").pop();
        const get = (user: string) => api.get(path).set(header, token(user));
        const getAudio = (songId: string) => api.get(path + "/tracks/" + songId + "/audio/1").set(header, token(listener));
        expect((await get(owner).expect(200)).body.tracks.map((track: { id: string }) => track.id))
            .toEqual([second.song.id, first.song.id]);
        expect((await get(listener).expect(200)).body).toEqual({
            title: "Test set", tracks: [{ id: first.song.id, title: "First", versionNumber: 1 }]
        });
        await get(stranger).expect(404);
        await getAudio(second.song.id).expect(404);
        const audio = listeningCopyPath(first.mix.id);
        await mkdir("listening-copies", { recursive: true });
        await writeFile(audio, "audio fixture");
        try {
            await getAudio(first.song.id).set("Range", "bytes=0-4").expect(206);
            await first.song.updateOne({ $pull: { listenerIds: listener } });
            await getAudio(first.song.id).expect(404);
            await first.song.updateOne({ $addToSet: { listenerIds: listener } });
            await api.delete(lists + "/" + create.body.id).set(header, token(listener)).expect(404);
            await api.delete(lists + "/" + create.body.id).set(header, token(owner)).expect(204);
            await getAudio(first.song.id).expect(404);
            await api.get("/api/shared/" + first.shareToken).set(header, token(listener)).expect(200);
        } finally {
            await rm(audio, { force: true });
        }
    });

    it("allows one of two concurrent playlist edits with the same revision", async () => {
        const owner = id();
        const band = await BandModel.create({ name: "Editor", ownerId: owner, memberIds: [owner] });
        const { song } = await demo(owner, band.id, "A mix");
        const lists = "/api/listening-sets";
        const data = { title: "Set", demoIds: [song.id] };
        const { body: created } = await api.post(lists).set(header, token(owner)).send(data).expect(201);
        const update = (title: string) => api.patch(lists + "/" + created.id).set(header, token(owner))
            .send({ ...data, title, revision: created.revision });
        const results = await Promise.all([update("One"), update("Two")]);
        expect(results.map(response => response.status).sort()).toEqual([200, 409]);
        expect((await api.get(lists).set(header, token(owner)).expect(200)).body.sets[0]).toMatchObject({
            title: results.find(response => response.status === 200)!.body.title,
            revision: created.revision + 1
        });
    });

    it("restricts anonymous listening to an explicit, revocable personal link", async () => {
        const owner = id(), outsider = id();
        const band = await BandModel.create({ name: "Personal", personal: true, ownerId: owner, memberIds: [owner] });
        const { song, mix, shareToken } = await demo(owner, band.id, "Personal mix");
        const share = "/api/demos/" + song.id + "/share";
        const manage = share + "/listen";
        const enable = () => api.put(manage).set(header, token(owner)).expect(200);
        await api.put(manage).expect(401);
        await api.put(manage).set(header, token(outsider)).expect(403);
        await api.get("/api/shared/listen/" + shareToken).expect(404);
        await api.get(share).set(header, token(owner)).expect(200, { path: "/s/" + shareToken, listenPath: null });
        const [one, two] = await Promise.all([enable(), enable()]);
        expect(one.body.path).toMatch(/^\/listen\/[\w-]{43}$/);
        expect(one.body).toEqual(two.body);
        const url = "/api/shared" + one.body.path;
        const meta = await api.get(url).expect(200);
        expect(Object.keys(meta.body).sort()).toEqual(["createdAt", "title", "versionNumber"]);
        expect(meta.headers["cache-control"]).toContain("no-store");
        await api.get("/api/shared/" + shareToken).expect(401);
        await api.get(url + "/reaction").expect(401);
        await api.get(url + "/versions/1/comments").expect(401);
        await api.get("/api/demos/" + song.id + "/versions/1/download").expect(401);
        await api.get("/api/demos/" + song.id + "/versions/1/download").set(header, token(outsider)).expect(403);
        await mix.updateOne({ audioPath: recording });
        try {
            await api.get(url + "/audio/1").set("Range", "bytes=0-63").expect(206).expect("Content-Type", /audio\/webm/);
            await api.get(url + "/audio/2").expect(404);
            await band.updateOne({ personal: false });
            await api.put(manage).set(header, token(owner)).expect(403);
            await api.get(url).expect(404);
            await api.get(url + "/audio/1").expect(404);
            await band.updateOne({ personal: true });
            await api.delete(manage).set(header, token(owner)).expect(204);
            await api.get(url).expect(404);
            await api.get(url + "/audio/1").expect(404);
            expect((await enable()).body.path).not.toEqual(one.body.path);
            await api.get("/api/shared/" + shareToken).set(header, token(owner)).expect(200);
            await api.delete(share).set(header, token(owner)).expect(204);
            const library = await api.get("/api/demos").set(header, token(owner)).expect(200);
            expect(library.body[0].shared).toBe(true);
            expect(library.body[0]).not.toHaveProperty("listenToken");
        } finally {
            await new DemoService().deleteDemo(song.id, owner);
        }
    }, 20_000);

    it("preserves omitted fields on PATCH and clears optional fields on PUT", async () => {
        const owner = id();
        const band = await BandModel.create({ name: "Edits", ownerId: owner, memberIds: [owner] });
        const { song } = await demo(owner, band.id, "Original");
        const url = "/api/demos/" + song.id;
        await api.patch(url).set(header, token(owner)).send({ tempo: 90, key: "C" }).expect(200);
        const edited = await api.patch(url).set(header, token(owner)).send({ title: "New", bandId: id() }).expect(200);
        expect(edited.body).toMatchObject({ title: "New", description: "Test", bandId: band.id, tempo: 90, key: "C" });
        await api.put(url).set(header, token(owner)).send({ title: "Final", description: "Updated" }).expect(200);
        const saved = await DemoModel.findById(song.id).lean();
        expect(saved).toMatchObject({ title: "Final", description: "Updated" });
        expect(saved).not.toHaveProperty("tempo");
        expect(saved).not.toHaveProperty("key");
    });

    it.each(["enable", "approve", "remove", "set", "restore", "patch", "put", "delete", "react"])("rejects a stale %s after membership is lost mid-request", async operation => {
        const owner = id(), creator = id(), listener = id();
        const band = await BandModel.create({ name: "Removal race", ownerId: owner, memberIds: [owner, creator] });
        const { song, mix, shareToken } = await demo(operation === "react" ? owner : creator, band.id, "Race", operation === "remove" ? [listener] : []);
        if (operation === "enable") await song.updateOne({ $unset: { shareToken: 1 } });
        if (operation === "approve") await song.updateOne({ pendingIds: [listener] });
        const uploads = (await readdir("uploads")).sort();
        await mkdir("listening-copies", { recursive: true });
        const copies = (await readdir("listening-copies")).sort();
        if (operation === "restore") {
            await mix.updateOne({ audioPath: recording });
            const latest = await DemoVersionModel.create({
                demoId: song.id, versionNumber: 2, audioPath: recording, changeNote: "Latest"
            });
            song.currentVersionId = latest._id;
            await song.save();
        }

        const original = mongoose.connection.transaction.bind(mongoose.connection);
        const barrier = vi.spyOn(mongoose.connection, "transaction").mockImplementationOnce((callback, options) => {
            let removed = false;
            return original(async session => {
                if (!removed) {
                    await BandModel.exists({ _id: band.id }).session(session);
                    await BandModel.updateOne({ _id: band.id }, { $pull: { memberIds: creator } });
                    removed = true;
                }
                return callback(session);
            }, options);
        });
        const share = "/api/demos/" + song.id + "/share";
        const grant = share + "/listeners/" + listener;
        try {
            const change = operation === "enable" ? api.put(share)
                : operation === "patch" ? api.patch("/api/demos/" + song.id).send({ title: "Edited" })
                : operation === "put" ? api.put("/api/demos/" + song.id).send({ title: "Edited", description: "New" })
                : operation === "delete" ? api.delete("/api/demos/" + song.id)
                : operation === "react" ? api.put("/api/shared/" + shareToken + "/reaction").send({ kind: "fire" })
                : operation === "approve" ? api.put(grant)
                : operation === "remove" ? api.delete(grant)
                : operation === "restore" ? api.post("/api/demos/" + song.id + "/versions/1/restore")
                    .send({ currentVersionId: song.currentVersionId })
                : api.post("/api/listening-sets").send({ title: "Test", demoIds: [song.id] });
            await change.set(header, token(creator)).expect(operation === "set" ? 400 : 403);
            expect(barrier).toHaveBeenCalledOnce();
        } finally {
            barrier.mockRestore();
        }
        const saved = await DemoModel.findById(song.id).select("+shareToken +listenerIds +pendingIds");
        expect(saved?.title).toBe("Race");
        expect(await DemoVersionModel.exists({ _id: mix.id })).toBeTruthy();
        expect(await mongoose.connection.collection("reactions").countDocuments({ demoId: song._id })).toBe(0);
        expect(!!saved?.shareToken).toBe(operation !== "enable");
        expect(saved?.listenerIds?.map(String)).toEqual(operation === "remove" ? [listener] : []);
        if (operation === "approve") expect(saved?.pendingIds?.map(String)).toEqual([listener]);
        if (operation === "restore") {
            expect(saved?.currentVersionId).toEqual(song.currentVersionId);
            expect((await readdir("uploads")).sort()).toEqual(uploads);
            expect((await readdir("listening-copies")).sort()).toEqual(copies);
        }
        expect((await api.get("/api/listening-sets").set(header, token(creator))).body.sets).toEqual([]);
    });

    it.each(["leave", "removal"])("lets a creator revoke sharing after band %s", async departure => {
        const owner = id();
        const creator = id();
        const listener = id();
        const requester = id();
        const band = await BandModel.create({ name: "Former band", ownerId: owner, memberIds: [owner, creator] });
        const { song, shareToken } = await demo(creator, band.id, "Still shared", [listener]);
        const share = "/api/demos/" + song.id + "/share";
        const link = "/api/shared/" + shareToken;
        const { body: set } = await api.post("/api/listening-sets").set(header, token(creator))
            .send({ title: "Former band's set", demoIds: [song.id] }).expect(201);
        const setLink = "/api/listening-sets/shared/" + set.path.split("/").pop();
        if (departure === "leave") {
            await api.post("/api/bands/" + band.id + "/leave").set(header, token(creator)).expect(204);
        } else {
            await api.delete("/api/bands/" + band.id + "/members/" + creator).set(header, token(owner)).expect(204);
        }

        await api.get("/api/review").set(header, token(creator)).expect(200, [
            { id: song.id, title: song.title, formerBand: true }
        ]);
        await api.get("/api/review").set(header, token(owner)).expect(200, []);
        await api.get(share).set(header, token(creator)).expect(403);
        await api.put(share).set(header, token(creator)).expect(403);
        await api.get(share + "/listeners").set(header, token(creator)).expect(403);
        await api.delete(share).set(header, token(owner)).expect(403);
        await api.delete(share).set(header, token(listener)).expect(403);
        await api.get(link).set(header, token(listener)).expect(200);
        await api.get(setLink).set(header, token(listener)).expect(200);
        const lists = "/api/listening-sets";
        const data = { title: "Another set", demoIds: [song.id] };
        expect((await api.get(lists).set(header, token(creator)).expect(200)).body.demos).toEqual([]);
        await api.post(lists).set(header, token(creator)).send(data).expect(400);
        await api.patch(lists + "/" + set.id).set(header, token(creator))
            .send({ ...data, revision: set.revision }).expect(400);
        await api.get(setLink).set(header, token(listener)).expect(200);

        const [revoked, requested] = await Promise.all([
            api.delete(share).set(header, token(creator)).expect(204),
            api.post(link + "/request").set(header, token(requester))
        ]);
        expect(revoked.status).toBe(204);
        expect([202, 404]).toContain(requested.status);
        const saved = await DemoModel.findById(song.id).select("+shareToken +listenerIds +pendingIds").lean();
        expect(saved).toBeTruthy();
        expect(saved?.shareToken).toBeUndefined();
        expect(saved?.pendingIds).toBeUndefined();
        expect(saved?.listenerIds).toBeUndefined();
        await api.get(link).set(header, token(listener)).expect(404);
        await api.get(setLink).set(header, token(listener)).expect(404);
        await api.get("/api/review").set(header, token(creator)).expect(200, []);
    });

    it("keeps timestamps and review activity scoped to their mix and reports only listener feedback", async () => {
        const owner = id();
        const listener = id();
        const band = await BandModel.create({ name: "Review band", ownerId: owner, memberIds: [owner] });
        const { song, mix, shareToken } = await demo(owner, band.id, "Review me", [listener]);
        const thread = "/api/shared/" + shareToken + "/versions/1/comments";
        await song.updateOne({ $addToSet: { pendingIds: id() } });
        await api.post(thread).set(header, token(listener)).send({ text: "Beyond the mix", atSeconds: 31 }).expect(400);
        const { body: comment } = await api.post(thread).set(header, token(listener)).send({ text: "Intro", atSeconds: 0 }).expect(201);
        expect(comment.atSeconds).toBe(0);
        const library = "/api/demos/" + song.id + "/versions/1";
        await api.post(library + "/comments").set(header, token(owner)).send({ text: "Band only" }).expect(201);
        expect((await api.get(library + "/listener-comments").set(header, token(owner)).expect(200)).body[0])
            .toMatchObject({ atSeconds: 0, text: "Intro" });
        await api.put("/api/review/" + song.id).set(header, token(owner)).send({ active: true, versionId: mix.id }).expect(204);
        const inbox = (user: string) => api.get("/api/review").set(header, token(user)).expect(200);
        expect((await inbox(listener)).body).toEqual([]);
        expect((await inbox(owner)).body).toMatchObject([{
            id: song.id, reviewActive: true, pending: 1, feedback: [{ version: 1, count: 1 }]
        }]);
        const next = await DemoVersionModel.create({
            demoId: song.id, versionNumber: 2, audioPath: "other.mp3", changeNote: "Next"
        });
        await song.updateOne({ currentVersionId: next.id });
        await api.post(thread).set(header, token(listener)).send({ text: "Outdated", atSeconds: 0 }).expect(409);
        await api.put("/api/review/" + song.id).set(header, token(owner)).send({ active: false, versionId: mix.id }).expect(409);
        expect((await inbox(owner)).body).toMatchObject([{ reviewActive: false, feedback: [{ version: 1, count: 1 }] }]);
    });
});
