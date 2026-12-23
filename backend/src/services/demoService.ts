import { DemoModel } from "../models/demoModel.js";
import { DemoVersionModel } from "../models/demoVersionModel.js";
import { CommentModel } from "../models/commentModel.js";
import { unlink } from "node:fs/promises";
import { listeningCopyPath, relativeAudioPath } from "../utils/audioPaths.js";
import { AudioCleanupModel } from "../models/audioCleanupModel.js";
import type { ClientSession } from "mongoose";

export class DemoService {
    //gets all demos in the database
    async getAllDemos(bandIds: string[]) {
        const demos = await DemoModel.find({ bandId: { $in: bandIds } }).select("+share");
        const versions = await DemoVersionModel.find({
            _id: { $in: demos.flatMap(demo => demo.currentVersionId ? [demo.currentVersionId] : []) }
        }).select("versionNumber");
        const numbers = new Map(versions.map(version => [version.id, version.versionNumber]));
        return demos.map(demo => {
            const { share, ...details } = demo.toObject();
            return {
                ...details,
                sharingEnabled: !!share,
                versionNumber: demo.currentVersionId ? numbers.get(demo.currentVersionId.toString()) : undefined
            };
        });
    }

    //gets a specific demo by its ID
    async getDemoById(id: string) {
        return await DemoModel.findById(id);
    }

    //creates a demo for the supplied user and band
    async createDemo(title: string, description: string, userId: string, bandId: string, tempo: number | undefined, key: string | undefined, session: ClientSession) {
        const demo = new DemoModel({
            title,
            description,
            userId,
            bandId
        });

        if (tempo !== undefined) {
            demo.tempo = tempo;
        }

        if (key !== undefined && key.trim() !== "") {
            demo.key = key.trim();
        }

        return await demo.save({ session });
    }

    //deletes a specific demo by its ID, along with all of its versions and comments
    async deleteDemo(id: string) {
        return DemoModel.db.transaction(async session => {
            const demo = await DemoModel.findOneAndDelete({ _id: id }, { session });
            if (!demo) return false;

            const versions = await DemoVersionModel.find({ demoId: id }, null, { session });
            await CommentModel.deleteMany({ versionId: { $in: versions.map(version => version._id) } }, { session });
            await DemoVersionModel.deleteMany({ demoId: id }, { session });

            const paths = new Set(versions.flatMap(version => [
                relativeAudioPath(version.audioPath), listeningCopyPath(version._id.toString())
            ]));
            const jobs = [...paths].filter(path => path?.startsWith("uploads/")).map(path => ({ path }));
            if (jobs.length) await AudioCleanupModel.insertMany(jobs, { session });
            return true;
        });
    }

    async cleanDeletedAudio() {
        const due = { availableAt: { $lte: new Date() } };
        const jobs = await AudioCleanupModel.find(due).sort({ availableAt: 1, _id: 1 }).limit(100);
        for (const candidate of jobs) {
            const job = await AudioCleanupModel.findOneAndUpdate(
                { _id: candidate._id, ...due },
                { $set: { claimed: true, availableAt: new Date(Date.now() + 60_000) } }
            );
            if (!job) continue;

            const audioPath = relativeAudioPath(job.path);
            try {
                if (audioPath?.startsWith("uploads/")) await unlink(audioPath);
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
                    console.error("Audio cleanup failed", job.id);
                    continue;
                }
            }
            await job.deleteOne();
        }
    }

    // removes audio file when error occurs during a method
    async removeUpload(audioPath?: string) {
        if (!audioPath) return;

        try {
            await unlink(audioPath);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
                console.error("Could not remove uploaded audio");
            }
        }
    }
}
