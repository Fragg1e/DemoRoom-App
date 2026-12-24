import { randomBytes } from "node:crypto";
import type { RequestHandler } from "express";
import mongoose, { type ClientSession } from "mongoose";
import { lockBandMembership } from "../services/bandManagement.js";
import { DemoModel } from "../models/demoModel.js";
import { UserModel } from "../models/userModel.js";
import { ConflictError, ForbiddenError, NotFoundError } from "../utils/apperrors.js";

type ShareHandler = RequestHandler<{ id: string }>;
type ListenerHandler = RequestHandler<{ id: string; userId: string }>;

// Keep the token captured by the request across transaction retries. An old
// approval must never apply to a replacement link for the same demo.
async function updateSharing(id: string, userId: string, write: (session: ClientSession) => PromiseLike<{ matchedCount: number }>) {
    return mongoose.connection.transaction(async session => {
        const result = await write(session);
        const demo = await DemoModel.findOne({ _id: id, userId }).select("bandId").session(session);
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
    const token = await currentToken(req.params.id);
    res.set("Cache-Control", "no-store").json({ path: token ? `/s/${token}` : null });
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
