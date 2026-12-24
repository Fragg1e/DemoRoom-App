import mongoose, { type ClientSession } from "mongoose";
import type { Request, RequestHandler, Response } from "express";
import { CommentService, sendThreadAuthor, type CommentScope } from "../services/commentService.js";
import { DemoModel } from "../models/demoModel.js";
import { DemoVersionModel } from "../models/demoVersionModel.js";
import { BandModel } from "../models/bandModel.js";
import { NotFoundError } from "../utils/apperrors.js";
import { protectIdentity } from "../services/profilePhoto.js";

export const commentService = new CommentService();
type LibraryRoute = { id: string; versionId: string };

export async function libraryScope(req: Request<LibraryRoute>, audience: CommentScope["audience"],
    session: ClientSession | null = null): Promise<CommentScope> {
    const { id, versionId } = req.params;
    const demo = await DemoModel.findById(id).select("bandId").session(session);
    const version = demo && await DemoVersionModel.findOne({ demoId: demo._id, versionNumber: Number(versionId) }).session(session);
    if (!demo || !version) throw new NotFoundError("Version not found");
    return { demoId: demo._id, bandId: demo.bandId, versionId: version._id, viewerId: req.user!.sub, audience };
}

export function libraryAuthor(audience: CommentScope["audience"], photo: boolean): RequestHandler<
    LibraryRoute & { authorId: string }
> {
    return async (req, res) => {
        protectIdentity(res);
        await sendThreadAuthor(res, await libraryScope(req, audience), req.params.authorId, photo);
    };
}

export function libraryComments(audience: CommentScope["audience"]): RequestHandler<LibraryRoute> {
    return async (req, res) => {
        protectIdentity(res);
        res.json(await commentService.list(await libraryScope(req, audience)));
    };
}

export function libraryReactors(audience: CommentScope["audience"]): RequestHandler<LibraryRoute & { commentId: string }> {
    return async (req, res) => {
        protectIdentity(res);
        res.json(await commentService.reactors(await libraryScope(req, audience), req.params.commentId));
    };
}

export type CommentOperation = "publish" | "edit" | "remove" | "addReaction" | "removeReaction";

export async function applyCommentOperation(scope: CommentScope, operation: CommentOperation, id: string,
    body: { text: string; parentId?: string; atSeconds?: number; emoji: string }, session: ClientSession) {
    // Serialize writes with listener revocation, band membership changes, mix publication and demo deletion.
    await DemoModel.updateOne({ _id: scope.demoId }, { $inc: { __v: 1 } }, { session, timestamps: false });
    await BandModel.updateOne({ _id: scope.bandId }, { $inc: { __v: 1 } }, { session, timestamps: false });
    switch (operation) {
        case "publish": return commentService.publish(scope, body.text, body.parentId, session, body.atSeconds);
        case "edit": return commentService.edit(scope, id, body.text, session);
        case "remove": return commentService.remove(scope, id, session);
        default: return commentService.react(scope, id, body.emoji, operation === "addReaction", session);
    }
}

export function sendCommentResult(res: Response, operation: CommentOperation, result: unknown) {
    if (result === null || result === false) return res.status(403).json({ message: "Only the author can manage this comment" });
    if (operation === "remove") return res.sendStatus(204);
    return res.status(operation === "publish" ? 201 : 200).json(result);
}

export function libraryCommentOperation(operation: CommentOperation): RequestHandler<LibraryRoute & { commentId?: string }> {
    return async (req, res) => {
        protectIdentity(res);
        const result = await mongoose.connection.transaction(async session => {
            const scope = await libraryScope(req, "band", session);
            if (!await BandModel.exists({ _id: scope.bandId, memberIds: scope.viewerId }).session(session)) return;
            return applyCommentOperation(scope, operation, req.params.commentId ?? "", req.body, session);
        });
        if (result === undefined) {
            res.status(403).json({ message: "You must be a member of this band" });
            return;
        }
        sendCommentResult(res, operation, result);
    };
}
