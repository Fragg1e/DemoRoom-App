import { authenticateJWT } from "../middleware/auth.middleware.js";
import { versionParamsSchema } from "../models/demoVersionModel.js";
import { Router } from "express";
import { validate } from "../middleware/validate.middleware.js";
import { demoParamsSchema } from "../models/demoModel.js";
import { VersionController } from "../controllers/version.js";
import { audioUpload, limitConcurrentUploads } from "../middleware/audioUpload.js";
import { requireBandMember } from "../middleware/demoAccess.js";

const versionController = new VersionController();

const router = Router({ mergeParams: true });

// base route is "/api/versions"

router.use(authenticateJWT, validate(demoParamsSchema, "Invalid demo ID"), requireBandMember);

router.get<{ id: string }>("/", versionController.getAllVersions);

router.post<{ id: string }>("/", limitConcurrentUploads, audioUpload.single("audio"), versionController.createVersion);

router.get<{ id: string, versionId: string }>("/:versionId", validate(versionParamsSchema, "Version number must be a positive integer"), versionController.getVersionById);

router.get<{ id: string, versionId: string }>("/:versionId/audio", validate(versionParamsSchema, "Version number must be a positive integer"), versionController.getVersionAudio);

export default router;
