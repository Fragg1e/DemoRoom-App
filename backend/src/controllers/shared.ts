import { ReactionModel, type ReactionKind } from "../models/reactionModel.js";
import mongoose, { type ClientSession } from "mongoose";
import { sendThreadAuthor, type CommentScope } from "../services/commentService.js";
import { applyCommentOperation, commentService, sendCommentResult, type CommentOperation } from "./comment.js";

import type { NextFunction, RequestHandler, Response } from "express";
import { BandModel } from "../models/bandModel.js";
import { lockBandMembership } from "../services/bandManagement.js";
import { DemoModel } from "../models/demoModel.js";
import { DemoVersionModel } from "../models/demoVersionModel.js";
import { ensureListeningCopy } from "../services/listeningCopy.js";
import { ConflictError, NotFoundError } from "../utils/apperrors.js";



const unavailable = () => new NotFoundError("Link unavailable");

export const listenOnly: RequestHandler<{ token: string; versionNumber?: string }> = async (req, res, next) => {
    const { token, versionNumber } = req.params;
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw unavailable();
    const demo = await DemoModel.findOne({ listenToken: token }).select("title userId bandId currentVersionId").lean();
    if (!demo?.currentVersionId || !await BandModel.exists({
        _id: demo.bandId, personal: true, ownerId: demo.userId, memberIds: demo.userId
    })) throw unavailable();
    const version = await DemoVersionModel.findOne({ _id: demo.currentVersionId, demoId: demo._id })
        .select("versionNumber createdAt").lean<{ _id: typeof demo.currentVersionId; versionNumber: number; createdAt: Date }>();
    if (!version) throw unavailable();
    if (versionNumber === undefined) {
        return res.json({ title: demo.title, versionNumber: version.versionNumber, createdAt: version.createdAt });
    }
    if (versionNumber !== String(version.versionNumber)) throw unavailable();
    await sendListeningCopy(String(version._id), res, next);
};

export async function resolveShared(token: string, userId: string, session: ClientSession | null = null) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw unavailable();
    const demo = await DemoModel.findOne({ shareToken: token }).session(session).select("+listenerIds +pendingIds");
    if (!demo?.currentVersionId) throw unavailable();

    const version = await DemoVersionModel.findOne({ _id: demo.currentVersionId, demoId: demo._id })
        .session(session).select("versionNumber createdAt").lean<{ _id: typeof demo.currentVersionId; versionNumber: number; createdAt: Date }>();
    if (!version) throw unavailable();

    const direct = demo.userId.equals(userId) || demo.listenerIds?.some(id => id.equals(userId));
    if (direct || await BandModel.exists({ _id: demo.bandId, memberIds: userId }).session(session)) {
        return { allowed: true as const, viaBand: !direct, demoId: demo._id, bandId: demo.bandId, title: demo.title, version };
    }
    return { allowed: false as const, pending: demo.pendingIds?.some(id => id.equals(userId)) ?? false };
}

export const getShared: RequestHandler<{ token: string }> = async (req, res) => {
    const access = await resolveShared(req.params.token, req.user!.sub);
    if (!access.allowed) return res.status(403).json({ pending: access.pending });
    const { versionNumber, createdAt } = access.version;
    return res.json({ title: access.title, versionNumber, createdAt });
};

export const getSharedAudio: RequestHandler<{ token: string; versionNumber: string }> = async (req, res, next) => {
    const access = await resolveShared(req.params.token, req.user!.sub);
    if (!access.allowed) return res.status(403).json({ pending: access.pending });
    if (req.params.versionNumber !== String(access.version.versionNumber)) throw unavailable();

    await sendListeningCopy(access.version._id.toString(), res, next);
};

export async function sendListeningCopy(versionId: string, res: Response, next: NextFunction) {
    let file: string;
    try {
        file = await ensureListeningCopy(versionId);
    } catch {
        res.status(503).end();
        return;
    }
    if (file.endsWith(".webm")) res.type("audio/webm");
    res.sendFile(file, { root: process.cwd() }, error => {
        if (!error) return;
        if (res.headersSent) return next(error);
        if ("status" in error && error.status === 416) res.status(416).end();
        else res.status(503).end();
    });
}

// Single-host pilot. Each account gets ten submissions per minute across all links.
const attempts = new Map<string, number>();

export const requestAccess: RequestHandler<{ token: string }> = async (req, res) => {
    const userId = req.user!.sub;
    const count = attempts.get(userId) ?? 0;
    if (count >= 10) return res.status(429).end();
    if (!count) setTimeout(() => attempts.delete(userId), 60_000).unref();
    attempts.set(userId, count + 1);

    const shareToken = req.params.token;
    const access = await resolveShared(shareToken, userId);
    if (!access.allowed && !access.pending) {
        const result = await DemoModel.updateOne(
            { shareToken, listenerIds: { $ne: userId } },
            { $addToSet: { pendingIds: userId } },
            { timestamps: false }
        );
        // A concurrent approval is harmless. A rotated link is no longer valid.
        if (!result.matchedCount && !await DemoModel.exists({ shareToken })) throw unavailable();
    }
    return res.status(202).end();
};


