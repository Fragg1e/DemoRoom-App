import { Router, type Request } from "express";
import { validate } from "../middleware/validate.middleware.js";
import { BandModel, bandParamsSchema } from "../models/bandModel.js";
import { metadata, Release } from "../models/release.js";
import { NotFoundError } from "../utils/apperrors.js";
import { objectIdSchema } from "../validation/demoSchemas.js";

const router = Router({ mergeParams: true });
const save = bandParamsSchema.extend({ body: metadata });
const edit = save.extend({ params: save.shape.params.extend({ releaseId: objectIdSchema }) });

function view(row: InstanceType<typeof Release>, account: string) {
    const { _id, type, title, artist, releaseDate } = row;
    return { _id, type, title, artist, releaseDate, canEdit: row.creatorId.equals(account) };
}

async function workspace(_id: string, memberIds: string) {
    const band = await BandModel.findOne({ _id, memberIds }).select("name personal");
    if (!band) throw new NotFoundError("Workspace unavailable");
    return band;
}

router.get("/", validate(bandParamsSchema), async (req: Request<{ id: string }>, res) => {
    const account = req.user!.sub;
    const { name, personal } = await workspace(req.params.id, account);
    const rows = await Release.find({ bandId: req.params.id }).sort({ updatedAt: -1 });
    res.json({ name, personal, releases: rows.map(row => view(row, account)) });
});

router.post("/", validate(save), async (req: Request<{ id: string }>, res) => {
    const creatorId = req.user!.sub;
    await workspace(req.params.id, creatorId);
    const row = await Release.create({ ...req.body, creatorId, bandId: req.params.id });
    res.status(201).json(view(row, creatorId));
});

router.put("/:releaseId", validate(edit), async (req: Request<{ id: string; releaseId: string }>, res) => {
    const creatorId = req.user!.sub;
    await workspace(req.params.id, creatorId);
    const row = await Release.findOneAndUpdate({
        _id: req.params.releaseId, bandId: req.params.id, creatorId
    }, { $set: req.body }, { returnDocument: "after" });
    if (!row) throw new NotFoundError("Release unavailable");
    res.json(view(row, creatorId));
});

export default router;
