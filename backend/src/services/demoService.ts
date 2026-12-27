import { ReactionModel } from "../models/reactionModel.js";
import mongoose from "mongoose";
import { availableDemo, DemoModel, type IDemo } from "../models/demoModel.js";
import { ForbiddenError, NotFoundError } from "../utils/apperrors.js";
import { lockBandMembership } from "./bandManagement.js";
import { DemoVersionModel } from "../models/demoVersionModel.js";
import { CommentModel } from "../models/commentModel.js";
import { unlink } from "node:fs/promises";
import { relativeAudioPath } from "../utils/audioPaths.js";
import { removeListeningCopy } from "./listeningCopy.js";

export class DemoService {
    async getAllDemos(bandIds: string[], options: { syncIds?: string[]; page?: boolean; before?: string } = {}) {
        const { syncIds, page, before } = options;
        const query = DemoModel.find({
            ...availableDemo, bandId: { $in: bandIds }, ...(syncIds && { _id: { $in: syncIds } }),
        }, syncIds ? "title currentVersionId" : "+shareToken +listenToken");
        if (before) {
            const [time, id] = before.split("_");
            const date = time === "none" ? null : new Date(Number(time));
            const tie = { updatedAt: date, _id: { $lt: new mongoose.Types.ObjectId(id) } };
            if (date) query.or([tie, { updatedAt: { $lt: date } }, { updatedAt: null }]);
            else query.where(tie);
        }
        if (page) query.sort({ updatedAt: -1, _id: -1 }).limit(101);
        const demos = await query;
        const ids = demos.flatMap(demo => demo.currentVersionId ? [demo.currentVersionId] : []);
        const versions = ids.length
            ? await DemoVersionModel.find({ _id: { $in: ids } }, "demoId versionNumber").lean()
            : [];
        const byId = new Map(versions.map(version => [version._id.toString(), version]));

        return demos.map(demo => {
            const current = demo.currentVersionId && byId.get(demo.currentVersionId.toString());
            return {
                ...demo.toJSON(),
                approvalLink: Boolean(demo.shareToken),
                listenOnlyLink: Boolean(demo.listenToken),
                shared: Boolean(demo.shareToken || demo.listenToken),
                currentVersionNumber: current?.demoId.equals(demo._id) ? current.versionNumber : null
            };
        });
    }

    async getDemoById(id: string) {
        return await DemoModel.findOne({ _id: id, ...availableDemo });
    }

    async editDemo(id: string, userId: string, changes: Partial<Pick<IDemo, "title" | "description" | "tempo" | "key">>) {
        return mongoose.connection.transaction(async session => {
            const demo = await DemoModel.findOne({ _id: id, userId }).session(session);
            if (!demo) throw new NotFoundError("Demo not found");
            if (!await lockBandMembership(demo.bandId, userId, session)) {
                throw new ForbiddenError("You must be a member of this band");
            }
            demo.set(changes);
            return demo.save({ session });
        });
    }

    async deleteDemo(id: string, userId: string) {
        let candidates: { id: string; audioPath: string }[] | undefined;
        const versions = await mongoose.connection.transaction(async session => {
            candidates = undefined;
            // Take the same write conflict as publication before reading versions.
            const demo = await DemoModel.findOneAndDelete({ _id: id, userId }, { session });
            if (!demo) return null;
            if (!await lockBandMembership(demo.bandId, userId, session)) {
                throw new ForbiddenError("You must be a member of this band");
            }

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
