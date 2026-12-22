import { authenticateJWT } from "../middleware/auth.middleware.js";
import { Router } from "express";
import { versionParamsSchema } from "../models/demoVersionModel.js";
import { validate } from "../middleware/validate.middleware.js";
import { demoParamsSchema } from "../models/demoModel.js";
import { libraryAuthor, libraryCommentOperation, libraryComments, libraryReactors } from "../controllers/comment.js";
import { VersionController } from "../controllers/version.js";
import { commentReactionSchema, createCommentSchema, editCommentSchema } from "../models/commentModel.js";

const { requireBandMember } = new VersionController();
const router = Router({ mergeParams: true });

router.use(authenticateJWT, validate(demoParamsSchema), validate(versionParamsSchema), requireBandMember);
router.route("/")
    .get(libraryComments("band"))
    .post(validate(createCommentSchema, "Invalid Comment"), libraryCommentOperation("publish"));
router.get("/authors/:authorId", libraryAuthor("band", false));
router.get("/authors/:authorId/photo", libraryAuthor("band", true));
router.route("/:commentId")
    .patch(validate(editCommentSchema), libraryCommentOperation("edit"))
    .delete(libraryCommentOperation("remove"));
router.route("/:commentId/reactions")
    .get(libraryReactors("band"))
    .put(validate(commentReactionSchema), libraryCommentOperation("addReaction"))
    .delete(validate(commentReactionSchema), libraryCommentOperation("removeReaction"));

export default router;
