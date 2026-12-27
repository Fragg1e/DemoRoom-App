import { reactionSchema } from "../models/reactionModel.js";
import { validate } from "../middleware/validate.middleware.js";
import { createCommentSchema, editCommentSchema, commentReactionSchema } from "../models/commentModel.js";
import { Router } from "express";
import { authenticateJWT } from "../middleware/auth.middleware.js";
import { listenOnly, listReceivedShares, sharedAuthor, sharedReaction, sharedComments, sharedCommentOperation, sharedReactors, getShared, getSharedAudio, requestAccess } from "../controllers/shared.js";

const router = Router();
router.use((_req, res, next) => {
    res.set({ "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" });
    next();
});
router.get("/listen/:token", listenOnly);
router.get("/listen/:token/audio/:versionNumber", listenOnly);
router.use(authenticateJWT);

router.get("/", listReceivedShares);
router.get("/:token", getShared);
router.route("/:token/reaction")
    .get(sharedReaction)
    .put(validate(reactionSchema), sharedReaction)
    .delete(sharedReaction);
router.get("/:token/audio/:versionNumber", getSharedAudio);
router.get("/:token/versions/:versionNumber/comments", sharedComments);
router.post("/:token/versions/:versionNumber/comments", validate(createCommentSchema), sharedCommentOperation("publish"));
router.get("/:token/versions/:versionNumber/comments/authors/:authorId", sharedAuthor(false));
router.get("/:token/versions/:versionNumber/comments/authors/:authorId/photo", sharedAuthor(true));
router.route("/:token/versions/:versionNumber/comments/:commentId")
    .patch(validate(editCommentSchema), sharedCommentOperation("edit"))
    .delete(sharedCommentOperation("remove"));
router.route("/:token/versions/:versionNumber/comments/:commentId/reactions")
    .get(sharedReactors)
    .put(validate(commentReactionSchema), sharedCommentOperation("addReaction"))
    .delete(validate(commentReactionSchema), sharedCommentOperation("removeReaction"));
router.post("/:token/request", requestAccess);
router.use((_req, res) => { res.sendStatus(404); });

export default router;
