import { Router, type Request, type Response } from "express";
import mongoose from "mongoose";
import multer from "multer";
import { validate } from "../middleware/validate.middleware.js";
import { BandModel, bandParamsSchema } from "../models/bandModel.js";
import { metadata, Release } from "../models/release.js";
import { lockBandMembership } from "../services/bandManagement.js";
import { combineSingleCovers, cropArtwork, maxUploadSize, normalizeArtwork } from "../services/releaseArtwork.js";
import { releaseDemos, validateNewTracks } from "../services/releaseTracks.js";
import { ConflictError, NotFoundError, ValidationError } from "../utils/apperrors.js";
import { objectIdSchema } from "../validation/demoSchemas.js";

const router = Router({ mergeParams: true });
const item = bandParamsSchema.extend({ params: bandParamsSchema.shape.params.extend({ releaseId: objectIdSchema }) });
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxUploadSize, files: 1, fields: 1, fieldSize: 100_000 }
}).single("artwork");
type Params = { id: string; releaseId: string };
type ReleaseDocument = InstanceType<typeof Release>;

function revisionOf(row: ReleaseDocument): number {
    return row.get("__v") ?? 0;
}

function view(row: ReleaseDocument, account: string, automaticCover = false) {
    const { _id, type, title, artist, releaseDate, tracks, crop, updatedAt } = row;
    return { _id, type, title, artist, releaseDate, updatedAt, revision: revisionOf(row), tracks, crop: crop ?? null,
        canEdit: row.creatorId.equals(account), ...(automaticCover && { automaticCover: true }) };
}

function albumTracks(row: ReleaseDocument) {
    return row.type === "Album" && !row.crop ? row.tracks.flatMap(track => track.demoId ?? []) : [];
}

function singleCoverSources(rows: ReleaseDocument[]) {
    const singles = new Map<string, string>();
    for (const row of rows) {
        if (row.type !== "Single" || !row.crop) continue;
        for (const { demoId } of row.tracks) {
            if (demoId && !singles.has(demoId)) singles.set(demoId, row.id);
        }
    }
    return singles;
}

async function matchingSingles(row: ReleaseDocument) {
    const demoIds = albumTracks(row);
    if (!demoIds.length) return [];
    const matches = await Release.find({
        bandId: row.bandId, type: "Single", crop: { $exists: true }, "tracks.demoId": { $in: demoIds },
    }).select("type crop tracks.demoId").sort({ updatedAt: -1 });
    const singles = singleCoverSources(matches);
    return [...new Set(demoIds.flatMap(id => singles.get(id) ?? []))].slice(0, 4);
}

async function workspace(_id: string, memberIds: string) {
    const band = await BandModel.findOne({ _id, memberIds }).select("name personal");
    if (!band) throw new NotFoundError("Workspace unavailable");
    return band;
}

async function applyDraft(req: Request<Params>, row: ReleaseDocument) {
    let body: unknown = req.body;
    if (req.is("multipart/form-data")) {
        try {
            body = JSON.parse(req.body.draft);
        } catch {
            throw new ValidationError("Invalid release draft.", []);
        }
    }

    const parsed = (row.isNew ? metadata : metadata.partial()).safeParse(body);
    if (!parsed.success) throw new ValidationError("Invalid release draft.", parsed.error.issues);
    const { revision, tracks, crop, destinationBandId, ...fields } = parsed.data;
    const sourceBand = row.bandId.toString();
    const moving = !!destinationBandId && destinationBandId !== sourceBand;
    if (!row.isNew && revision === undefined && (tracks !== undefined || crop !== undefined || moving)) {
        throw new ValidationError("Load the current draft before editing tracks or artwork.", []);
    }
    if (!row.isNew && revision !== undefined && revision !== revisionOf(row)) {
        throw new ConflictError("This draft changed since you opened it.");
    }
    // Zod defaults on optional fields still materialize. Only touch submitted fields when editing.
    const submitted = body as Record<string, unknown>;
    for (const [key, value] of Object.entries(fields)) {
        if (row.isNew || Object.hasOwn(submitted, key)) row.set(key, value);
    }
    if (moving) {
        await workspace(destinationBandId, req.user!.sub);
        const selected = tracks ?? row.tracks;
        await validateNewTracks(destinationBandId, selected, []);
        row.set({ bandId: destinationBandId, tracks: selected });
    } else if (tracks) {
        await validateNewTracks(req.params.id, tracks, row.tracks);
        row.set("tracks", tracks);
    }
    if (req.file && !crop) throw new ValidationError("Choose a crop for the uploaded artwork.", []);
    if (crop === null) {
        row.set({ cover: undefined, coverSource: undefined, crop: undefined });
    } else if (crop) {
        const source = req.file ? await normalizeArtwork(req.file.buffer) : row.coverSource;
        if (!source) throw new ValidationError("Choose artwork before cropping.", []);
        const cover = await cropArtwork(source, crop);
        if (req.file) row.set("coverSource", source);
        row.set({ crop, cover });
    }
    const automaticCover = (await matchingSingles(row)).length > 0;
    try {
        await mongoose.connection.transaction(async session => {
            for (const id of [...new Set([sourceBand, row.bandId.toString()])].sort()) {
                if (!await lockBandMembership(id, req.user!.sub, session)) throw new NotFoundError("Workspace unavailable");
            }
            await row.save({ session });
        });
    } catch (error) {
        if (error instanceof mongoose.Error.VersionError) {
            throw new ConflictError("This draft changed since you opened it.");
        }
        throw error;
    }
    return automaticCover;
}