type CommentRoute = RequestHandler<{ token: string; versionNumber: string }>;

function requireCurrent(requested: string, current: number) {
    if (requested !== String(current)) throw new ConflictError("The current mix has changed");
}

function listenerScope(access: Extract<Awaited<ReturnType<typeof resolveShared>>, { allowed: true }>,
    viewerId: string): CommentScope {
    return { demoId: access.demoId, versionId: access.version._id, bandId: access.bandId, audience: "listeners", viewerId };
}

export const sharedComments: CommentRoute = async (req, res) => {
    const viewerId = req.user!.sub;
    const access = await resolveShared(req.params.token, viewerId);
    if (!access.allowed) return res.status(403).json({ pending: access.pending });
    requireCurrent(req.params.versionNumber, access.version.versionNumber);
    return res.json(await commentService.list(listenerScope(access, viewerId)));
};

export function sharedCommentOperation(operation: CommentOperation): RequestHandler<{
    token: string; versionNumber: string; commentId?: string;
}> {
    return async (req, res) => {
        const viewerId = req.user!.sub;
        const result = await mongoose.connection.transaction(async session => {
            const access = await resolveShared(req.params.token, viewerId, session);
            if (!access.allowed) return access;
            requireCurrent(req.params.versionNumber, access.version.versionNumber);
            const comment = await applyCommentOperation(listenerScope(access, viewerId), operation,
                req.params.commentId ?? "", req.body, session);
            return { allowed: true as const, comment };
        });
        if (!result.allowed) {
            res.status(403).json({ pending: result.pending });
            return;
        }
        sendCommentResult(res, operation, result.comment);
    };
}

export function sharedAuthor(photo: boolean): RequestHandler<{
    token: string; versionNumber: string; authorId: string;
}> {
    return async (req, res) => {
        const viewerId = req.user!.sub;
        const access = await resolveShared(req.params.token, viewerId);
        if (!access.allowed) {
            res.status(403).json({ pending: access.pending });
            return;
        }
        requireCurrent(req.params.versionNumber, access.version.versionNumber);
        await sendThreadAuthor(res, { ...listenerScope(access, viewerId), shareToken: req.params.token }, req.params.authorId, photo);
    };
}

export const sharedReactors: RequestHandler<{ token: string; versionNumber: string; commentId: string }> =
    async (req, res) => {
        const viewerId = req.user!.sub;
        const access = await resolveShared(req.params.token, viewerId);
        if (!access.allowed) return res.status(403).json({ pending: access.pending });
        requireCurrent(req.params.versionNumber, access.version.versionNumber);
        return res.json(await commentService.reactors({ ...listenerScope(access, viewerId), shareToken: req.params.token }, req.params.commentId));
    };

export const sharedReaction: RequestHandler<{ token: string }> = async (req, res) => {
    const userId = new mongoose.Types.ObjectId(req.user!.sub);
    const result = await mongoose.connection.transaction(async session => {
        const access = await resolveShared(req.params.token, req.user!.sub, session);
        if (!access.allowed) return access;
        const { demoId } = access;
        if (req.method === "PUT" || req.method === "DELETE") {
            // Serialize with revocation and demo deletion, without reordering the library.
            await DemoModel.updateOne({ _id: demoId }, { $inc: { __v: 1 } }, { session, timestamps: false });
            if (access.viaBand && !await lockBandMembership(access.bandId, req.user!.sub, session)) {
                return { allowed: false as const, pending: false };
            }
            if (req.method === "PUT") {
                await ReactionModel.updateOne({ demoId, userId }, { $set: { kind: req.body.kind } }, { upsert: true, session });
            } else {
                await ReactionModel.deleteOne({ demoId, userId }, { session });
            }
        }

        const groups = await ReactionModel.aggregate<{ _id: ReactionKind; count: number; mine: boolean }>([
            { $match: { demoId } },
            { $group: { _id: "$kind", count: { $sum: 1 }, mine: { $max: { $eq: ["$userId", userId] } } } }
        ]).session(session);
        const counts = { like: 0, fire: 0, applause: 0, mindBlown: 0 };
        for (const group of groups) counts[group._id] = group.count;
        return { allowed: true as const, counts, mine: groups.find(group => group.mine)?._id ?? null };
    });
    if (!result.allowed) return res.status(403).json({ pending: result.pending });
    return res.json({ counts: result.counts, mine: result.mine });
};
