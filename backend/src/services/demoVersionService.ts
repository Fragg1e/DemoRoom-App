import { DemoVersionModel } from "../models/demoVersionModel.js";
import { DemoModel } from "../models/demoModel.js";
import { relativeAudioPath } from "../utils/audioPaths.js";
import { NotFoundError } from "../utils/apperrors.js";
import type { ClientSession } from "mongoose";
import { AudioCleanupModel } from "../models/audioCleanupModel.js";

export class DemoVersionService {
    //gets all versions for a specific demo
    async getVersionsByDemoId(demoId: string) {
        return await DemoVersionModel.find({ demoId }).sort({versionNumber:1})
    }

    //gets a specific version of a demo by its demo ID and version number
    async getVersionById(
        demoId: string,
        versionNumber: number
    ) {
        return await DemoVersionModel.findOne({
            demoId,
            versionNumber
        });
    }

    //creates a new version of a specific demo with the given audio file path and change note
    async createDemoVersion(
        demoId: string,
        audioPath: string,
        changeNote: string,
        options: { session?: ClientSession; staged?: boolean } = {}
    ) {
        const storedPath = relativeAudioPath(audioPath);
        if (!storedPath) throw new Error("Invalid recording path");

        const publish = async (transaction: ClientSession) => {
            const demoVersion = new DemoVersionModel({ demoId, audioPath: storedPath, changeNote });
            // Write the parent first so uploads, comments and deletes contend on one document.
            const result = await DemoModel.updateOne({ _id: demoId }, {
                $set: { currentVersionId: demoVersion._id }
            }, { session: transaction });
            if (!result.matchedCount) throw new NotFoundError("Demo not found");

            if (options.staged) {
                const stage = await AudioCleanupModel.deleteOne(
                    { path: storedPath, staged: true, claimed: { $ne: true } }, { session: transaction }
                );
                if (!stage.deletedCount) throw new NotFoundError("Upload expired");
            }

            const latestVersion = await DemoVersionModel
                .findOne({ demoId }, null, { session: transaction })
                .sort({ versionNumber: -1 });

            demoVersion.versionNumber = (latestVersion?.versionNumber ?? 0) + 1;
            await demoVersion.save({ session: transaction });
            return demoVersion;
        };

        return options.session ? publish(options.session) : DemoModel.db.transaction(publish);
    }
}
