import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import app from "../src/app.js";
import { Release } from "../src/models/release.js";
import { remove } from "../src/services/bandManagement.js";
import * as artworkService from "../src/services/releaseArtwork.js";
import { AuthService } from "../src/services/auth.js";
import { BandModel } from "../src/models/bandModel.js";
import { DemoModel } from "../src/models/demoModel.js";
import { DemoVersionModel } from "../src/models/demoVersionModel.js";
import { UserModel } from "../src/models/userModel.js";
import { makeTestRecording, removeTestRecording } from "./recordingFixture.js";

vi.mock("../src/config/env.js", () => ({
    env: { jwtSecret: "demoroom-test-secret-for-signed-tokens", jwtExpiresIn: "15m" }
}));

const uri = process.env.TEST_MONGODB_URI;
const api = request(app);
const token = (sub: string) => "Bearer " + new AuthService().createToken({ sub, email: sub + "@example.test" });
const owner = new mongoose.Types.ObjectId().toString();
const member = new mongoose.Types.ObjectId().toString();
const stranger = new mongoose.Types.ObjectId().toString();
const auth = "Authorization";

describe.skipIf(!uri)("Release tracklists and cover art", () => {
    let path: string;
    let bandId: string;
    let dbName: string;
    let recording: string;

    beforeAll(async () => {
        recording = await makeTestRecording();
        dbName = "releases_test_" + randomUUID();
        await mongoose.connect(uri!, { dbName });
        await UserModel.insertMany([owner, member, stranger].map(_id => ({
            _id, username: "Release fixture", email: _id + "@example.test", passwordHash: "fixture"
        })));
    });

    afterAll(async () => {
        await removeTestRecording(recording);
        await mongoose.connection.dropDatabase();
        await mongoose.disconnect();
    });

    beforeEach(async () => {
        const band = await BandModel.create({ name: "Duo", ownerId: owner, memberIds: [owner, member] });
        bandId = band.id;
        path = "/api/bands/" + bandId + "/releases";
    });

    async function demoWithMix(workspace = bandId) {
        const demo = await DemoModel.create({ title: "Source title", description: "Original", userId: owner, bandId: workspace });
        const mix = await DemoVersionModel.create({ demoId: demo.id, versionNumber: 1, changeNote: "First", audioPath: "sample.mp3" });
        await demo.updateOne({ currentVersionId: mix.id });
        return { demo, mix, track: { title: "Release title", demoId: demo.id, versionId: mix.id } };
    }

    async function draft() {
        return (await api.post(path).set(auth, token(owner)).send({}).expect(201)).body;
    }

    function save(id: string) {
        return api.put(path + "/" + id).set(auth, token(owner));
    }

    async function catalogue() {
        return (await api.get(path).set(auth, token(owner)).expect(200)).body;
    }

    it("moves a release only to an authorized band with recordings from that workspace", async () => {
        const destination = await BandModel.create({ name: "Other project", ownerId: owner, memberIds: [owner, member] });
        const closed = await BandModel.create({ name: "Closed", ownerId: stranger, memberIds: [stranger] });
        const original = await demoWithMix();
        const target = await demoWithMix(destination.id);
        const release = (await api.post(path).set(auth, token(owner))
            .send({ title: "New EP", type: "EP", tracks: [original.track] }).expect(201)).body;
        const changes = { revision: release.revision, destinationBandId: destination.id };
        await save(release._id).send({ ...changes, destinationBandId: closed.id }).expect(404);
        await save(release._id).send(changes).expect(400);
        await save(release._id).send({ ...changes, tracks: [target.track] }).expect(200);
        expect((await catalogue()).releases).toEqual([]);
        const next = "/api/bands/" + destination.id + "/releases";
        const summary = await api.get(next + "/summary").set(auth, token(member)).expect(200);
        expect(summary.body).toEqual([expect.objectContaining({ _id: release._id, title: "New EP", type: "EP" })]);
        await api.get(next + "/summary").set(auth, token(stranger)).expect(404);
        await api.get("/api/demos/" + target.demo.id).set(auth, token(member)).expect(200)
            .expect(result => expect(result.body.artist).toEqual({ name: "Other project", bandId: destination.id }));
    });

    it("pages only authorized demos and scopes polling to the requested membership", async () => {
        const {demo} = await demoWithMix();
        await DemoModel.insertMany(Array.from({length: 100}, (_, i) =>
            ({title: "Extra " + i, description: "Test", userId: owner, bandId})));
        const url = "/api/demos?pageSize=100&workspace=" + bandId;
        const first = (await api.get(url).set(auth,token(member)).expect(200)).body;
        expect(first.items).toHaveLength(100);
        const last = (await api.get(url + "&before=" + first.before).set(auth, token(member)).expect(200)).body;
        expect(last.before).toBeNull();
        expect(last.items.map((row: any) => row._id)).toEqual([demo.id]);
        expect((await api.get(url).set(auth,token(stranger)).expect(200)).body.items).toEqual([]);
        const poll = (ids: string[]) => api.post("/api/demos/sync-status").set(auth, token(member)).send({ids});
        await poll(["bad"]).expect(400);
        await poll(Array(101).fill(demo.id)).expect(400);
        expect((await poll([demo.id]).expect(200)).body).toEqual([{_id:demo.id,title:demo.title,currentVersionNumber:1}]);
        await BandModel.updateOne({_id:bandId},{$pull:{memberIds:member}});
        expect((await poll([demo.id]).expect(200)).body).toEqual([]);
    });

    it("returns current and pinned recordings without loading unrelated history", async () => {
        const {demo,track,mix} = await demoWithMix();
        const release = await draft();
        await save(release._id).send({revision:release.revision,tracks:[track]}).expect(200);
        const newer = await DemoVersionModel.insertMany([2,3].map(versionNumber =>
            ({demoId:demo.id, versionNumber, audioPath:"unused.mp3", changeNote:"new"})));
        await demo.updateOne({currentVersionId:newer[1]!.id});
        const summary = await api.get(path+"?mixes=selected").set(auth,token(member)).expect(200);
        expect(summary.body.demos[0].versions.map((v: any) => v._id)).toEqual([newer[1]!.id,mix.id]);
        expect((await catalogue()).demos[0].versions).toHaveLength(3);
        await api.get(path+"?mixes=selected").set(auth,token(stranger)).expect(404);
    });

    it("rotates desktop credentials, scopes downloads, follows only opted-in mixes, and rechecks membership", async () => {
        const { demo, mix, track } = await demoWithMix();
        await mix.updateOne({ audioPath: recording });
        const release = await draft();
        await save(release._id).send({ revision: release.revision, title: "Test", type: "EP", tracks: [track] }).expect(200);
        const url = "/api/sync/release/" + release._id;
        const connect = async (target: string, latest: boolean) => {
            const result = await api.post(target).set(auth, token(member)).send({ latest }).expect(200);
            return "Sync " + result.body.token;
        };
        const read = (key: string, suffix = "manifest") => api.get("/api/sync/" + suffix).set(auth, key);
        await api.post(url).set(auth, token(stranger)).send({ latest: true }).expect(404);
        const pinned = await connect(url, false);
        await read(pinned, "audio/" + mix.id).set("Range", "bytes=0-9").expect(206);
        await api.get(path).set(auth, pinned).expect(401);
        const next = await DemoVersionModel.create({ demoId: demo.id, versionNumber: 2, changeNote: "new", audioPath: recording });
        await demo.updateOne({ currentVersionId: next.id });
        expect((await read(pinned).expect(200)).body.tracks[0].id).toBe(mix.id);
        await read(pinned, "audio/" + next.id).expect(404);
        const latest = await connect(url, true);
        await read(pinned).expect(401);
        expect((await read(latest).expect(200)).body.tracks[0].id).toBe(next.id);
        const single = await connect("/api/sync/demo/" + demo.id, true);
        expect((await read(single).expect(200)).body.title).toBe(demo.title);
        await api.delete(url).set(auth, token(member)).expect(204);
        await read(latest).expect(401);
        await BandModel.updateOne({ _id: bandId }, { $pull: { memberIds: member } });
        await read(single, "audio/" + next.id).expect(404);
    });

    it("reopens the saved order and independent track titles with pinned mixes after reconnecting", async () => {
        const { demo, mix, track } = await demoWithMix();
        let release = await draft();
        const working = { title: "Working title" };
        const submitted = { ...track, demoId: track.demoId.toUpperCase(), versionId: track.versionId.toUpperCase() };
        release = (await save(release._id).send({ revision: release.revision, tracks: [submitted, working] }).expect(200)).body;
        const edited = { ...track, title: "Final title" };
        await save(release._id).send({ revision: release.revision, tracks: [working, edited] }).expect(200);
        const next = await DemoVersionModel.create({ demoId: demo.id, versionNumber: 2, changeNote: "Second", audioPath: "sample2.mp3", durationSeconds: 127.5 });
        await demo.updateOne({ currentVersionId: next.id });
        await mongoose.disconnect();
        await mongoose.connect(uri!, { dbName });
        const list = await catalogue();
        expect(list.releases[0].tracks).toEqual([working, edited]);
        expect(Date.parse(list.releases[0].updatedAt)).toBeGreaterThan(0);
        expect(list.demos).toContainEqual({ _id: demo.id, title: "Source title", currentVersionId: next.id,
            versions: [{ _id: next.id, versionNumber: 2, durationSeconds: 127.5 }, { _id: mix.id, versionNumber: 1 }] });
        expect(await DemoModel.findById(demo.id)).toMatchObject({ title: "Source title", description: "Original" });
        expect(await DemoVersionModel.findById(mix.id)).toMatchObject({ audioPath: "sample.mp3", versionNumber: 1 });
    });

    it("rejects a stale draft without overwriting tracks from a newer save", async () => {
        const release = await draft();
        const loaded = (await catalogue()).releases[0];
        const first = [{ title: "First save" }, { title: "Second track" }];
        const updated = (await save(release._id).send({ revision: loaded.revision, tracks: first }).expect(200)).body;
        expect(updated.revision).toBe(loaded.revision + 1);
        await save(release._id).send({ revision: loaded.revision, tracks: [...first].reverse() }).expect(409);
        expect((await catalogue()).releases[0].tracks).toEqual(first);
    });

    it("requires a loaded revision for track and artwork changes", async () => {
        const release = await draft();
        await save(release._id).send({ tracks: [{ title: "Unknown revision" }] }).expect(400);
        await save(release._id).send({ crop: null }).expect(400);
        await save(release._id).send({ title: "Legacy metadata edit" }).expect(200);
    });

    it("keeps a saved track editable after deleting its source recording", async () => {
        const { demo, track } = await demoWithMix();
        const release = await draft();
        const saved = (await save(release._id).send({ revision: release.revision, tracks: [track] }).expect(200)).body;
        await DemoModel.deleteOne({ _id: demo.id });
        const renamed = { ...track, title: "Surviving title" };
        await save(release._id).send({ revision: saved.revision, tracks: [renamed] }).expect(200);
        const list = await catalogue();
        expect(list.releases[0].tracks).toEqual([renamed]);
        expect(list.demos).toEqual([]);
    });

    it("rejects newly linked tracks with missing sources, foreign sources or mismatched mixes", async () => {
        const foreign = await BandModel.create({ name: "Other", ownerId: owner, memberIds: [owner] });
        const { track: outside } = await demoWithMix(foreign.id);
        const { track } = await demoWithMix();
        const { mix } = await demoWithMix();
        const release = await draft();
        await save(release._id).send({ revision: release.revision, tracks: [outside] }).expect(400).expect(({ body }) => {
            expect(body.message).toBe("Choose a demo from this workspace.");
        });
        await save(release._id).send({ revision: release.revision, tracks: [{ ...track, versionId: mix.id }] }).expect(400).expect(({ body }) => {
            expect(body.message).toBe("Choose a mix belonging to this demo.");
        });
        await save(release._id).send({ revision: release.revision, tracks: [{ ...track, demoId: new mongoose.Types.ObjectId().toString() }] }).expect(400);
    });

    function artwork(release: { _id: string; revision: number }, buffer: Buffer, credentials = token(owner)) {
        return api.put(path + "/" + release._id).set(auth, credentials)
            .field("draft", JSON.stringify({ revision: release.revision, crop: { x: 1, y: 0, zoom: 1 } }))
            .attach("artwork", buffer, "cover.png");
    }

    // Solid-color 1 × 1 GIF. Its supported container and small dimensions are tested independently.
    const gif = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

    it.each(["create", "edit"])("blocks a draft %s when membership is revoked during artwork processing", async action => {
        const { default: sharp } = await import("sharp");
        const sample = await sharp({ create: { width: 256, height: 256, channels: 3, background: "red" } }).png().toBuffer();
        const release = action === "edit"
            ? (await api.post(path).set(auth, token(member)).send({ title: "Existing draft" }).expect(201)).body
            : undefined;
        const crop = artworkService.cropArtwork;
        const barrier = vi.spyOn(artworkService, "cropArtwork").mockImplementationOnce(async (...args) => {
            const output = await crop(...args);
            await remove(bandId, owner, member);
            return output;
        });

        try {
            const result = release
                ? await artwork(release, sample, token(member))
                : await api.post(path).set(auth, token(member))
                    .field("draft", JSON.stringify({ title: "Unauthorized draft", crop: { x: 0, y: 0, zoom: 1 } }))
                    .attach("artwork", sample, "cover.png");
            expect(barrier).toHaveBeenCalledOnce();
            expect(result.status).toBe(404);
            expect(result.body).toEqual({ message: "Workspace unavailable" });
            const rows = await Release.find({ bandId }).select("+cover +coverSource");
            expect(rows).toHaveLength(release ? 1 : 0);
            if (release) {
                expect(rows[0]?.get("__v")).toBe(release.revision);
                expect(rows[0]?.title).toBe("Existing draft");
                expect(rows[0]?.cover).toBeUndefined();
                expect(rows[0]?.coverSource).toBeUndefined();
            }
        } finally {
            barrier.mockRestore();
        }
    });

    it("stores, crops, replaces and removes artwork with no metadata in the private cover", async () => {
        // SVG fixture generation is confined to the test. The upload is a PNG.
        const { default: sharp } = await import("sharp");
        const red = await sharp({ create: { width: 512, height: 256, channels: 3, background: "red" } })
            .composite([{ input: Buffer.from('<svg width="256" height="256"><rect width="256" height="256" fill="blue"/></svg>'), left: 256, top: 0 }])
            .withMetadata({ density: 90 }).png().toBuffer();
        const green = await sharp({ create: { width: 256, height: 256, channels: 3, background: "green" } }).png().toBuffer();
        let release = await draft();
        release = (await artwork(release, red).expect(200)).body;
        await mongoose.disconnect();
        await mongoose.connect(uri!, { dbName });
        const cover = path + "/" + release._id + "/cover";
        const exportCover = cover + "?revision=" + release.revision;
        await api.get(exportCover).set(auth, token(member)).expect(200);
        await api.get(exportCover).set(auth, token(stranger)).expect(404);
        const fetched = await api.get(cover).set(auth, token(member)).expect(200).expect("Content-Type", /image\/jpeg/);
        const metadata = await sharp(fetched.body).metadata();
        expect(metadata.width).toBe(metadata.height);
        expect(metadata.exif).toBeUndefined();
        const { dominant } = await sharp(fetched.body).stats();
        expect(dominant.b).toBeGreaterThan(dominant.r);
        release = (await save(release._id).send({ revision: release.revision, crop: { x: 0, y: 0, zoom: 1 } }).expect(200)).body;
        const repositioned = await api.get(cover).set(auth, token(member)).expect(200);
        await api.get(exportCover).set(auth, token(member)).expect(409);
        const { dominant: left } = await sharp(repositioned.body).stats();
        expect(left.r).toBeGreaterThan(left.b);
        release = (await artwork(release, green).expect(200)).body;
        const replaced = await api.get(cover).set(auth, token(member)).expect(200);
        const { dominant: replacement } = await sharp(replaced.body).stats();
        expect(replacement.g).toBeGreaterThan(replacement.r);
        await save(release._id).send({ revision: release.revision, crop: null }).expect(200);
        await api.get(cover).set(auth, token(owner)).expect(404);
    });

    it("features the latest album and builds its private default artwork in track order", async () => {
        const { default: sharp } = await import("sharp");
        const art = (background: string) => sharp({ create: { width: 256, height: 256, channels: 3, background } })
            .png().toBuffer();
        const tracks = [];
        for (const colour of ["red", "blue", "green"]) {
            const { track } = await demoWithMix();
            tracks.push(track);
            const single = (await api.post(path).set(auth, token(owner)).send({ title: colour, tracks: [track] }).expect(201)).body;
            await artwork(single, await art(colour)).expect(200);
        }
        const album = (await api.post(path).set(auth, token(owner))
            .send({ title: "Featured", type: "Album", tracks }).expect(201)).body;
        expect(album.automaticCover).toBe(true);
        await api.get(path + "/latest").set(auth, token(member)).expect(200).expect(response => {
            expect(response.body).toMatchObject({ _id: album._id, title: "Featured", automaticCover: true });
        });
        await api.get(path + "/latest").set(auth, token(stranger)).expect(404);
        const cover = path + "/" + album._id + "/cover";
        const { body } = await api.get(cover + "?revision=" + album.revision).set(auth, token(member)).expect(200);
        await api.get(cover).set(auth, token(stranger)).expect(404);
        await api.get(cover + "/source").set(auth, token(owner)).expect(404);
        const readTile = async (left: number, top: number) => {
            const raw = await sharp(body).extract({ left, top, width: 1, height: 1 }).raw().toBuffer();
            return [...raw].indexOf(Math.max(...raw));
        };
        expect(await readTile(192, 384)).toBe(0);
        expect(await readTile(576, 192)).toBe(2);
        expect(await readTile(576, 576)).toBe(1);
        const custom = (await artwork(album, await art("yellow")).expect(200)).body;
        expect(custom.automaticCover).toBeUndefined();
        const manual = await api.get(cover).set(auth, token(member)).expect(200);
        const { dominant } = await sharp(manual.body).stats();
        expect(dominant.r).toBeGreaterThan(230);
        expect(dominant.g).toBeGreaterThan(230);
    });

    it("preserves the cover when a replacement has an unsupported type, invalid dimensions or exceeds the file limit", async () => {
        const { default: sharp } = await import("sharp");
        const sample = await sharp({ create: { width: 256, height: 256, channels: 3, background: "red" } }).png().toBuffer();
        const undersized = await sharp({ create: { width: 32, height: 32, channels: 3, background: "red" } }).png().toBuffer();
        const release = (await artwork(await draft(), sample).expect(200)).body;
        const cover = path + "/" + release._id + "/cover";
        const before = (await api.get(cover).set(auth, token(owner)).expect(200)).body;
        await artwork(release, gif).expect(400);
        await artwork(release, undersized).expect(400);
        await artwork(release, Buffer.alloc(8 * 1024 * 1024 + 1)).expect(413);
        const after = (await api.get(cover).set(auth, token(owner)).expect(200)).body;
        expect(after).toEqual(before);
    });

    it("restricts artwork reads to current members and edits to the creator", async () => {
        const release = await draft();
        const item = path + "/" + release._id;
        const { default: sharp } = await import("sharp");
        const sample = await sharp({ create: { width: 256, height: 256, channels: 3, background: "red" } }).png().toBuffer();
        await artwork(release, sample).expect(200);
        await api.get(item + "/cover/source").set(auth, token(owner)).expect(200);
        await api.get(item + "/cover").expect(401);
        await api.get(item + "/cover").set(auth, token(stranger)).expect(404);
        for (const suffix of ["/cover/source", "/cover/SOURCE", "/cover/source/"]) {
            await api.get(item + suffix).set(auth, token(member)).expect(404);
            await api.get(item + suffix).set(auth, token(owner)).expect(200);
        }
        await artwork(release, gif, token(member)).expect(404);
        await api.put(item).set(auth, token(stranger)).send({ tracks: [{ title: "Unauthorized" }] }).expect(404);
    });
});
