import { randomBytes } from "node:crypto";
import { Router, type Request } from "express";
import mongoose, { model, Schema, type ClientSession } from "mongoose";
import { z } from "zod";
import { authenticateJWT } from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import { BandModel } from "../models/bandModel.js";
import { availableDemo, DemoModel } from "../models/demoModel.js";
import { DemoVersionModel } from "../models/demoVersionModel.js";
import { ConflictError, NotFoundError, ValidationError } from "../utils/apperrors.js";
import { objectIdSchema } from "../validation/demoSchemas.js";
import { sendListeningCopy } from "../controllers/shared.js";

const ListeningSet = model("ListeningSet", new Schema({
    ownerId: { type: Schema.Types.ObjectId, required: true, index: true },
    token: { type: String, required: true, unique: true },
    title: { type: String, required: true },
    demoIds: { type: [Schema.Types.ObjectId], required: true },
    revision: { type: Number, required: true, default: 0 }
}));

const fields = z.strictObject({
    title: z.string().trim().min(1).max(100),
    demoIds: z.array(objectIdSchema.transform(id => id.toLowerCase())).min(1).max(30)
        .refine(ids => new Set(ids).size === ids.length, "Each demo can appear only once")
});
const params = z.object({ id: objectIdSchema });
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const sharedParams = z.object({ token });
const trackParams = sharedParams.extend({ demoId: objectIdSchema });
const router = Router();
router.use((_req, res, next) => {
    res.set({ "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" });
    next();
}, authenticateJWT);

const sharedBy = (userId: string) => ({ ...availableDemo, userId, shareToken: { $exists: true }, currentVersionId: { $ne: null } });

async function validateTracks(ownerId: string, demoIds: string[], session: ClientSession) {
    // Conflict with revocation or departure between validation and saving the set.
    const filter = { ...sharedBy(ownerId), _id: { $in: demoIds } };
    const options = { session, timestamps: false };
    const demos = await DemoModel.updateMany(filter, { $inc: { __v: 1 } }, options);
    const tracks = await DemoModel.find(filter).select("bandId").session(session).lean();
    const bands = [...new Set(tracks.map(track => String(track.bandId)))];
    const memberships = await BandModel.updateMany({ _id: { $in: bands }, memberIds: ownerId },
        { $inc: { __v: 1 } }, options);
    if (demos.matchedCount !== demoIds.length || memberships.matchedCount !== bands.length) {
        throw new ValidationError("Choose only your currently shared demos in bands you belong to", []);
    }
}

function present(set: { _id: unknown; token: string; title: string; demoIds: unknown[]; revision: number }) {
    return { id: String(set._id), path: "/sets/" + set.token, title: set.title, demoIds: set.demoIds, revision: set.revision };
}

router.get("/", async (req, res) => {
    const ownerId = req.user!.sub;
    const bands = await BandModel.find({ memberIds: ownerId }).distinct("_id");
    const [sets, demos] = await Promise.all([
        ListeningSet.find({ ownerId }).sort({ title: 1 }).lean(),
        DemoModel.find({ ...sharedBy(ownerId), bandId: { $in: bands } })
            .select("title").sort({ title: 1 }).lean()
    ]);
    res.json({ sets: sets.map(present), demos: demos.map(demo => ({ id: String(demo._id), title: demo.title })) });
});

router.post("/", validate(z.object({ body: fields })), async (req, res) => {
    const ownerId = req.user!.sub;
    const set = await mongoose.connection.transaction(async session => {
        await validateTracks(ownerId, req.body.demoIds, session);
        return new ListeningSet({ ...req.body, ownerId, token: randomBytes(32).toString("base64url") }).save({ session });
    });
    res.status(201).json(present(set));
});

