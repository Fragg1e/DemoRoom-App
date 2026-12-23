import { authenticateJWT } from "../middleware/auth.middleware.js";
import { Router } from "express";
import { versionParamsSchema } from "../models/demoVersionModel.js";
import { validate } from "../middleware/validate.middleware.js";
import { demoParamsSchema } from "../models/demoModel.js";
import { CommentController } from "../controllers/comment.js";
import { createCommentSchema } from "../models/commentModel.js";
import { requireBandMember } from "../middleware/demoAccess.js";

const commentController = new CommentController();

const router = Router({ mergeParams: true });


// base route is  "/api/demos/:id/versions/:versionId/comments"

router.use(authenticateJWT, validate(demoParamsSchema), validate(versionParamsSchema), requireBandMember);

router.post("/", validate(createCommentSchema, "Invalid Comment"), commentController.createComment);

router.get("/", commentController.getCommentsByVersionId);

export default router;
