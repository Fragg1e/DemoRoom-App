import { CommentModel } from "../models/commentModel.js";
import { DemoModel } from "../models/demoModel.js";
import { DemoVersionModel } from "../models/demoVersionModel.js";
import { NotFoundError } from "../utils/apperrors.js";

export class CommentService {
    //gets all comments for a specific version of a demo
    async getCommentsByVersionId(versionId: string) {
        return await CommentModel.find({ versionId, listener: { $ne: true } });
    }

    //gets a specific comment by its ID
    async getCommentById(commentId: string) {
        return await CommentModel.findById(commentId);
    }

    //creates a new comment for a specific version of a demo
    async createComment(
        demoId: string,
        versionNumber: number,
        userId: string,
        text: string
    ) {
        return DemoModel.db.transaction(async session => {
            const result = await DemoModel.updateOne(
                { _id: demoId }, { $inc: { writeRevision: 1 } }, { session, timestamps: false }
            );
            if (!result.matchedCount) throw new NotFoundError("Demo not found");
            const version = await DemoVersionModel.findOne({ demoId, versionNumber }, null, { session });
            if (!version) throw new NotFoundError("Version not found");

            return new CommentModel({ versionId: version._id, userId, text }).save({ session });
        });
    }
}
