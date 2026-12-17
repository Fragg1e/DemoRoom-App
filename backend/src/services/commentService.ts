import type { ClientSession, Types } from "mongoose";
import { UserModel } from "../models/userModel.js";
import { CommentModel } from "../models/commentModel.js";

const bandNotes = { $or: [{ audience: "band" as const }, { audience: { $exists: false } }] };

function present(comment: { _id: Types.ObjectId; text: string; createdAt: Date }, authorName: string) {
    return { id: comment._id.toString(), authorName, text: comment.text, createdAt: comment.createdAt };
}

export class CommentService {
    async listenerComments(versionId: Types.ObjectId) {
        const comments = await CommentModel.find({ versionId, audience: "listeners" })
            .sort({ createdAt: 1, _id: 1 })
            .populate<{ userId: { username: string } | null }>("userId", "username -_id");
        return comments.map(comment => present(comment, comment.userId?.username ?? "Former user"));
    }

    async publish(versionId: Types.ObjectId, userId: string, text: string, session: ClientSession) {
        const author = await UserModel.findById(userId).select("username -_id").session(session);
        const comment = new CommentModel({ versionId, userId, text, audience: "listeners" });
        await comment.save({ session });
        return present(comment, author?.username ?? "Former user");
    }

    //gets band notes for a specific version of a demo
    async getCommentsByVersionId(versionId: string) {
        return await CommentModel.find({ versionId, ...bandNotes });
    }

    //gets a specific comment by its ID
    async getCommentById(commentId: string) {
        return await CommentModel.findOne({ _id: commentId, ...bandNotes });
    }

    //creates a new comment for a specific version of a demo
    async createComment(
        versionId: string,
        userId: string,
        text: string
    ) {
        return await CommentModel.create({
            versionId,
            userId,
            text: text.trim()
        });
    }
}