router.get("/latest", validate(bandParamsSchema), async (req: Request<{ id: string }>, res) => {
    await workspace(req.params.id, req.user!.sub);
    const row = await Release.findOne({ bandId: req.params.id }).sort({ updatedAt: -1 })
        .select("bandId type title artist crop tracks.demoId __v");
    res.json(row ? {
        _id: row.id, type: row.type, title: row.title, artist: row.artist,
        crop: row.crop ?? null, revision: revisionOf(row),
        ...((await matchingSingles(row)).length > 0 && { automaticCover: true }),
    } : null);
});

router.get("/summary", validate(bandParamsSchema), async (req: Request<{ id: string }>, res) => {
    await workspace(req.params.id, req.user!.sub);
    const rows = await Release.find({ bandId: req.params.id }).sort({ updatedAt: -1 }).limit(12)
        .select("bandId type title artist crop tracks.demoId __v");
    res.json(await Promise.all(rows.map(async row => ({
        _id: row.id, type: row.type, title: row.title, artist: row.artist,
        crop: row.crop ?? null, revision: revisionOf(row),
        ...((await matchingSingles(row)).length > 0 && { automaticCover: true }),
    }))));
});

router.get("/", validate(bandParamsSchema), async (req: Request<{ id: string }>, res) => {
    const account = req.user!.sub;
    const { name, personal } = await workspace(req.params.id, account);
    const rows = await Release.find({ bandId: req.params.id }).sort({ updatedAt: -1 });
    const selected = req.query.mixes === "selected"
        ? rows.flatMap(row => row.tracks.flatMap(track => track.versionId ? [track.versionId] : []))
        : undefined;
    const demos = await releaseDemos(req.params.id, selected);
    const singles = singleCoverSources(rows);
    res.json({ name, personal,
        releases: rows.map(row => view(row, account, albumTracks(row).some(id => singles.has(id)))), demos });
});

router.post("/", validate(bandParamsSchema), async (req: Request<Params>, res, next) => {
    await workspace(req.params.id, req.user!.sub);
    next();
}, upload, async (req: Request<Params>, res) => {
    const creatorId = req.user!.sub;
    const row = new Release({ bandId: req.params.id, creatorId });
    const automaticCover = await applyDraft(req, row);
    res.status(201).json(view(row, creatorId, automaticCover));
});

router.put("/:releaseId", validate(item), async (req: Request<Params>, res, next) => {
    const creatorId = req.user!.sub;
    await workspace(req.params.id, creatorId);
    const row = await Release.findOne({ _id: req.params.releaseId, bandId: req.params.id, creatorId })
        .select("+coverSource");
    if (!row) throw new NotFoundError("Release unavailable");
    res.locals.release = row;
    next();
}, upload, async (req: Request<Params>, res) => {
    const row: ReleaseDocument = res.locals.release;
    const automaticCover = await applyDraft(req, row);
    res.json(view(row, req.user!.sub, automaticCover));
});

function readArtwork(field: "cover" | "coverSource") {
    return async (req: Request<Params>, res: Response) => {
        const account = req.user!.sub;
        await workspace(req.params.id, account);
        const filter = { _id: req.params.releaseId, bandId: req.params.id };
        const row = await Release.findOne(field === "coverSource" ? { ...filter, creatorId: account } : filter)
            .select(field + " __v bandId type crop tracks.demoId");
        if (row && req.query.revision !== undefined && req.query.revision !== String(revisionOf(row))) {
            throw new ConflictError("This draft changed since you opened it.");
        }
        let artwork = row?.[field];
        if (row && field === "cover" && !artwork) {
            const ids = await matchingSingles(row);
            if (ids.length) {
                const singles = await Release.find({ _id: { $in: ids }, bandId: row.bandId }).select("cover");
                const byId = new Map(singles.map(single => [single.id as string, single.cover]));
                const covers = ids.flatMap(id => byId.get(id) ?? []);
                if (covers.length) artwork = await combineSingleCovers(covers);
            }
        }
        if (!artwork) throw new NotFoundError("Cover unavailable");
        res.set({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" })
            .type("jpeg").send(artwork);
    };
}

router.get("/:releaseId/cover", validate(item), readArtwork("cover"));
router.get("/:releaseId/cover/source", validate(item), readArtwork("coverSource"));

export default router;
