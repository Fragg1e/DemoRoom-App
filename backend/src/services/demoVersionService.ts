import { randomUUID } from "node:crypto";
import { publishOriginal, restoreOriginal } from "./originalStorage.js";
import mongoose, { type HydratedDocument } from "mongoose";
import { availableDemo, DemoModel, type IDemo } from "../models/demoModel.js";
import { DemoVersionModel } from "../models/demoVersionModel.js";
import { relativeAudioPath } from "../utils/audioPaths.js";
import { ConflictError, ForbiddenError, NotFoundError } from "../utils/apperrors.js";
import { lockBandMembership } from "./bandManagement.js";
import { DemoService } from "./demoService.js";
import { validateRecording } from "./listeningCopy.js";

const demoService = new DemoService();

interface NewDemoDetails extends Pick<IDemo, "title" | "description"> {
    userId: string;
    bandId: string;
    tempo?: number | undefined;
    key?: string | undefined;
}

export class DemoVersionService {
    async getVersionsByDemoId(demoId: string) {
        return await DemoVersionModel.find({ demoId }).sort({ versionNumber: 1 });
    }

    async getVersionById(demoId: string, versionNumber: number) {
        return await DemoVersionModel.findOne({ demoId, versionNumber });
    }

    async createDemoWithVersion(details: NewDemoDetails, audioPath: string) {
        const demo = new DemoModel({ ...details, key: details.key?.trim() || undefined });
        return this.publishVersion(demo.id, audioPath, "Initial version", details.userId, { newDemo: demo });
    }

    async createDemoVersion(demoId: string, audioPath: string, changeNote: string, actorId: string) {
        const { firstVersion: version } = await this.publishVersion(demoId, audioPath, changeNote, actorId);
        return version;
    }

    async restoreVersion(demoId: string, versionNumber: number, currentVersionId: string, actorId: string) {
        const version = await this.getVersionById(demoId, versionNumber);
        const source = version && relativeAudioPath(version.audioPath);
        if (!version || !source) throw new NotFoundError("Recording unavailable");
        if (version._id.equals(currentVersionId) || !await DemoModel.exists({ _id: demoId, currentVersionId })) {
            throw new ConflictError("Choose an older mix from the latest version history");
        }

        const destination = `uploads/${randomUUID()}.mp3`;
        try {
            await restoreOriginal(source, destination);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new NotFoundError("Recording unavailable");
            throw error;
        }
        const result = await this.publishVersion(demoId, destination, `Restored from version ${versionNumber}`,
            actorId, { currentVersionId, audioAlternative: version.audioAlternative });
        return result.firstVersion;
    }

    private async publishVersion(
        demoId: string,
        audioPath: string,
        changeNote: string,
        actorId: string,
        { newDemo, currentVersionId, audioAlternative }: {
            newDemo?: HydratedDocument<IDemo>; currentVersionId?: string; audioAlternative?: string | undefined;
        } = {}
    ) {
        const storedPath = relativeAudioPath(audioPath);
        if (!storedPath) throw new Error("Invalid recording path");

        const versionId = new mongoose.Types.ObjectId();
        let commitMayHaveStarted = false;

        try {
            const durationSeconds = await validateRecording(storedPath);
            return await publishOriginal(storedPath, audioHash => mongoose.connection.transaction(async session => {
                commitMayHaveStarted = false;
                const demo = newDemo ?? await DemoModel.findOne({ _id: demoId, ...availableDemo }).session(session);
                if (!demo) throw new NotFoundError("Demo not found");
                if (currentVersionId && !demo.currentVersionId?.equals(currentVersionId)) {
                    throw new ConflictError("The current mix changed during restore");
                }

                const latest = newDemo ? null : await DemoVersionModel
                    .findOne({ demoId })
                    .sort({ versionNumber: -1 })
                    .session(session);

                const version = new DemoVersionModel({
                    _id: versionId,
                    demoId,
                    versionNumber: (latest?.versionNumber ?? 0) + 1,
                    audioPath: storedPath,
                    audioHash,
                    durationSeconds,
                    audioAlternative,
                    changeNote
                });

                // Write the owning demo first. Concurrent publications and deletions
                // conflict here and retry with a fresh transaction snapshot.
                demo.currentVersionId = versionId;
                await demo.save({ session });

                if (!await lockBandMembership(demo.bandId, actorId, session)) {
                    throw new ForbiddenError("You must be a member of this band");
                }

                await version.save({ session });
                commitMayHaveStarted = true;
                return { demo, firstVersion: version };
            }, { writeConcern: { w: "majority" } }));
        } catch (error) {
            // The driver retries ambiguous commits. If it ultimately cannot tell
            // whether a completed callback committed, retain the original.
            const mongoError = error as mongoose.mongo.MongoError | undefined;
            const definitelyAborted = !commitMayHaveStarted ||
                (mongoError?.hasErrorLabel?.("TransientTransactionError") &&
                    !mongoError.hasErrorLabel("UnknownTransactionCommitResult"));

            if (definitelyAborted) {
                if (storedPath.startsWith("uploads/")) await demoService.removeUpload(storedPath);
            }

            if (definitelyAborted && (error as { code?: number } | undefined)?.code === 11000) {
                throw new ConflictError("Version number already exists");
            }
            throw error;
        }
    }
}
