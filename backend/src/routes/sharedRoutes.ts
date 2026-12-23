import { randomBytes } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { authenticateJWT } from "../middleware/auth.middleware.js";
import { BandModel } from "../models/bandModel.js";
import { CommentModel } from "../models/commentModel.js";
import { DemoModel } from "../models/demoModel.js";
import { DemoVersionModel } from "../models/demoVersionModel.js";
import { UserModel } from "../models/userModel.js";
import { ConflictError, NotFoundError } from "../utils/apperrors.js";
import { objectIdSchema } from "../validation/demoSchemas.js";
import { listeningCopy } from "../services/listeningCopy.js";

const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const reactionSchema = z.enum(["heart", "fire", "applause", "mindblown"]);

export const ownerSharing = Router({ mergeParams: true });
ownerSharing.use(authenticateJWT);

async function ownerState(id: string, userId: string) {
    const demo = await DemoModel.findOne({ _id: id, userId }).select("+share");
    if (!demo) throw new NotFoundError("Demo not found");
    const listeners = demo.share?.grants ?? [];
    const users = await UserModel.find({ _id: { $in: listeners.map(listener => listener.userId) } })
        .select("username");
    const names = new Map(users.map(user => [user.id, user.username]));
    return {
        token: demo.share?.token ?? null,
        listeners: listeners.map(listener => ({
            id: listener.userId.toString(),
            name: names.get(listener.userId.toString()) ?? "Former account",
            approved: listener.approved
        }))
    };
}

ownerSharing.param("listener", (_req, _res, next, value) => {
    next(objectIdSchema.safeParse(value).success ? undefined : new NotFoundError("Listener not found"));
});

ownerSharing.get("/", async (req, res) => {
    res.json(await ownerState(demoId(req.params), req.user!.sub));
});

ownerSharing.put("/", async (req, res) => {
    const id = demoId(req.params);
    const userId = req.user!.sub;
    const parsed = z.object({ enabled: z.boolean() }).safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ message: "Sharing state is required" });
        return;
    }
    const owner = { _id: id, userId };
    if (parsed.data.enabled) {
        await DemoModel.updateOne({ ...owner, share: { $exists: false } }, {
            $set: { share: { token: randomBytes(32).toString("base64url"), grants: [] } }
        }, { timestamps: false });
    } else {
        await DemoModel.updateOne(owner, { $unset: { share: 1 } }, { timestamps: false });
    }
    res.json(await ownerState(id, userId));
});

ownerSharing.put("/:listener", async (req, res) => {
    const id = demoId(req.params);
    const filter = { _id: id, userId: req.user!.sub, "share.grants.userId": req.params.listener };
    const result = await DemoModel.updateOne(filter, { $set: { "share.grants.$.approved": true } }, { timestamps: false });
    if (!result.matchedCount) throw new NotFoundError("Listener not found");
    res.json(await ownerState(id, req.user!.sub));
});

ownerSharing.delete("/:listener", async (req, res) => {
    const id = demoId(req.params);
    await DemoModel.updateOne({ _id: id, userId: req.user!.sub, "share.token": { $exists: true } }, {
        $pull: { "share.grants": { userId: req.params.listener } }
    }, { timestamps: false });
    res.json(await ownerState(id, req.user!.sub));
});

function demoId(params: unknown) {
    const parsed = z.object({ id: objectIdSchema }).safeParse(params);
    if (!parsed.success) throw new NotFoundError("Demo not found");
    return parsed.data.id;
}

export const shared = Router();
shared.use(authenticateJWT);

async function lookup(token: string, userId: string) {
    if (!tokenSchema.safeParse(token).success) throw new NotFoundError("Link unavailable");
    const demo = await DemoModel.findOne({ "share.token": token }).select("+share +reactions");
    if (!demo) throw new NotFoundError("Link unavailable");
    const listener = demo.share?.grants.find(entry => entry.userId.toString() === userId);
    const privileged = demo.userId.toString() === userId
        || !!await BandModel.exists({ _id: demo.bandId, memberIds: userId });
    return { demo, listener, privileged, allowed: privileged || listener?.approved === true };
}

function accessFilter(token: string, userId: string, privileged: boolean) {
    return {
        "share.token": token,
        ...(privileged ? {} : { "share.grants": { $elemMatch: { userId, approved: true } } })
    };
}

function reactionSummary(reactions: Map<string, string> | undefined, userId: string) {
    const counts = { heart: 0, fire: 0, applause: 0, mindblown: 0 };
    for (const value of reactions?.values() ?? []) {
        const reaction = reactionSchema.safeParse(value);
        if (reaction.success) counts[reaction.data]++;
    }
    return { counts, mine: reactions?.get(userId) ?? null };
}

