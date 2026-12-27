import mongoose from "mongoose";
import { Router } from "express";
import { z } from "zod";
import { authenticateJWT } from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import { BandModel } from "../models/bandModel.js";
import { lockBandMembership } from "../services/bandManagement.js";
import { CommentModel } from "../models/commentModel.js";
import { availableDemo, DemoModel, demoParamsSchema } from "../models/demoModel.js";
import { DemoVersionModel } from "../models/demoVersionModel.js";
import { ConflictError } from "../utils/apperrors.js";
import { objectIdSchema } from "../validation/demoSchemas.js";

const router = Router();
router.use((_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
}, authenticateJWT);

router.get("/", async (req, res) => {
    const userId = req.user!.sub;
    const bands = await BandModel.find({ memberIds: userId }).distinct("_id");
    const [demos, formerBandShares] = await Promise.all([
        DemoModel.find({ ...availableDemo, userId, bandId: { $in: bands }, currentVersionId: { $ne: null } })
            .select("title currentVersionId +reviewVersionId +pendingIds").sort({ updatedAt: -1 }).lean(),
        DemoModel.find({ ...availableDemo, userId, bandId: { $nin: bands }, shareToken: { $exists: true } })
            .select("title").sort({ updatedAt: -1 }).lean()
    ]);
    const versions = await DemoVersionModel.find({ demoId: { $in: demos.map(demo => demo._id) } })
        .select("demoId versionNumber").lean();
    const comments = await CommentModel.aggregate<{ _id: typeof versions[number]["_id"]; count: number; latest: Date }>([
        { $match: { versionId: { $in: versions.map(version => version._id) }, audience: "listeners", deletedAt: { $exists: false } } },
        { $group: { _id: "$versionId", count: { $sum: 1 }, latest: { $max: "$createdAt" } } }
    ]);
    const result = demos.map(demo => ({
        id: String(demo._id), title: demo.title, versionId: String(demo.currentVersionId),
        reviewActive: !!demo.reviewVersionId?.equals(demo.currentVersionId),
        pending: demo.pendingIds?.length ?? 0,
        feedback: [] as { version: number; count: number; latest: Date }[]
    }));
    const byDemo = new Map(result.map(item => [item.id, item]));
    const byVersion = new Map(versions.map(version => [String(version._id), version]));
    for (const comment of comments) {
        const version = byVersion.get(String(comment._id));
        if (version) byDemo.get(String(version.demoId))?.feedback.push({
            version: version.versionNumber, count: comment.count, latest: comment.latest
        });
    }
    for (const item of result) item.feedback.sort((a, b) => b.latest.getTime() - a.latest.getTime());
    res.json([...result, ...formerBandShares.map(demo => ({
        id: String(demo._id), title: demo.title, formerBand: true
    }))]);
});

router.put("/:id", validate(demoParamsSchema.extend({
    body: z.strictObject({ active: z.boolean(), versionId: objectIdSchema })
})), async (req, res) => {
    const userId = req.user!.sub;
    const { active, versionId } = req.body;
    await mongoose.connection.transaction(async session => {
        const filter = { ...availableDemo, _id: req.params.id, userId, currentVersionId: versionId };
        const demo = await DemoModel.findOne(filter).select("bandId").session(session);
        if (!demo) throw new ConflictError("This mix is no longer available for review");
        if (!await lockBandMembership(demo.bandId, userId, session)) {
            throw new ConflictError("This mix is no longer available for review");
        }
        await DemoModel.updateOne(filter,
            active ? { $set: { reviewVersionId: versionId } } : { $unset: { reviewVersionId: 1 } },
            { session, timestamps: false });
    });
    res.sendStatus(204);
});

export default router;
