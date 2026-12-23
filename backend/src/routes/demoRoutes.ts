import { authenticateJWT } from "../middleware/auth.middleware.js";
import { Router } from "express";
import { audioUpload, limitConcurrentUploads } from "../middleware/audioUpload.js";
import { validate } from "../middleware/validate.middleware.js";
import { demoParamsSchema, updateDemoSchema, demoPatchSchema } from "../models/demoModel.js";
import { DemoController } from "../controllers/demo.js";
import { requireBandMember, requireUploadBand } from "../middleware/demoAccess.js";

const demoController = new DemoController();
const router = Router({ mergeParams: true });

// base route is "/api/demos"

router.get("/", authenticateJWT, demoController.getAllDemos);

router.post("/", authenticateJWT, requireUploadBand, limitConcurrentUploads, audioUpload.single("audio"), demoController.createDemo);

router.get<{id: string}>("/:id", authenticateJWT, validate(demoParamsSchema, "Invalid demo ID"), requireBandMember, demoController.getDemoById);

router.put<{id: string}>("/:id", authenticateJWT, validate(demoParamsSchema, "Invalid demo ID"), demoController.requireDemoCreator, requireBandMember, validate(updateDemoSchema, "Invalid demo details"), demoController.updateDemo);

router.patch<{id: string}>("/:id", authenticateJWT, validate(demoParamsSchema, "Invalid demo ID"), validate(demoPatchSchema, "Invalid demo changes") , demoController.requireDemoCreator, requireBandMember, demoController.patchDemo);

router.delete<{id: string}>("/:id", authenticateJWT, validate(demoParamsSchema, "Invalid demo ID"), demoController.requireDemoCreator, requireBandMember, demoController.deleteDemo);

export default router;
