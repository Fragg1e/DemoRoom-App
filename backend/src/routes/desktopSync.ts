import { createHash, randomBytes } from "node:crypto";
import { Router } from "express";
import { Schema, model } from "mongoose";
import { z } from "zod";
import { authenticateJWT } from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import { BandModel } from "../models/bandModel.js";
import { availableDemo, DemoModel } from "../models/demoModel.js";
import { DemoVersionModel } from "../models/demoVersionModel.js";
import { Release } from "../models/release.js";
import { relativeAudioPath } from "../utils/audioPaths.js";
import { ConflictError, NotFoundError, UnauthorizedError } from "../utils/apperrors.js";
import { objectIdSchema } from "../validation/demoSchemas.js";
import { AuthService } from "../services/auth.js";

const router = Router();
const auth = new AuthService();
const Sync = model("DesktopSync", new Schema({
    _id: String, account: String, kind: String, target: String,

    credential: { type: String, index: true }, latest: Boolean, sessionVersion: Number, expires: { type: Date, expires: 0 }
}));
const params = z.object({ kind: z.enum(["demo", "release"]), id: objectIdSchema });
const secret = () => randomBytes(32).toString("base64url");
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const unavailable = () => new NotFoundError("Sync unavailable");

async function source(account: string, kind: string, target: string, latest: boolean, artwork = false) {
    const release = kind === "release" ? await Release.findById(target).select(artwork ? "+cover" : "") : null;
    const demo = kind === "demo"
        ? await DemoModel.findOne({ _id: target, ...availableDemo }).select("bandId title currentVersionId").lean()
        : null;
    const bandId = release?.bandId ?? demo?.bandId;
    if (!bandId || !await BandModel.exists({ _id: bandId, memberIds: account })) throw unavailable();
    const tracks = release?.tracks ?? [{ demoId: target, title: demo!.title, versionId: undefined }];
    const incomplete = () => new ConflictError("Save a title and link every track to an available recording.");
    if (!tracks.length || (release && !release.title)) throw incomplete();
    const demos = demo ? [demo] : await DemoModel.find({ ...availableDemo, bandId, _id: { $in: tracks.map(t => t.demoId) } })
        .select("currentVersionId").lean();
    const owners = new Map(demos.map(d => [String(d._id), d]));
    const mixes = tracks.map(track => {
        const owner = track.demoId && owners.get(track.demoId);
        if (!owner) throw incomplete();
        const id = latest ? owner?.currentVersionId?.toString() : track.versionId;
        if (!id) throw incomplete();
        return { title: track.title, demoId: track.demoId, id };
    });
    const versions = await DemoVersionModel.find({ _id: { $in: mixes.map(m => m.id) } })
        .select("demoId audioPath").lean();
    const files = new Map(versions.map(v => [String(v._id), v]));
    for (const mix of mixes) {
        if (files.get(mix.id)?.demoId.toString() !== mix.demoId) throw incomplete();
    }
    const manifest = {
        target, kind, latest, title: release?.title ?? demo!.title, artist: release?.artist ?? "",
        year: Number(release?.releaseDate?.slice(0, 4)) || null, revision: release?.get("__v") ?? 0,
        cover: !!release?.crop, tracks: mixes.map(({ title, id }) => ({ title, id }))
    };
    return { manifest, files, cover: release?.cover };
}

router.use((_req, res, next) => {
    res.set({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
    next();
});

router.post("/:kind/:id", authenticateJWT, validate(z.object({ params, body: z.strictObject({ latest: z.boolean() }) })),
    async (req, res) => {
        const account = req.user!.sub;
        const sessionVersion = req.user!.sessionVersion!;
        const { kind, id } = params.parse(req.params);
        const target = id.toLowerCase();
        const latest = kind === "demo" || req.body.latest;
        await source(account, kind, target, latest);
        const code = secret();
        await Sync.updateOne({ _id: [account, kind, target].join(":"), $or: [
            { sessionVersion: { $lte: sessionVersion } }, { sessionVersion: { $exists: false } }
        ] }, { $set: {
            account, kind, target, credential: digest(code), latest, sessionVersion,
            expires: new Date(Date.now() + 90 * 86400000)
        } }, { upsert: true });
        res.json({ token: code });
    });

router.delete("/:kind/:id", authenticateJWT, validate(z.object({ params })), async (req, res) => {
    const { kind, id } = params.parse(req.params);
    await Sync.deleteOne({ _id: [req.user!.sub, kind, id.toLowerCase()].join(":") });
    res.sendStatus(204);
});

router.get(["/manifest", "/cover", "/audio/:mix"], async (req, res) => {
    const token = req.get("Authorization")?.match(/^Sync ([\w-]{43})$/)?.[1];
    if (!token) throw new UnauthorizedError("Sync credential required");
    const grant = await Sync.findOne({ credential: digest(token), expires: { $gt: new Date() } });
    if (!grant) throw new UnauthorizedError("Reconnect this item");
    await auth.requireSession(grant.account!, grant.sessionVersion ?? 0);
    const { manifest, files, cover } = await source(grant.account!, grant.kind!, grant.target!, !!grant.latest, req.path === "/cover");
    if (req.path === "/manifest") { res.json(manifest); return; }
    if (req.path === "/cover") {
        if (!cover || String(manifest.revision) !== req.query.revision) throw unavailable();
        res.type("jpeg").send(cover);
        return;
    }
    const version = files.get(String(req.params.mix));
    const path = version && relativeAudioPath(version.audioPath);
    if (!path) throw unavailable();
    res.sendFile(path, { root: process.cwd() });
});

export default router;