router.patch("/:id", validate(z.object({ params, body: fields.extend({ revision: z.number().int().min(0) }) })),
    async (req, res) => {
        const ownerId = req.user!.sub;
        const { title, demoIds, revision } = req.body;
        const filter = { _id: req.params.id, ownerId };
        const set = await mongoose.connection.transaction(async session => {
            const updated = await ListeningSet.findOneAndUpdate({ ...filter, revision },
                { $set: { title, demoIds }, $inc: { revision: 1 } }, { session, returnDocument: "after" });
            if (!updated) {
                if (!await ListeningSet.exists(filter).session(session)) throw new NotFoundError("Listening set unavailable");
                throw new ConflictError("The set changed. Refresh and retry.");
            }
            await validateTracks(ownerId, demoIds, session);
            return updated;
        });
        res.json(present(set));
    });

router.delete("/:id", validate(z.object({ params })), async (req, res) => {
    const result = await ListeningSet.deleteOne({ _id: req.params.id, ownerId: req.user!.sub });
    if (!result.deletedCount) throw new NotFoundError("Listening set unavailable");
    res.sendStatus(204);
});

async function accessibleTracks(link: string, viewer: string, demoId?: string) {
    const set = await ListeningSet.findOne({ token: link }).lean();
    if (!set) throw new NotFoundError("Listening set unavailable");
    const ids = set.demoIds.map(String);
    if (demoId && !ids.includes(demoId)) throw new NotFoundError("Track unavailable");
    const memberBands = await BandModel.find({ memberIds: viewer }).distinct("_id");
    const demos = await DemoModel.find({
        ...availableDemo,
        _id: { $in: demoId ? [demoId] : ids },
        userId: set.ownerId,
        shareToken: { $exists: true },
        currentVersionId: { $ne: null },
        $or: [{ userId: viewer }, { listenerIds: viewer }, { bandId: { $in: memberBands } }]
    }).select("title currentVersionId").lean();
    const versions = await DemoVersionModel.find({ _id: { $in: demos.map(demo => demo.currentVersionId) } })
        .select("demoId versionNumber audioAlternative").lean();
    const byId = new Map(versions.map(version => [String(version._id), version]));
    const tracks = new Map(demos.flatMap(demo => {
        const version = byId.get(String(demo.currentVersionId));
        return version?.demoId.equals(demo._id)
            ? [[String(demo._id), { id: String(demo._id), title: demo.title, versionNumber: version.versionNumber,
                audioAlternative: version.audioAlternative, versionId: String(version._id) }] as const] : [];
    }));
    if (!tracks.size) throw new NotFoundError("Listening set unavailable");
    return { title: set.title, tracks: ids.flatMap(id => tracks.get(id) ?? []) };
}

router.get("/shared/:token", validate(z.object({ params: sharedParams })), async (req: Request<{ token: string }>, res) => {
    const set = await accessibleTracks(req.params.token, req.user!.sub);
    res.json({ title: set.title, tracks: set.tracks.map(({ id, title, versionNumber, audioAlternative }) =>
        ({ id, title, versionNumber, audioAlternative })) });
});

router.get("/shared/:token/tracks/:demoId", validate(z.object({ params: trackParams })), async (req: Request<{ token: string; demoId: string }>, res) => {
    const { tracks: [track] } = await accessibleTracks(req.params.token, req.user!.sub, req.params.demoId);
    if (!track) throw new NotFoundError("Track unavailable");
    res.json({ title: track.title, versionNumber: track.versionNumber, audioAlternative: track.audioAlternative });
});

router.get("/shared/:token/tracks/:demoId/audio/:versionNumber", validate(z.object({
    params: trackParams.extend({ versionNumber: z.string().regex(/^[1-9][0-9]*$/) })
})), async (req: Request<{ token: string; demoId: string; versionNumber: string }>, res, next) => {
    const { tracks: [track] } = await accessibleTracks(req.params.token, req.user!.sub, req.params.demoId);
    if (!track || String(track.versionNumber) !== req.params.versionNumber) throw new NotFoundError("Track unavailable");
    await sendListeningCopy(track.versionId, res, next, async () => {
        const { tracks: [latest] } = await accessibleTracks(req.params.token, req.user!.sub, req.params.demoId);
        if (latest?.versionId !== track.versionId) throw new NotFoundError("Track unavailable");
    });
});

export default router;
