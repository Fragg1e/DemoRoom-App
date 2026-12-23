import { ReactionModel } from "../models/reactionModel.js";
import mongoose from "mongoose";
import { DemoModel } from "../models/demoModel.js";
import { DemoVersionModel } from "../models/demoVersionModel.js";
import { CommentModel } from "../models/commentModel.js";
import { unlink } from "node:fs/promises";
import { relativeAudioPath } from "../utils/audioPaths.js";
import { removeListeningCopy } from "./listeningCopy.js";

export class DemoService {
    async getAllDemos(bandIds: string[]) {
        const demos = await DemoModel.find({ bandId: { $in: bandIds } }, "+shareToken");
        const ids = demos.flatMap(demo => demo.currentVersionId ? [demo.currentVersionId] : []);
        const versions = ids.length
            ? await DemoVersionModel.find({ _id: { $in: ids } }, "demoId versionNumber").lean()
            : [];
        const byId = new Map(versions.map(version => [version._id.toString(), version]));

        return demos.map(demo => {
            const current = demo.currentVersionId && byId.get(demo.currentVersionId.toString());
            return {
                ...demo.toJSON(),
                shared: Boolean(demo.shareToken),
                currentVersionNumber: current?.demoId.equals(demo._id) ? current.versionNumber : null
            };
        });
    }

    async getDemoById(id: string) {
        return await DemoModel.findById(id);
    }

    async deleteDemo(id: string) {
        let candidates: { id: string; audioPath: string }[] | undefined;
        const versions = await mongoose.connection.transaction(async session => {
            candidates = undefined;
            // Take the same write conflict as publication before reading versions.
            const demo = await DemoModel.findOneAndDelete({ _id: id }, { session });
            if (!demo) return null;

            const versions = await DemoVersionModel.find({ demoId: id }).session(session);
            const versionIds = versions.map(version => version._id);

            await ReactionModel.deleteMany({ demoId: id }, { session });
            await CommentModel.deleteMany({ versionId: { $in: versionIds } }, { session });
            await DemoVersionModel.deleteMany({ demoId: id }, { session });
            candidates = versions.map(({ id, audioPath }) => ({ id, audioPath }));
            return candidates;
        }, { writeConcern: { w: "majority" } }).catch(async error => {
            // Only a completed final callback could have reached commit.
            if (!candidates) throw error;
            const versionIds = candidates.map(version => version.id);
            const confirmed = await Promise.all([
                DemoModel.exists({ _id: id }).read("primary").readConcern("majority"),
                DemoVersionModel.exists({ $or: [{ demoId: id }, { _id: { $in: versionIds } }] })
                    .read("primary").readConcern("majority")
            ]).then(([demo, version]) => !demo && !version, () => false);
            if (confirmed) return candidates;

            console.error("Could not confirm demo deletion. Files retained for reconciliation.",
                { demoId: id, versionIds });
            throw error;
        });

        if (!versions) return false;

        for (const version of versions) {
            const audioPath = relativeAudioPath(version.audioPath);
            if (audioPath?.startsWith("uploads/")) await this.removeUpload(audioPath);
            await removeListeningCopy(version.id);
        }
        return true;
    }

    async removeUpload(audioPath?: string) {
        if (!audioPath) return;

        try {
            await unlink(audioPath);
        } catch (error) {
            const { code } = error as NodeJS.ErrnoException;
            if (code !== "ENOENT") console.error("Could not remove uploaded audio:", code);
        }
    }
}
