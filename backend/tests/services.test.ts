import { beforeEach, describe, expect, it, vi } from "vitest";
import mongoose, { type ClientSession } from "mongoose";
import { BandModel } from "../src/models/bandModel.js";
import { DemoModel } from "../src/models/demoModel.js";
import { DemoVersionModel } from "../src/models/demoVersionModel.js";
import { CommentModel } from "../src/models/commentModel.js";
import { ReactionModel } from "../src/models/reactionModel.js";
import { unlink } from "node:fs/promises";
import { DemoVersionService } from "../src/services/demoVersionService.js";
import { DemoService } from "../src/services/demoService.js";
import { validateRecording, removeListeningCopy } from "../src/services/listeningCopy.js";

const demoVersionService = new DemoVersionService();
const demoService = new DemoService();

vi.mock("../src/services/originalStorage.js", () => ({
    publishOriginal: (_path: string, publish: () => unknown) => publish()
}));
vi.mock("node:fs/promises", () => ({ unlink: vi.fn() }));
vi.mock("../src/services/listeningCopy.js", () => ({
    validateRecording: vi.fn(),
    removeListeningCopy: vi.fn()
}));

const demoId = "507f1f77bcf86cd799439011";
const actorId = new mongoose.Types.ObjectId().toString();
const versionId = new mongoose.Types.ObjectId();
const session = {} as ClientSession;
const demo = new DemoModel({ _id: demoId });
const saveDemo = vi.spyOn(DemoModel.prototype, "save");
const saveVersion = vi.spyOn(DemoVersionModel.prototype, "save");
const findDemo = vi.spyOn(DemoModel, "findOne");
const transaction = vi.spyOn(mongoose.connection, "transaction");
const latestLookup = vi.fn();

beforeEach(() => {
    vi.resetAllMocks();
    demo.currentVersionId = null;
    transaction.mockImplementation(callback => callback(session));
    saveDemo.mockResolvedValue(demo);
    vi.spyOn(BandModel, "updateOne").mockResolvedValue({
        acknowledged: true, matchedCount: 1, modifiedCount: 1, upsertedCount: 0, upsertedId: null
    });
    saveVersion.mockResolvedValue(undefined as any);
    findDemo.mockReturnValue({ session: vi.fn().mockResolvedValue(demo) } as any);
    vi.spyOn(DemoVersionModel, "findOne").mockReturnValue({
        sort: vi.fn().mockReturnValue({ session: latestLookup })
    } as any);
    latestLookup.mockResolvedValue(null);
});

