import { authenticateJWT } from "../middleware/auth.middleware.js";
import { Router } from "express";
import { versionParamsSchema } from "../models/demoVersionModel.js";
import { validate } from "../middleware/validate.middleware.js";
import { demoParamsSchema } from "../models/demoModel.js";
import { CommentController, libraryAuthor } from "../controllers/comment.js";
import { VersionController } from "../controllers/version.js";
import { createCommentSchema } from "../models/commentModel.js";

const commentController = new CommentController();
const { requireBandMember } = new VersionController();

const router = Router({ mergeParams: true });


// base route is  "/api/demos/:id/versions/:versionId/comments"

router.post("/", authenticateJWT, validate(demoParamsSchema), validate(versionParamsSchema), requireBandMember, validate(createCommentSchema, "Invalid Comment"), commentController.createComment); //creates a new comment for a specific version of a demo

router.get("/", authenticateJWT, validate(demoParamsSchema), validate(versionParamsSchema), requireBandMember, commentController.getCommentsByVersionId); //gets all comments for a specific version of a demo

router.get("/authors/:authorId", authenticateJWT, validate(demoParamsSchema), validate(versionParamsSchema), requireBandMember, libraryAuthor("band", false));
router.get("/authors/:authorId/photo", authenticateJWT, validate(demoParamsSchema), validate(versionParamsSchema), requireBandMember, libraryAuthor("band", true));

export default router;
