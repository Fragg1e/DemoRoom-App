import { authenticateJWT } from "../middleware/auth.middleware.js";
import { Router } from "express";
import { audioUpload } from "../middleware/audioUpload.js";
import { validate } from "../middleware/validate.middleware.js";
import { demoParamsSchema, updateDemoSchema, demoPatchSchema } from "../models/demoModel.js";
import { DemoController } from "../controllers/demo.js";
import { VersionController } from "../controllers/version.js";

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

export default router;