async function comments(versionId: string) {
    const entries = await CommentModel.find({ versionId, listener: true }).sort({ createdAt: 1, _id: 1 });
    const users = await UserModel.find({ _id: { $in: entries.map(entry => entry.userId) } }).select("username");
    const names = new Map(users.map(user => [user.id, user.username]));
    return entries.map(entry => ({
        id: entry.id, text: entry.text, name: names.get(entry.userId.toString()) ?? "Former account"
    }));
}

shared.get("/:token", async (req, res) => {
    const userId = req.user!.sub;
    const { demo, listener, allowed } = await lookup(req.params.token, userId);
    if (!allowed) {
        res.json({ state: listener ? "pending" : "request" });
        return;
    }
    const version = await DemoVersionModel.findOne({ _id: demo.currentVersionId, demoId: demo._id });
    if (!version) throw new NotFoundError("Link unavailable");
    res.json({
        state: "approved", title: demo.title,
        version: { id: version.id, number: version.versionNumber, date: version.createdAt ?? version._id.getTimestamp() },
        comments: await comments(version.id),
        reactions: reactionSummary(demo.reactions, userId)
    });
});

shared.post("/:token/request", async (req, res) => {
    const { token } = req.params;
    const userId = req.user!.sub;
    const { demo, allowed, listener } = await lookup(token, userId);
    if (!allowed && !listener) {
        await DemoModel.updateOne({
            _id: demo._id, "share.token": token, "share.grants.userId": { $ne: userId }
        }, { $push: { "share.grants": { userId, approved: false } } }, { timestamps: false });
    }
    res.sendStatus(204);
});

shared.get("/:token/audio/:version", async (req, res) => {
    const { token, version: versionId } = req.params;
    const userId = req.user!.sub;
    const { demo, allowed } = await lookup(token, userId);
    if (!allowed || !objectIdSchema.safeParse(versionId).success || demo.currentVersionId?.toString() !== versionId) {
        throw new NotFoundError("Recording unavailable");
    }
    const version = await DemoVersionModel.findOne({ _id: versionId, demoId: demo._id });
    if (!version) throw new NotFoundError("Recording unavailable");
    const copy = await listeningCopy(version.id, version.audioPath);
    const latest = await lookup(token, userId);
    if (!latest.allowed || latest.demo.currentVersionId?.toString() !== versionId) {
        throw new NotFoundError("Recording unavailable");
    }
    res.sendFile(copy);
});

shared.post("/:token/comments", async (req, res) => {
    const parsed = z.object({ versionId: objectIdSchema, text: z.string().trim().min(1).max(5000) }).safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ message: "A version and comment are required" });
        return;
    }
    const { token } = req.params;
    const { versionId, text } = parsed.data;
    const userId = req.user!.sub;
    const { allowed, privileged } = await lookup(token, userId);
    if (!allowed) throw new NotFoundError("Link unavailable");
    await DemoModel.db.transaction(async session => {
        const result = await DemoModel.updateOne({
            ...accessFilter(token, userId, privileged), currentVersionId: versionId
        }, { $inc: { writeRevision: 1 } }, { session, timestamps: false });
        if (!result.matchedCount) throw new ConflictError("Access or the current version changed");
        await new CommentModel({ versionId, userId, text, listener: true }).save({ session });
    });
    res.status(201).json(await comments(versionId));
});

shared.put("/:token/reaction", async (req, res) => {
    const parsed = z.object({ reaction: reactionSchema.nullable() }).safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ message: "Invalid reaction" });
        return;
    }
    const { token } = req.params;
    const userId = req.user!.sub;
    const { allowed, privileged } = await lookup(token, userId);
    if (!allowed) throw new NotFoundError("Link unavailable");
    const field = "reactions." + userId;
    const update = parsed.data.reaction ? { $set: { [field]: parsed.data.reaction } } : { $unset: { [field]: 1 } };
    const demo = await DemoModel.findOneAndUpdate(accessFilter(token, userId, privileged), update, {
        returnDocument: "after", timestamps: false
    }).select("+reactions");
    if (!demo) throw new NotFoundError("Link unavailable");
    res.json(reactionSummary(demo.reactions, userId));
});

export const listenerHistory = Router({ mergeParams: true });
listenerHistory.get("/:versionId/listener-comments", authenticateJWT, async (req, res) => {
    const id = demoId(req.params);
    const number = Number(req.params.versionId);
    if (!Number.isSafeInteger(number) || number < 1) throw new NotFoundError("Version not found");
    const demo = await DemoModel.findOne({ _id: id, userId: req.user!.sub });
    if (!demo) throw new NotFoundError("Demo not found");
    const version = await DemoVersionModel.findOne({ demoId: id, versionNumber: number });
    if (!version) throw new NotFoundError("Version not found");
    res.json(await comments(version.id));
});
