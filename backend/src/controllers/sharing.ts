import { randomBytes } from "node:crypto";
import type { RequestHandler } from "express";
import mongoose, { type ClientSession } from "mongoose";
import { lockBandMembership } from "../services/bandManagement.js";
import { availableDemo, DemoModel } from "../models/demoModel.js";
import { BandModel } from "../models/bandModel.js";
import { UserModel } from "../models/userModel.js";
import { ConflictError, ForbiddenError, NotFoundError } from "../utils/apperrors.js";

type ShareHandler = RequestHandler<{ id: string }>;
type ListenerHandler = RequestHandler<{ id: string; userId: string }>;

// Keep the token captured by the request across transaction retries. An old
// approval must never apply to a replacement link for the same demo.
async function updateSharing(id: string, userId: string, write: (session: ClientSession) => PromiseLike<{ matchedCount: number }>) {
    return mongoose.connection.transaction(async session => {
        const result = await write(session);
        const demo = await DemoModel.findOne({ _id: id, userId, ...availableDemo }).select("bandId").session(session);
        if (!demo) throw new NotFoundError("Demo not found");
        if (!await lockBandMembership(demo.bandId, userId, session)) {
            throw new ForbiddenError("You must be a member of this band");
        }
        return result.matchedCount;
    });
}

async function currentToken(id: string) {
    const demo = await DemoModel.findById(id).select("shareToken").lean();
    if (!demo) throw new NotFoundError("Demo not found");
    return demo.shareToken;
}

export const getShare: ShareHandler = async (req, res) => {
    const demo = await DemoModel.findOne({ _id: req.params.id, userId: req.user!.sub })
        .select("bandId +shareToken +listenToken").lean();
    if (!demo) throw new NotFoundError("Demo not found");
    const personal = await BandModel.exists({ _id: demo.bandId, personal: true, ownerId: req.user!.sub, memberIds: req.user!.sub });
    res.set("Cache-Control", "no-store").json({
        path: demo.shareToken ? `/s/${demo.shareToken}` : null,
        ...(personal && { listenPath: demo.listenToken ? `/listen/${demo.listenToken}` : null })
    });
};

export const enableListening: ShareHandler = async (req, res) => {
    const userId = req.user!.sub;
    const candidate = randomBytes(32).toString("base64url");
    const token = await mongoose.connection.transaction(async session => {
        const demo = await DemoModel.findOne({ _id: req.params.id, userId, ...availableDemo })
            .select("bandId +listenToken").session(session);
        if (!demo) throw new NotFoundError("Demo not found");
        const locked = await BandModel.updateOne(
            { _id: demo.bandId, personal: true, ownerId: userId, memberIds: userId },
            { $inc: { __v: 1 } }, { session, timestamps: false }
        );
        if (!locked.matchedCount) throw new ForbiddenError("Only personal demos support listen-only links");
        if (demo.listenToken) return demo.listenToken;
        demo.listenToken = candidate;
        await demo.save({ session });
        return candidate;
    });
    res.set("Cache-Control", "no-store").json({ path: `/listen/${token}` });
};

export const revokeListening: ShareHandler = async (req, res) => {
    await DemoModel.updateOne({ _id: req.params.id, userId: req.user!.sub }, { $unset: { listenToken: 1 } });
    res.sendStatus(204);
};

export const enableShare: ShareHandler = async (req, res) => {
    const { id } = req.params;
    const candidate = randomBytes(32).toString("base64url");
    const enabled = await updateSharing(id, req.user!.sub, session => DemoModel.updateOne(
        { _id: id, shareToken: { $exists: false } },
        { $set: { shareToken: candidate } }, { session }
    ));
    const token = enabled ? candidate : await currentToken(id);
    if (!token) throw new ConflictError("Sharing was revoked during enable");
    res.set("Cache-Control", "no-store").json({ path: `/s/${token}` });
};

export const revokeShare: ShareHandler = async (req, res) => {
    const result = await DemoModel.updateOne(
        { _id: req.params.id, userId: req.user!.sub },
        { $unset: { shareToken: 1, pendingIds: 1, listenerIds: 1 } }
    );
    if (!result.matchedCount) throw new NotFoundError("Demo not found");
    res.sendStatus(204);
};

export const getListeners: ShareHandler = async (req, res) => {
    const demo = await DemoModel.findById(req.params.id).select("pendingIds listenerIds").lean();
    if (!demo) throw new NotFoundError("Demo not found");

    const approved = new Set(demo.listenerIds?.map(String));
    const ids = [...approved, ...(demo.pendingIds ?? [])];
    const users = await UserModel.find({ _id: { $in: ids } }).select("username").lean();
    res.set("Cache-Control", "no-store").json(users.map(({ _id, username }) => ({
        id: _id.toString(), username, status: approved.has(_id.toString()) ? "approved" : "pending"
    })));
};

export const approveListener: ListenerHandler = async (req, res) => {
    const { id, userId } = req.params;
    const shareToken = await currentToken(id);
    if (!shareToken) throw new NotFoundError("No active link");
    const approved = await updateSharing(id, req.user!.sub, session => DemoModel.updateOne(
        { _id: id, shareToken, pendingIds: userId },
        { $pull: { pendingIds: userId }, $addToSet: { listenerIds: userId } }, { session }
    ));
    if (!approved) throw new NotFoundError("No pending request");
    res.sendStatus(204);
};

export const removeListener: ListenerHandler = async (req, res) => {
    const { id, userId } = req.params;
    const shareToken = await currentToken(id);
    if (!shareToken) throw new NotFoundError("No active link");
    const active = await updateSharing(id, req.user!.sub, session => DemoModel.updateOne(
        { _id: id, shareToken },
        { $pull: { pendingIds: userId, listenerIds: userId } }, { session }
    ));
    if (!active) throw new NotFoundError("Link revoked");
    res.sendStatus(204);
};
