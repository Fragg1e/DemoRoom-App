import { isObjectIdOrHexString, type ClientSession, type Types } from "mongoose";
import type { Response } from "express";
import { UserModel } from "../models/userModel.js";
import { CommentModel, type IComment } from "../models/commentModel.js";
import { NotFoundError } from "../utils/apperrors.js";
import { musician } from "./bandManagement.js";
import { sendProfilePhoto } from "./profilePhoto.js";

function audienceFilter(audience: IComment["audience"]) {
    return audience === "listeners" ? { audience } :
        { $or: [{ audience: "band" as const }, { audience: { $exists: false } }] };
}

type Author = { _id: Types.ObjectId; username: string; hasProfilePhoto?: boolean };
export const authorFields = "username hasProfilePhoto";

export function authorIdentity(author: Author) {
    return { id: String(author._id), username: author.username, hasPhoto: !!author.hasProfilePhoto };
}

function present(comment: { _id: Types.ObjectId; text: string; createdAt: Date }, author: Author | null) {
    return { text: comment.text, createdAt: comment.createdAt, author: author ? authorIdentity(author) : null };
}

export class CommentService {
    private async thread(versionId: string | Types.ObjectId, audience: IComment["audience"]) {
        return CommentModel.find({ versionId, ...audienceFilter(audience) })
            .sort({ createdAt: 1, _id: 1 })
            .populate<{ userId: Author | null }>("userId", authorFields);
    }

    async listenerComments(versionId: Types.ObjectId) {
        const comments = await this.thread(versionId, "listeners");
        return comments.map(comment => ({ id: comment.id as string, ...present(comment, comment.userId) }));
    }

    async publish(versionId: Types.ObjectId, userId: string, text: string, session: ClientSession) {
        const author = await UserModel.findById(userId).select(authorFields).session(session);
        const comment = new CommentModel({ versionId, userId, text, audience: "listeners" });
        await comment.save({ session });
        return { id: comment.id as string, ...present(comment, author) };
    }

    async getCommentsByVersionId(versionId: string) {
        const comments = await this.thread(versionId, "band");
        return comments.map(comment => ({ _id: String(comment._id), ...present(comment, comment.userId) }));
    }

    async getCommentById(commentId: string) {
        return CommentModel.findOne({ _id: commentId, ...audienceFilter("band") });
    }

    async createComment(versionId: string, userId: string, text: string) {
        const author = await UserModel.findById(userId).select(authorFields);
        const comment = await CommentModel.create({ versionId, userId, text: text.trim() });
        return { _id: String(comment._id), ...present(comment, author) };
    }
}

// Call only after authorizing the corresponding thread.
export async function sendThreadAuthor(res: Response, scope: {
    versionId: Types.ObjectId; bandId: Types.ObjectId; viewerId: string; audience: IComment["audience"];
}, authorId: string, photo: boolean) {
    if (!isObjectIdOrHexString(authorId) || !await CommentModel.exists({
        versionId: scope.versionId, userId: authorId, ...audienceFilter(scope.audience)
    })) throw new NotFoundError("Author unavailable");

    return sendAuthorizedAuthor(res, scope, authorId, photo);
}

// Shared by scoped identity routes after the caller has verified the author is in its audience.
export async function sendAuthorizedAuthor(res: Response, scope: {
    bandId: Types.ObjectId; viewerId: string;
}, authorId: string, photo: boolean) {
    if (photo) return sendProfilePhoto(authorId, res);

    const author = await UserModel.findById(authorId).select(authorFields);
    if (!author) throw new NotFoundError("Author unavailable");
    const basic = authorIdentity(author);
    try {
        const { bio, instruments, bands } = await musician(String(scope.bandId), scope.viewerId, authorId);
        return res.json({ ...basic, bio, instruments, bands });
    } catch (error) {
        if (!(error instanceof NotFoundError)) throw error;
        return res.json(basic);
    }
}
