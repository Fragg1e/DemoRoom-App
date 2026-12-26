import { ensureListeningCopy, listeningCopyPath, removeListeningCopy } from "../src/services/listeningCopy.js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import express from "express";
import request from "supertest";
import { DemoController } from "../src/controllers/demo.js";
import { BandModel } from "../src/models/bandModel.js";
import { remove } from "../src/services/bandManagement.js";
import { VersionController } from "../src/controllers/version.js";
import { audioUpload } from "../src/middleware/audioUpload.js";
import { errorHandler } from "../src/middleware/errorHandler.js";
import { copyFile, stat, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { ensureVersionIndex } from "../src/config/database.js";
import { DemoModel } from "../src/models/demoModel.js";
import { DemoVersionModel } from "../src/models/demoVersionModel.js";
import { DemoVersionService } from "../src/services/demoVersionService.js";
import { DemoService } from "../src/services/demoService.js";

const exec = promisify(execFile);
const uri = process.env.TEST_MONGODB_URI;
const database = `demoroom_test_${randomUUID().replaceAll("-", "")}`;
const service = new DemoVersionService();
const upload = `uploads/${database}.mp3`;
const userId = new mongoose.Types.ObjectId();
const bandId = new mongoose.Types.ObjectId();

const app = express();
const versionController = new VersionController();
app.use((req, _res, next) => {
    req.user = { sub: userId.toString(), email: "uploader@example.test" };
    next();
});
app.post("/", audioUpload.single("audio"), new DemoController().createDemo);
app.post("/:id/versions", versionController.requireBandMember, audioUpload.single("audio"), versionController.createVersion);
app.use(errorHandler);

function unknownDeleteResult() {
    const error = new mongoose.mongo.MongoServerError({ message: "Commit response interrupted" });
    error.addErrorLabel("UnknownTransactionCommitResult");
    return error;
}

async function makeDemo() {
    return DemoModel.create({ title: "Test", description: "Test recording", userId, bandId });
}

async function inspectMp3(file: string) {
    const { stdout } = await exec("ffprobe", [
        "-v", "error", "-select_streams", "a:0", "-show_streams", "-show_format",
        "-of", "json", file
    ]);
    return JSON.parse(stdout);
}

async function copies() {
    return (await readdir("listening-copies").catch(() => [])).sort();
}

describe.skipIf(!uri)("Version publication on a replica set", () => {
    beforeAll(async () => {
        await mongoose.connect(uri!, { dbName: database, serverSelectionTimeoutMS: 5000 });
        await DemoModel.init();
        await BandModel.create({ _id: bandId, name: "Publication test band", ownerId: userId, memberIds: [userId] });
        await ensureVersionIndex();
        await mkdir("uploads", { recursive: true });
    });

    afterAll(async () => {
        const versions = await DemoVersionModel.find().select("_id");
        for (const version of versions) {
            await removeListeningCopy(version.id);
        }
        await rm(upload, { force: true });
        await mongoose.connection.dropDatabase();
        await mongoose.disconnect();
    });

    it("skips duplicate diagnostics when the version index already exists", async () => {
        const scan = vi.spyOn(DemoVersionModel, "aggregate");
        try {
            await ensureVersionIndex();
            expect(scan).not.toHaveBeenCalled();
        } finally {
            scan.mockRestore();
        }
    });

    it("stops the index migration when duplicate version numbers already exist", async () => {
        await DemoVersionModel.collection.dropIndex("unique_demo_version_number");
        expect((await DemoVersionModel.collection.indexes()).map(index => index.name)).toEqual(["_id_", "audioHash_1"]);
        const demoId = new mongoose.Types.ObjectId();
        const versionNumbers = Array.from({ length: 11 }, (_, i) => i + 1);
        await DemoVersionModel.collection.insertMany(versionNumbers.flatMap(versionNumber =>
            ["First", "Duplicate"].map(changeNote => ({
                demoId, versionNumber, audioPath: "recordings/sample.mp3", changeNote
            }))
        ));
        const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
        try {
            await expect(ensureVersionIndex()).rejects.toThrow("Cannot install the unique demo version index");
            for (const versionNumber of versionNumbers) {
                expect(log).toHaveBeenCalledWith(
                    "Duplicate demo version number",
                    { demoId, versionNumber, count: 2 }
                );
            }
            expect((await DemoVersionModel.collection.indexes()).map(index => index.name)).toEqual(["_id_", "audioHash_1"]);
        } finally {
            log.mockRestore();
            await DemoVersionModel.deleteMany({ demoId });
            await ensureVersionIndex();
        }
    });

    it("allocates distinct numbers concurrently and encodes the newest version only on demand", async () => {
        const demo = await makeDemo();
        const results = await Promise.all([
            service.createDemoVersion(demo.id, "recordings/sample.mp3", "First", userId.toString()),
            service.createDemoVersion(demo.id, "recordings/sample.mp3", "Second", userId.toString())
        ]);
        expect(results.map(version => version.versionNumber).sort()).toEqual([1, 2]);
        const newest = results.find(version => version.versionNumber === 2)!;
        expect((await DemoModel.findById(demo.id))?.currentVersionId).toEqual(newest._id);
        const source = await inspectMp3("recordings/sample.mp3");
        const file = listeningCopyPath(newest.id);
        await expect(stat(file)).rejects.toMatchObject({ code: "ENOENT" });
        const first = ensureListeningCopy(newest.id);
        expect(ensureListeningCopy(newest.id)).toBe(first);
        expect(await first).toBe(file);
        const listening = await inspectMp3(file);
        expect(listening.streams[0].codec_name).toBe("opus");
        expect(listening.format.tags?.title).toBeUndefined();
        expect(Math.abs(Number(listening.format.duration) - Number(source.format.duration))).toBeLessThan(0.1);
        await removeListeningCopy(newest.id);
        await expect(stat(file)).rejects.toMatchObject({ code: "ENOENT" });
        await ensureListeningCopy(newest.id);
        await new DemoService().deleteDemo(demo.id, userId.toString());
        for (const version of results) {
            expect(await copies()).not.toContain(`${version.id}.webm`);
        }
    }, 20_000);

    it.each([
        { kind: "initial", snapshot: false, timing: "after validation" },
        { kind: "revision", snapshot: false, timing: "after validation" },
        { kind: "revision", snapshot: true, timing: "after the transaction snapshot" }
    ])("rejects a $kind upload when membership is removed $timing", async ({ kind, snapshot }) => {
        const owner = new mongoose.Types.ObjectId();
        const band = await BandModel.create({ name: "Upload race", ownerId: owner, memberIds: [owner, userId] });
        const existing = kind === "revision"
            ? await service.createDemoWithVersion({
                title: "Existing demo", description: "Test", userId: userId.toString(), bandId: band.id
            }, "recordings/sample.mp3")
            : undefined;
        const before = await copies();
        const originals = (await readdir("uploads")).sort();
        const body = await readFile("recordings/sample.mp3");
        const original = mongoose.connection.transaction.bind(mongoose.connection);
        const barrier = vi.spyOn(mongoose.connection, "transaction").mockImplementationOnce(async (callback, options) => {
            const encoded = (await copies()).filter(file => !before.includes(file));
            expect(encoded).toEqual([]);
            if (!snapshot) {
                await remove(band.id, owner.toString(), userId.toString());
                return original(callback, options);
            }
            let removed = false;
            return original(async session => {
                if (!removed) {
                    expect(await BandModel.exists({ _id: band._id, memberIds: userId }).session(session)).not.toBeNull();
                    await remove(band.id, owner.toString(), userId.toString());
                    removed = true;
                }
                return callback(session);
            }, options);
        });

        try {
            const uploadRequest = existing
                ? request(app).post(`/${existing.demo.id}/versions`).field("changeNote", "Revoked upload")
                : request(app).post("/").field("title", "Revoked upload").field("description", "Test").field("bandId", band.id);
            const response = await uploadRequest.attach("audio", body, "take.mp3");
            expect(barrier).toHaveBeenCalled();
            expect(response.status).toBe(403);
            expect(response.body).toEqual({ message: "You must be a member of this band" });
            expect(await DemoModel.countDocuments({ bandId: band._id })).toBe(existing ? 1 : 0);
            if (existing) {
                expect((await DemoModel.findById(existing.demo.id))?.currentVersionId).toEqual(existing.firstVersion._id);
                expect(await DemoVersionModel.countDocuments({ demoId: existing.demo.id })).toBe(1);
            }
            expect(await copies()).toEqual(before);
            expect((await readdir("uploads")).sort()).toEqual(originals);
        } finally {
            barrier.mockRestore();
            await BandModel.updateOne({ _id: band._id }, { $addToSet: { memberIds: userId } });
            for (const demo of await DemoModel.find({ bandId: band._id })) await new DemoService().deleteDemo(demo.id, userId.toString());
        }
    }, 20_000);

    it("shares identical concurrent uploads and preserves the surviving download after deletion", async () => {
        const body = await readFile("recordings/sample.mp3");
        const uploadDemo = () => request(app).post("/")
            .field("title", "Concurrent").field("description", "Test").field("bandId", bandId.toString())
            .attach("audio", body, "take.mp3").expect(201);
        const [left, right] = await Promise.all([uploadDemo(), uploadDemo()]);
        const a = left.body.firstVersion.audioPath;
        const b = right.body.firstVersion.audioPath;
        const demos = new DemoService();
        try {
            expect(a).not.toBe(b);
            expect(left.body.firstVersion.audioHash).toBeUndefined();
            expect((await stat(a, { bigint: true })).ino).toBe((await stat(b, { bigint: true })).ino);
            await demos.deleteDemo(left.body.demo._id, userId.toString());
            await expect(stat(a)).rejects.toMatchObject({ code: "ENOENT" });
            expect((await readFile(b)).equals(body)).toBe(true);
        } finally {
            await demos.deleteDemo(left.body.demo._id, userId.toString());
            await demos.deleteDemo(right.body.demo._id, userId.toString());
        }
    }, 20_000);

    it("publishes the authenticated member's first and revised uploads", async () => {
        const before = await copies();
        const body = await readFile("recordings/sample.mp3");
        const response = await request(app).post("/")
            .field("title", "Authorized upload").field("description", "Test").field("bandId", bandId.toString())
            .attach("audio", body, "take.mp3").expect(201);
        const demoId = response.body.demo._id;
        try {
            const revised = await request(app).post("/" + demoId + "/versions")
                .field("changeNote", "Second mix").attach("audio", body, "take.mp3").expect(201);
            expect(revised.body.versionNumber).toBe(2);
            expect((await DemoModel.findById(demoId))?.currentVersionId?.toString()).toBe(revised.body._id);
            expect((await readFile(revised.body.audioPath)).equals(body)).toBe(true);
            expect(await copies()).toEqual(before);
            expect(revised.body.audioHash).toBeUndefined();
            const first = await stat(response.body.firstVersion.audioPath, { bigint: true });
            expect(first.nlink).toBeGreaterThan(1n);
            expect((await stat(revised.body.audioPath, { bigint: true })).ino).toBe(first.ino);
        } finally {
            await new DemoService().deleteDemo(demoId, userId.toString());
        }
    }, 20_000);

    it("leaves no rows or files when deletion wins after publication reads its snapshot", async () => {
        const before = await copies();
        const demo = await makeDemo();
        await service.createDemoVersion(demo.id, "recordings/sample.mp3", "Existing", userId.toString());
        await copyFile("recordings/sample.mp3", upload);

        // Commit a real delete between the publication read and its first write.
        const save = DemoModel.prototype.save;
        const barrier = vi.spyOn(DemoModel.prototype, "save").mockImplementationOnce(async function (this: typeof demo, options) {
            expect(await new DemoService().deleteDemo(demo.id, userId.toString())).toBe(true);
            return save.call(this, options);
        });
        try {
            await expect(service.createDemoVersion(demo.id, upload, "Concurrent", userId.toString())).rejects.toThrow("Demo not found");
            expect(barrier).toHaveBeenCalledOnce();
            expect(await DemoModel.findById(demo.id)).toBeNull();
            expect(await DemoVersionModel.countDocuments({ demoId: demo.id })).toBe(0);
            await expect(readFile(upload)).rejects.toMatchObject({ code: "ENOENT" });
            expect(await copies()).toEqual(before);
        } finally {
            barrier.mockRestore();
        }
    }, 20_000);

    it("cleans up after confirming an ambiguous delete committed", async () => {
        const demo = await makeDemo();
        await copyFile("recordings/sample.mp3", upload);
        const version = await service.createDemoVersion(demo.id, upload, "Existing", userId.toString());
        await ensureListeningCopy(version.id);
        const original = mongoose.connection.transaction.bind(mongoose.connection);
        const transaction = vi.spyOn(mongoose.connection, "transaction").mockImplementationOnce(async (callback, options) => {
            await original(callback, options);
            throw unknownDeleteResult();
        });

        try {
            expect(await new DemoService().deleteDemo(demo.id, userId.toString())).toBe(true);
            expect(await DemoModel.findById(demo.id)).toBeNull();
            expect(await DemoVersionModel.findById(version.id)).toBeNull();
            await expect(readFile(upload)).rejects.toMatchObject({ code: "ENOENT" });
            expect(await copies()).not.toContain(`${version.id}.webm`);
        } finally {
            transaction.mockRestore();
            await rm(upload, { force: true });
            await removeListeningCopy(version.id);
        }
    }, 20_000);

    it("retains recordings when an ambiguous delete cannot be confirmed", async () => {
        const demo = await makeDemo();
        await copyFile("recordings/sample.mp3", upload);
        const version = await service.createDemoVersion(demo.id, upload, "Existing", userId.toString());
        await ensureListeningCopy(version.id);
        const original = mongoose.connection.transaction.bind(mongoose.connection);
        const error = unknownDeleteResult();
        const transaction = vi.spyOn(mongoose.connection, "transaction").mockImplementationOnce((callback, options) =>
            original(async session => {
                await callback(session);
                throw error;
            }, options)
        );
        const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

        try {
            await expect(new DemoService().deleteDemo(demo.id, userId.toString())).rejects.toBe(error);
            expect(await DemoModel.findById(demo.id)).not.toBeNull();
            expect(await DemoVersionModel.findById(version.id)).not.toBeNull();
            expect((await readFile(upload)).equals(await readFile("recordings/sample.mp3"))).toBe(true);
            expect(await copies()).toContain(`${version.id}.webm`);
            expect(log).toHaveBeenCalledWith(
                "Could not confirm demo deletion. Files retained for reconciliation.",
                { demoId: demo.id, versionIds: [version.id] }
            );
        } finally {
            transaction.mockRestore();
            log.mockRestore();
        }
    }, 20_000);

    it("retains the pointer and removes files when the pointer write fails", async () => {
        const demo = await makeDemo();
        const saved = await service.createDemoVersion(demo.id, "recordings/sample.mp3", "Existing", userId.toString());
        const before = await copies();
        await copyFile("recordings/sample.mp3", upload);
        await mongoose.connection.db!.command({
            collMod: DemoModel.collection.name,
            validator: { $or: [{ _id: { $ne: demo._id } }, { currentVersionId: saved._id }] }
        });

        await expect(service.createDemoVersion(demo.id, upload, "Rejected", userId.toString())).rejects.toMatchObject({ code: 121 });
        expect((await DemoModel.findById(demo.id))?.currentVersionId).toEqual(saved._id);
        expect(await DemoVersionModel.countDocuments({ demoId: demo.id })).toBe(1);
        await expect(readFile(upload)).rejects.toMatchObject({ code: "ENOENT" });
        expect(await copies()).toEqual(before);
    }, 20_000);

    it("rolls back the owning demo write when the version record cannot be saved", async () => {
        const demo = await makeDemo();
        const saved = await service.createDemoVersion(demo.id, "recordings/sample.mp3", "Existing", userId.toString());
        const before = await copies();
        await copyFile("recordings/sample.mp3", upload);
        await mongoose.connection.db!.command({
            collMod: DemoVersionModel.collection.name,
            validator: { changeNote: { $ne: "Rejected" } }
        });

        await expect(service.createDemoVersion(demo.id, upload, "Rejected", userId.toString())).rejects.toMatchObject({ code: 121 });
        expect((await DemoModel.findById(demo.id))?.currentVersionId).toEqual(saved._id);
        expect(await DemoVersionModel.countDocuments({ demoId: demo.id })).toBe(1);
        await expect(readFile(upload)).rejects.toMatchObject({ code: "ENOENT" });
        expect(await copies()).toEqual(before);
    }, 20_000);

    it("publishes the new demo and its first version together", async () => {
        const result = await service.createDemoWithVersion({
            title: "First upload", description: "Test", userId: userId.toString(), bandId: bandId.toString(), key: "  "
        }, "recordings/sample.mp3");
        const stored = await DemoModel.findById(result.demo.id);
        expect(stored?.currentVersionId).toEqual(result.firstVersion._id);
        expect(stored?.key).toBeUndefined();
        expect(result.firstVersion.versionNumber).toBe(1);
        const sample = await inspectMp3("recordings/sample.mp3");
        expect((await DemoVersionModel.findById(result.firstVersion.id))?.durationSeconds).toBeCloseTo(Number(sample.format.duration), 1);
        expect(await copies()).not.toContain(`${result.firstVersion.id}.webm`);
    }, 20_000);

    it("rolls back a newly created demo when its first version cannot be saved", async () => {
        const before = await copies();
        await copyFile("recordings/sample.mp3", upload);
        await mongoose.connection.db!.command({
            collMod: DemoVersionModel.collection.name,
            validator: { changeNote: { $ne: "Initial version" } }
        });
        try {
            await expect(service.createDemoWithVersion({
                title: "Rejected initial demo", description: "Test", userId: userId.toString(), bandId: bandId.toString()
            }, upload)).rejects.toMatchObject({ code: 121 });
            expect(await DemoModel.findOne({ title: "Rejected initial demo" })).toBeNull();
            await expect(readFile(upload)).rejects.toMatchObject({ code: "ENOENT" });
            expect(await copies()).toEqual(before);
        } finally {
            await mongoose.connection.db!.command({ collMod: DemoVersionModel.collection.name, validator: {} });
        }
    }, 20_000);

    it("backfills legacy copies repeatedly without changing version numbers or pointers", async () => {
        const demo = await makeDemo();
        const legacy = await DemoVersionModel.create({
            demoId: demo.id, versionNumber: 7, audioPath: "recordings/sample.mp3", changeNote: "Legacy"
        });
        demo.currentVersionId = legacy._id;
        await demo.save();
        const backfillUri = new URL(uri!);
        backfillUri.pathname = `/${database}`;
        const args = ["scripts/backfill-listening-copies.mjs"];
        const options = { env: { ...process.env, MONGODB_URI: backfillUri.toString() } };

        await exec(process.execPath, args, options);
        const firstCopy = await readFile(`listening-copies/${legacy.id}.webm`);
        await exec(process.execPath, args, options);

        expect(await readFile(`listening-copies/${legacy.id}.webm`)).toEqual(firstCopy);
        expect((await DemoVersionModel.findById(legacy.id))?.versionNumber).toBe(7);
        expect((await DemoModel.findById(demo.id))?.currentVersionId).toEqual(legacy._id);
    }, 20_000);

    it.each([
        { reason: "invalid audio", expectedStatus: 400, invalid: true },
        { reason: "missing FFmpeg", expectedStatus: 500, invalid: false }
    ])("returns $expectedStatus on version upload with $reason and retains the current pointer", async ({ expectedStatus, invalid }) => {
        const demo = await makeDemo();
        const current = await service.createDemoVersion(demo.id, "recordings/sample.mp3", "Existing", userId.toString());
        const before = await copies();
        const originals = (await readdir("uploads")).sort();
        const body = invalid ? Buffer.from("invalid MP3") : await readFile("recordings/sample.mp3");
        const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
        if (!invalid) vi.stubEnv("PATH", "");

        try {
            const response = await request(app).post(`/${demo.id}/versions`)
                .field("changeNote", "Failed upload")
                .attach("audio", body, "take.mp3");
            expect(response.status).toBe(expectedStatus);
            expect((await DemoModel.findById(demo.id))?.currentVersionId).toEqual(current._id);
            expect(await DemoVersionModel.countDocuments({ demoId: demo.id })).toBe(1);
            expect(await copies()).toEqual(before);
            expect((await readdir("uploads")).sort()).toEqual(originals);
        } finally {
            log.mockRestore();
            vi.unstubAllEnvs();
        }
    }, 20_000);

    it("rejects invalid MP3 data before publishing a version", async () => {
        const demo = await makeDemo();
        const before = await copies();
        await writeFile(upload, "invalid MP3");
        await expect(service.createDemoVersion(demo.id, upload, "Bad recording", userId.toString())).rejects.toThrow();
        expect((await DemoModel.findById(demo.id))?.currentVersionId).toBeNull();
        expect(await DemoVersionModel.countDocuments({ demoId: demo.id })).toBe(0);
        await expect(readFile(upload)).rejects.toMatchObject({ code: "ENOENT" });
        expect(await copies()).toEqual(before);
    });
});
