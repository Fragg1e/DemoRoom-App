import { authenticateJWT } from "../middleware/auth.middleware.js";
import { Router } from "express";
import { audioUpload } from "../middleware/audioUpload.js";
import { validate } from "../middleware/validate.middleware.js";
import { demoParamsSchema, updateDemoSchema, demoPatchSchema } from "../models/demoModel.js";
import { DemoController } from "../controllers/demo.js";
import { VersionController } from "../controllers/version.js";
import { getShare, enableShare, revokeShare, getListeners, approveListener, removeListener } from "../controllers/sharing.js";
import { objectIdSchema } from "../validation/demoSchemas.js";
import { z } from "zod";

const demoController = new DemoController();
const { requireBandMember } = new VersionController();
const router = Router({ mergeParams: true });

// base route is "/api/demos"

router.get("/", authenticateJWT, demoController.getAllDemos);

router.post("/", authenticateJWT, audioUpload.single("audio"), demoController.createDemo);

router.get<{id: string}>("/:id", authenticateJWT, validate(demoParamsSchema, "Invalid demo ID"), requireBandMember, demoController.getDemoById);

router.put<{id: string}>("/:id", authenticateJWT, validate(demoParamsSchema, "Invalid demo ID"), requireBandMember, demoController.requireDemoCreator, validate(updateDemoSchema, "Invalid demo details"), demoController.updateDemo);

router.patch<{id: string}>("/:id", authenticateJWT, validate(demoParamsSchema, "Invalid demo ID"), requireBandMember, validate(demoPatchSchema, "Invalid demo changes"), demoController.requireDemoCreator, demoController.patchDemo);

router.delete<{id: string}>("/:id", authenticateJWT, validate(demoParamsSchema, "Invalid demo ID"), requireBandMember, demoController.requireDemoCreator, demoController.deleteDemo);

const shareGuards = [authenticateJWT, validate(demoParamsSchema, "Invalid demo ID")] as const;
const ownerGuards = [...shareGuards, requireBandMember, demoController.requireDemoCreator] as const;
const listenerParams = z.object({ params: z.object({ id: objectIdSchema, userId: objectIdSchema }) });

router.route("/:id/share")
    .get(...ownerGuards, getShare)
    .put(...ownerGuards, enableShare)
    .delete(...shareGuards, demoController.requireDemoCreator, revokeShare);

router.get("/:id/share/listeners", ...ownerGuards, getListeners);
router.route("/:id/share/listeners/:userId")
    .all(...ownerGuards, validate(listenerParams, "Invalid listener ID"))
    .put(approveListener)
    .delete(removeListener);

export default router;
