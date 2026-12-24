import { isObjectIdOrHexString, type ClientSession, type Types } from "mongoose";
import type { Response } from "express";
import { UserModel } from "../models/userModel.js";
import { BandModel } from "../models/bandModel.js";
import { DemoModel } from "../models/demoModel.js";
import { DemoVersionModel } from "../models/demoVersionModel.js";
import { CommentModel, type IComment } from "../models/commentModel.js";
import { ValidationError, ConflictError, ForbiddenError, NotFoundError } from "../utils/apperrors.js";
import { musician } from "./bandManagement.js";
import { sendProfilePhoto } from "./profilePhoto.js";

export interface CommentScope {
    demoId: Types.ObjectId;
    versionId: Types.ObjectId;
    bandId: Types.ObjectId;
    viewerId: string;
    audience: IComment["audience"];
    shareToken?: string;
}

function threadFilter({ versionId, audience }: CommentScope) {
    return audience === "listeners" ? { versionId, audience } :
        { versionId, $or: [{ audience: "band" as const }, { audience: { $exists: false } }] };
}

type Author = { _id: Types.ObjectId; username: string; hasProfilePhoto?: boolean };
type StoredComment = IComment & { _id: Types.ObjectId; updatedAt?: Date; __v?: number };
export const authorFields = "username hasProfilePhoto";

export function authorIdentity(author: Author) {
    return { id: String(author._id), username: author.username, hasPhoto: !!author.hasProfilePhoto };
}

async function currentAudience(scope: CommentScope, session: ClientSession | null, requireViewer = false) {
    const band = await BandModel.findById(scope.bandId).select("memberIds").session(session).lean();
    const ids = new Set((band?.memberIds ?? []).map(String));
    if (requireViewer && !scope.shareToken && !ids.has(scope.viewerId)) {
        throw new ForbiddenError("You must be a member of this band");
    }
    if (scope.audience === "listeners") {
        const demo = await DemoModel.findById(scope.demoId).select("userId +listenerIds +shareToken currentVersionId")
            .session(session).lean();
        if (demo) {
            ids.add(String(demo.userId));
            demo.listenerIds?.forEach(id => ids.add(String(id)));
        }
        if (requireViewer && scope.shareToken) {
            if (!demo?.currentVersionId || demo.shareToken !== scope.shareToken) throw new NotFoundError("Link unavailable");
            if (!ids.has(scope.viewerId)) throw new ForbiddenError("Listener access unavailable");
            if (!demo.currentVersionId.equals(scope.versionId)) throw new ConflictError("The current mix has changed");
        }
    }
    return ids;
}

function reactionGroups(comment: IComment, allowed: Set<string>, viewerId: string) {
    const groups = new Map<string, { emoji: string; count: number; mine: boolean }>();
    for (const { emoji, userId } of comment.reactionUsers ?? []) {
        const id = String(userId);
        if (!allowed.has(id)) continue;
        const group = groups.get(emoji) ?? { emoji, count: 0, mine: false };
        group.count++;
        group.mine ||= id === viewerId;
        groups.set(emoji, group);
    }
    return [...groups.values()];
}

function present(comment: StoredComment, author: Author | null, scope: CommentScope, allowed = new Set<string>()) {
    const reactions = comment.deletedAt ? [] : reactionGroups(comment, allowed, scope.viewerId);
    const identity = comment.deletedAt ? null : author;
    const common = {
        text: comment.deletedAt ? "" : comment.text,
        createdAt: comment.createdAt,
        author: identity ? authorIdentity(identity) : null,
        ...(!comment.deletedAt && comment.atSeconds !== undefined && { atSeconds: comment.atSeconds }),
        ...(comment.parentId && { parentId: String(comment.parentId) }),
        ...(comment.deletedAt ? { deleted: true } : comment.editedAt && { editedAt: comment.editedAt }),
        ...(reactions.length && { reactions })
    };
    return scope.audience === "listeners" ?
        { id: String(comment._id), authorName: identity?.username ?? "Unavailable author", ...common } :
        { _id: String(comment._id), versionId: String(comment.versionId),
            ...(!comment.deletedAt && { userId: comment.userId?.toString() }),
            updatedAt: comment.updatedAt, __v: comment.__v, audience: "band", ...common };
}