describe("Demo services", () => {
    it("queries only demos with band IDs in the supplied set", async () => {
        const bandIds = ["507f1f77bcf86cd799439012", "507f1f77bcf86cd799439016"];
        vi.spyOn(DemoModel, "find").mockResolvedValue([demo]);

        expect(await demoService.getAllDemos(bandIds)).toEqual([
            { ...demo.toJSON(), approvalLink: false, listenOnlyLink: false, shared: false, currentVersionNumber: null }
        ]);
        expect(DemoModel.find).toHaveBeenCalledWith({
            bandId: { $in: bandIds }, withdrawnAt: { $exists: false }
        }, "+shareToken +listenToken");
    });

    it.each(["C:\\project\\uploads\\take.mp3", "/project/uploads/take.mp3"])(
        "stores a portable path for %s", async (file) => {
            const version = await demoVersionService.createDemoVersion(demoId, file, "New take", actorId);
            expect(version.audioPath).toBe("uploads/take.mp3");
        }
    );

    it("creates version 1 and makes it current in the same transaction", async () => {
        const version = await demoVersionService.createDemoVersion(demoId, "uploads/take.mp3", "Initial version", actorId);

        expect(version.versionNumber).toBe(1);
        expect(version.demoId.toString()).toBe(demoId);
        expect(demo.currentVersionId).toBe(version._id);
        expect(saveVersion).toHaveBeenCalledWith({ session });
        expect(saveDemo).toHaveBeenCalledWith({ session });
    });

    it("reruns the latest-version lookup after a transaction retry", async () => {
        transaction.mockImplementation(async callback => {
            await callback(session).catch(() => undefined);
            return callback(session);
        });
        saveVersion.mockRejectedValueOnce(new Error("Write conflict"));
        latestLookup.mockResolvedValueOnce(null).mockResolvedValueOnce({ versionNumber: 1 });

        const version = await demoVersionService.createDemoVersion(demoId, "uploads/take.mp3", "Added chorus", actorId);

        expect(version.versionNumber).toBe(2);
        expect(demo.currentVersionId).toBe(version._id);
        expect(latestLookup).toHaveBeenCalledTimes(2);
        expect(validateRecording).toHaveBeenCalledOnce();
    });

    it("rejects a failed insert and removes its files after a definite abort", async () => {
        const error = new Error("Save failed");
        saveVersion.mockRejectedValue(error);

        await expect(demoVersionService.createDemoVersion(demoId, "uploads/take.mp3", "Added chorus", actorId))
            .rejects.toBe(error);
        expect(unlink).toHaveBeenCalledWith("uploads/take.mp3");
        expect(removeListeningCopy).not.toHaveBeenCalled();
    });

    it("turns duplicate version numbers into a publication conflict", async () => {
        saveVersion.mockRejectedValue(Object.assign(new Error("Duplicate"), { code: 11000 }));
        await expect(demoVersionService.createDemoVersion(demoId, "uploads/take.mp3", "Added chorus", actorId))
            .rejects.toThrow("Version number already exists");
        expect(unlink).toHaveBeenCalledWith("uploads/take.mp3");
        expect(removeListeningCopy).not.toHaveBeenCalled();
    });

    it("never starts publication if validation fails", async () => {
        vi.mocked(validateRecording).mockRejectedValue(new Error("Decode failed"));

        await expect(demoVersionService.createDemoVersion(demoId, "uploads/take.mp3", "Added chorus", actorId))
            .rejects.toThrow("Decode failed");
        expect(transaction).not.toHaveBeenCalled();
        expect(unlink).toHaveBeenCalledWith("uploads/take.mp3");
    });

    it("retains files when the commit result is unknown", async () => {
        const error = new Error("Connection interrupted");
        transaction.mockImplementation(async callback => {
            await callback(session);
            throw error;
        });

        await expect(demoVersionService.createDemoVersion(demoId, "uploads/take.mp3", "Added chorus", actorId))
            .rejects.toBe(error);
        expect(unlink).not.toHaveBeenCalled();
        expect(removeListeningCopy).not.toHaveBeenCalled();
    });

    it.each([
        ["recordings/sample.mp3", false],
        ["uploads/first.mp3", true]
    ])("deletes version data and copies for %s", async (audioPath, owned) => {
        vi.spyOn(DemoVersionModel, "find").mockReturnValue({
            session: vi.fn().mockResolvedValue([{ _id: versionId, id: versionId.toString(), audioPath }])
        } as any);
        vi.spyOn(DemoModel, "findOneAndDelete").mockResolvedValue(demo);
        vi.spyOn(DemoVersionModel, "deleteMany").mockResolvedValue({ acknowledged: true, deletedCount: 1 });
        vi.spyOn(CommentModel, "deleteMany").mockResolvedValue({ acknowledged: true, deletedCount: 1 });
        vi.spyOn(ReactionModel, "deleteMany").mockResolvedValue({ acknowledged: true, deletedCount: 1 });

        expect(await demoService.deleteDemo(demoId, actorId)).toBe(true);
        expect(CommentModel.deleteMany).toHaveBeenCalledWith({ versionId: { $in: [versionId] } }, { session });
        expect(ReactionModel.deleteMany).toHaveBeenCalledWith({ demoId }, { session });
        expect(DemoVersionModel.deleteMany).toHaveBeenCalledWith({ demoId }, { session });
        expect(DemoModel.findOneAndDelete).toHaveBeenCalledWith({ _id: demoId, userId: actorId }, { session });
        expect(removeListeningCopy).toHaveBeenCalledWith(versionId.toString());
        if (owned) expect(unlink).toHaveBeenCalledWith(audioPath);
        else expect(unlink).not.toHaveBeenCalled();
    });
});
