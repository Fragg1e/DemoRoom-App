import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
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
        await ensureVersionIndex();
        await mkdir("uploads", { recursive: true });
    });

    afterAll(async () => {
        const versions = await DemoVersionModel.find().select("_id");
        for (const version of versions) {
            await rm(`listening-copies/${version.id}.mp3`, { force: true });
        }
        await rm(upload, { force: true });
        await mongoose.connection.dropDatabase();
        await mongoose.disconnect();
    });

    it("stops the index migration when duplicate version numbers already exist", async () => {
        await DemoVersionModel.collection.dropIndex("unique_demo_version_number");
        expect((await DemoVersionModel.collection.indexes()).map(index => index.name)).toEqual(["_id_"]);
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
            expect((await DemoVersionModel.collection.indexes()).map(index => index.name)).toEqual(["_id_"]);
        } finally {
            log.mockRestore();
            await DemoVersionModel.deleteMany({ demoId });
            await ensureVersionIndex();
        }
    });

    it("allocates distinct numbers concurrently and points to the newest completed copy", async () => {
        const demo = await makeDemo();
        const results = await Promise.all([
            service.createDemoVersion(demo.id, "recordings/sample.mp3", "First"),
            service.createDemoVersion(demo.id, "recordings/sample.mp3", "Second")
        ]);
        expect(results.map(version => version.versionNumber).sort()).toEqual([1, 2]);
        const newest = results.find(version => version.versionNumber === 2)!;
        expect((await DemoModel.findById(demo.id))?.currentVersionId).toEqual(newest._id);
        const source = await inspectMp3("recordings/sample.mp3");
        const listening = await inspectMp3(`listening-copies/${newest.id}.mp3`);
        expect(listening.streams[0]).toMatchObject({ codec_name: "mp3", bit_rate: "128000" });
        expect(listening.format.tags).toBeUndefined();
        expect(Math.abs(Number(listening.format.duration) - Number(source.format.duration))).toBeLessThan(0.1);
        await new DemoService().deleteDemo(demo.id);
        for (const version of results) {
            expect(await copies()).not.toContain(`${version.id}.mp3`);
        }
    }, 20_000);

    it("retains the pointer and removes files when the pointer write fails", async () => {
        const demo = await makeDemo();
        const saved = await service.createDemoVersion(demo.id, "recordings/sample.mp3", "Existing");
        const before = await copies();
        await copyFile("recordings/sample.mp3", upload);
        await mongoose.connection.db!.command({
            collMod: DemoModel.collection.name,
            validator: { $or: [{ _id: { $ne: demo._id } }, { currentVersionId: saved._id }] }
        });

        await expect(service.createDemoVersion(demo.id, upload, "Rejected")).rejects.toMatchObject({ code: 121 });
        expect((await DemoModel.findById(demo.id))?.currentVersionId).toEqual(saved._id);
        expect(await DemoVersionModel.countDocuments({ demoId: demo.id })).toBe(1);
        await expect(readFile(upload)).rejects.toMatchObject({ code: "ENOENT" });
        expect(await copies()).toEqual(before);
    }, 20_000);

    it("rolls back the owning demo write when the version record cannot be saved", async () => {
        const demo = await makeDemo();
        const saved = await service.createDemoVersion(demo.id, "recordings/sample.mp3", "Existing");
        const before = await copies();
        await copyFile("recordings/sample.mp3", upload);
        await mongoose.connection.db!.command({
            collMod: DemoVersionModel.collection.name,
            validator: { changeNote: { $ne: "Rejected" } }
        });

        await expect(service.createDemoVersion(demo.id, upload, "Rejected")).rejects.toMatchObject({ code: 121 });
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
        expect(await copies()).toContain(`${result.firstVersion.id}.mp3`);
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
        const firstCopy = await readFile(`listening-copies/${legacy.id}.mp3`);
        await exec(process.execPath, args, options);

        expect(await readFile(`listening-copies/${legacy.id}.mp3`)).toEqual(firstCopy);
        expect((await DemoVersionModel.findById(legacy.id))?.versionNumber).toBe(7);
        expect((await DemoModel.findById(demo.id))?.currentVersionId).toEqual(legacy._id);
    }, 20_000);

    it("rejects invalid MP3 data before publishing a version", async () => {
        const demo = await makeDemo();
        const before = await copies();
        await writeFile(upload, "invalid MP3");
        await expect(service.createDemoVersion(demo.id, upload, "Bad recording")).rejects.toThrow();
        expect((await DemoModel.findById(demo.id))?.currentVersionId).toBeNull();
        expect(await DemoVersionModel.countDocuments({ demoId: demo.id })).toBe(0);
        await expect(readFile(upload)).rejects.toMatchObject({ code: "ENOENT" });
        expect(await copies()).toEqual(before);
    });
});
