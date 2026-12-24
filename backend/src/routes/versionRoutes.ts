import { z } from "zod";
import { objectIdSchema } from "../validation/demoSchemas.js";
import { libraryAuthor, libraryComments, libraryReactors } from "../controllers/comment.js";
import { authenticateJWT } from "../middleware/auth.middleware.js";
import { versionParamsSchema } from "../models/demoVersionModel.js";
import { Router } from "express";
import { validate } from "../middleware/validate.middleware.js";
import { demoParamsSchema } from "../models/demoModel.js";
import { VersionController } from "../controllers/version.js";
import { audioUpload } from "../middleware/audioUpload.js";

const versionController = new VersionController();

const router = Router({ mergeParams: true });

// base route is "/api/demos/:id/versions"

router.get<{ id: string }>("/", authenticateJWT, validate(demoParamsSchema, "Invalid demo ID"), versionController.requireBandMember, versionController.getAllVersions);

router.post<{ id: string }>("/", authenticateJWT, validate(demoParamsSchema, "Invalid demo ID"), versionController.requireBandMember, audioUpload.single("audio"), versionController.createVersion);

router.post<{ id: string; versionId: string }>("/:versionId/restore", authenticateJWT, validate(demoParamsSchema),
    validate(versionParamsSchema.extend({ body: z.strictObject({ currentVersionId: objectIdSchema }) })),
    versionController.requireBandMember, versionController.restoreVersion);

router.get<{ id: string, versionId: string }>("/:versionId", authenticateJWT, validate(demoParamsSchema, "Invalid demo ID"), validate(versionParamsSchema, "Version number must be a positive integer"), versionController.requireBandMember, versionController.getVersionById);

router.get<{ id: string, versionId: string }>("/:versionId/audio", authenticateJWT, validate(demoParamsSchema, "Invalid demo ID"), validate(versionParamsSchema, "Version number must be a positive integer"), versionController.requireBandMember, versionController.getVersionAudio);

router.get<{ id: string, versionId: string }>("/:versionId/download", authenticateJWT, validate(demoParamsSchema, "Invalid demo ID"), validate(versionParamsSchema, "Version number must be a positive integer"), versionController.requireBandMember, versionController.downloadVersion);

router.get<{ id: string, versionId: string }>("/:versionId/listener-comments", authenticateJWT, validate(demoParamsSchema, "Invalid demo ID"), validate(versionParamsSchema, "Version number must be a positive integer"), versionController.requireBandMember, libraryComments("listeners"));

router.get("/:versionId/listener-comments/authors/:authorId", authenticateJWT, validate(demoParamsSchema), validate(versionParamsSchema), versionController.requireBandMember, libraryAuthor("listeners", false));
router.get("/:versionId/listener-comments/authors/:authorId/photo", authenticateJWT, validate(demoParamsSchema), validate(versionParamsSchema), versionController.requireBandMember, libraryAuthor("listeners", true));

router.get("/:versionId/listener-comments/:commentId/reactions", authenticateJWT, validate(demoParamsSchema), validate(versionParamsSchema), versionController.requireBandMember, libraryReactors("listeners"));

export default router;
