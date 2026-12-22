import releases from "./releaseRoutes.js";
import { z } from "zod";
import { objectIdSchema } from "../validation/demoSchemas.js";
import * as management from "../services/bandManagement.js";

import { authenticateJWT } from "../middleware/auth.middleware.js";
import { parts, bandParamsSchema, createBandSchema } from "../models/bandModel.js";
import { Router, type Request } from "express";
import { BandController } from "../controllers/band.js";
import {validate} from '../middleware/validate.middleware.js';

const router = Router({ mergeParams: true });
const bandController = new BandController();

// base route is "/api/bands"
const band = validate(bandParamsSchema);
const account = validate(z.object({
    params: bandParamsSchema.shape.params.extend({ accountId: objectIdSchema })
}));
const invite = validate(bandParamsSchema.extend({
    body: z.object({ accountId: objectIdSchema })
}));
const favourite = validate(z.object({
    body: z.object({ favouriteBandId: objectIdSchema.nullable() })
}));

router.use(authenticateJWT);
router.use("/:id/releases", releases);
router.get("/favourite", async (req, res) => {
    res.json(await management.favourite(req.user!.sub));
});
router.put("/favourite", favourite, async (req, res) => {
    res.json(await management.setFavourite(req.user!.sub, req.body.favouriteBandId));
});
router.get("/invitations", async (req, res) => {
    res.json(await management.invitations(req.user!.sub));
});
const link = z.object({ params: z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }) });
router.use(["/invite-links", "/:id/invite-link"], (_req, res, next) => {
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
    next();
});
router.get("/invite-links/:token", validate(link), async (req: Request<{ token: string }>, res) => {
    res.json(await management.previewInviteLink(req.params.token, req.user!.sub));
});
router.post("/invite-links/:token", validate(link.extend({ body: z.strictObject({ instruments: parts }) })), async (req: Request<{ token: string }>, res) => {
    res.json(await management.redeemInviteLink(req.params.token, req.user!.sub, req.body.instruments));
});
router.post("/:id/invite-link", band, async (req: Request<{ id: string }>, res) => {
    res.status(201).json(await management.createInviteLink(req.params.id, req.user!.sub));
});
router.delete("/:id/invite-link", band, async (req: Request<{ id: string }>, res) => {
    await management.revokeInviteLink(req.params.id, req.user!.sub);
    res.sendStatus(204);
});
const rename = validate(bandParamsSchema.extend({
    body: createBandSchema.shape.body.pick({ name: true }).strict()
}));
router.patch("/:id", rename, async (req: Request<{ id: string }>, res) => {
    res.json(await management.rename(req.params.id, req.user!.sub, req.body.name));
});
router.get("/:id/members", band, async (req: Request<{ id: string }>, res) => {
    res.json(await management.roster(req.params.id, req.user!.sub));
});
router.get("/:id/members/:accountId", account, async (req: Request<{ id: string; accountId: string }>, res) => {
    res.json(await management.musician(req.params.id, req.user!.sub, req.params.accountId.toLowerCase()));
});
router.put("/:id/membership", validate(bandParamsSchema.extend({
    body: z.strictObject({ instruments: parts, shareMembership: z.boolean(), shareProfile: z.boolean() })
})), async (req: Request<{ id: string }>, res) => {
    await management.editMembership(req.params.id, req.user!.sub, req.body);
    res.sendStatus(204);
});
router.post("/:id/invitations", invite, async (req: Request<{ id: string }>, res) => {
    await management.invite(req.params.id, req.user!.sub, req.body.accountId);
    res.sendStatus(204);
});
router.delete("/:id/invitations/:accountId", account, async (req: Request<{ id: string; accountId: string }>, res) => {
    await management.cancel(req.params.id, req.user!.sub, req.params.accountId.toLowerCase());
    res.sendStatus(204);
});
const accept = validate(bandParamsSchema.extend({ body: z.strictObject({ instruments: parts }) }));
for (const action of ["accept", "decline"] as const) {
    router.post(`/:id/${action}`, action === "accept" ? accept : band, async (req: Request<{ id: string }>, res) => {
        await management.respond(req.params.id, req.user!.sub, action === "accept" ? req.body.instruments : undefined);
        res.sendStatus(204);
    });
}
router.delete("/:id/members/:accountId", account, async (req: Request<{ id: string; accountId: string }>, res) => {
    await management.remove(req.params.id, req.user!.sub, req.params.accountId.toLowerCase());
    res.sendStatus(204);
});
router.post("/:id/leave", band, async (req: Request<{ id: string }>, res) => {
    await management.remove(req.params.id, req.user!.sub);
    res.sendStatus(204);
});

router.get("/", bandController.getBands);

router.put("/personal", bandController.getPersonalBand);

router.get("/:id", band, bandController.getBandById);

router.post("/", validate(createBandSchema), bandController.createBand);

export default router;
