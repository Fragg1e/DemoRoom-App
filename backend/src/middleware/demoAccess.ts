import type { RequestHandler } from "express";
import { BandService } from "../services/bandService.js";
import { DemoService } from "../services/demoService.js";
import { NotFoundError } from "../utils/apperrors.js";

import { objectIdSchema } from "../validation/demoSchemas.js";

export const requireUploadBand: RequestHandler = async (req, res, next) => {
    if (req.query.bandId === undefined) {
        const band = await bands.getPersonalWorkspace(req.user!.sub);
        res.locals.uploadBandId = band.id;
        next();
        return;
    }
    const bandId = objectIdSchema.safeParse(req.query.bandId);
    if (!bandId.success) {
        res.status(400).json({ message: "A valid bandId query parameter is required" });
        return;
    }
    const band = await bands.findBandById(bandId.data);
    if (!band?.memberIds.some(id => id.toString() === req.user!.sub)) {
        throw new NotFoundError("Band not found");
    }
    res.locals.uploadBandId = bandId.data;
    next();
};

const demos = new DemoService();
const bands = new BandService();

export const requireBandMember: RequestHandler<{ id: string }> = async (req, _res, next) => {
    const demo = await demos.getDemoById(req.params.id);
    if (!demo) throw new NotFoundError("Demo not found");

    const band = await bands.findBandById(demo.bandId.toString());
    if (!band?.memberIds.some(id => id.toString() === req.user!.sub)) {
        throw new NotFoundError("Demo not found");
    }

    next();
};