export class CommentService {
    async list(scope: CommentScope) {
        const comments = await CommentModel.find(threadFilter(scope)).sort({ createdAt: 1, _id: 1 }).lean();
        const ids = [...new Set(comments.flatMap(comment => !comment.deletedAt && comment.userId ? [String(comment.userId)] : []))];
        const [users, allowed] = await Promise.all([
            UserModel.find({ _id: { $in: ids } }).select(authorFields).lean(),
            comments.some(comment => comment.reactionUsers?.length) ? currentAudience(scope, null) : new Set<string>()
        ]);
        const authors = new Map(users.map(author => [String(author._id), author]));
        const parents = new Map(comments.map(comment => [String(comment._id), comment]));
        const visible = new Set<string>();
        for (const comment of comments) {
            if (comment.deletedAt) continue;
            let ancestor: StoredComment | undefined = comment;
            while (ancestor && !visible.has(String(ancestor._id))) {
                visible.add(String(ancestor._id));
                ancestor = parents.get(String(ancestor.parentId));
            }
        }
        return comments.filter(comment => visible.has(String(comment._id)))
            .map(comment => present(comment, authors.get(String(comment.userId)) ?? null, scope, allowed));
    }

    private async target(scope: CommentScope, id: string, session: ClientSession | null) {
        if (!isObjectIdOrHexString(id)) throw new NotFoundError("Comment not found");
        const comment = await CommentModel.findOne({
            ...threadFilter(scope), _id: id, deletedAt: { $exists: false }
        }).session(session);
        if (!comment) throw new NotFoundError("Comment not found");
        return comment;
    }

    async publish(scope: CommentScope, text: string, parentId: string | undefined, session: ClientSession, atSeconds?: number) {
        if (atSeconds !== undefined) {
            const version = await DemoVersionModel.findById(scope.versionId).select("durationSeconds").session(session);
            if (version?.durationSeconds != null && atSeconds > version.durationSeconds) {
                throw new ValidationError("Timestamp is beyond the end of the mix", []);
            }
        }
        if (parentId) await this.target(scope, parentId, session);
        const author = await UserModel.findById(scope.viewerId).select(authorFields).session(session);
        const comment = new CommentModel({
            versionId: scope.versionId, userId: scope.viewerId, text, parentId, atSeconds, audience: scope.audience
        });
        await comment.save({ session });
        return present(comment, author, scope);
    }

    async edit(scope: CommentScope, id: string, text: string, session: ClientSession) {
        const comment = await this.target(scope, id, session);
        if (!comment.userId?.equals(scope.viewerId)) return null;
        const author = await UserModel.findById(scope.viewerId).select(authorFields).session(session);
        const allowed = await currentAudience(scope, session);
        comment.text = text;
        comment.editedAt = new Date();
        await comment.save({ session });
        return present(comment, author, scope, allowed);
    }

    async remove(scope: CommentScope, id: string, session: ClientSession) {
        const comment = await this.target(scope, id, session);
        if (!comment.userId?.equals(scope.viewerId)) return false;
        // Keep the comment ID for descendants while erasing the author, text and emoji choices.
        await CommentModel.updateOne({ _id: comment._id }, {
            $set: { deletedAt: new Date() }, $unset: { userId: 1, text: 1, editedAt: 1, atSeconds: 1, reactionUsers: 1 }
        }, { session });
        return true;
    }

    async react(scope: CommentScope, id: string, emoji: string, add: boolean, session: ClientSession) {
        const comment = await this.target(scope, id, session);
        const reaction = { userId: scope.viewerId, emoji };
        const change = add ? { $addToSet: { reactionUsers: reaction } } : { $pull: { reactionUsers: reaction } };
        const updated = await CommentModel.findByIdAndUpdate(comment._id, change, {
            session, returnDocument: "after", timestamps: false
        }).orFail();
        return reactionGroups(updated, await currentAudience(scope, session), scope.viewerId);
    }

    async reactors(scope: CommentScope, id: string) {
        const allowed = await currentAudience(scope, null, true);
        const comment = await this.target(scope, id, null);
        const emojisByUser = new Map<string, string[]>();
        for (const { userId, emoji } of comment.reactionUsers ?? []) {
            const id = String(userId);
            if (!allowed.has(id)) continue;
            const emojis = emojisByUser.get(id) ?? [];
            emojis.push(emoji);
            emojisByUser.set(id, emojis);
        }
        const users = await UserModel.find({ _id: { $in: [...emojisByUser.keys()] } }).select(authorFields).lean();
        return users.map(author => ({ author: authorIdentity(author), emojis: emojisByUser.get(String(author._id))! }));
    }
}

// Call only after authorizing the corresponding thread.
export async function sendThreadAuthor(res: Response, scope: CommentScope, authorId: string, photo: boolean) {
    if (!isObjectIdOrHexString(authorId)) throw new NotFoundError("Author unavailable");
    const filter = { ...threadFilter(scope), deletedAt: { $exists: false } };
    const isAuthor = await CommentModel.exists({ ...filter, userId: authorId });
    if (!isAuthor && (!await CommentModel.exists({ ...filter, "reactionUsers.userId": authorId }) ||
        !(await currentAudience(scope, null, true)).has(authorId))) throw new NotFoundError("Author unavailable");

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
