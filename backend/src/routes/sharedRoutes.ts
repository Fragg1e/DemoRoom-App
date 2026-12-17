import { Router } from "express";
import { authenticateJWT } from "../middleware/auth.middleware.js";
import { getShared, getSharedAudio, requestAccess } from "../controllers/shared.js";

const router = Router();
router.use((_req, res, next) => {
    res.set({ "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" });
    next();
}, authenticateJWT);

router.get("/:token", getShared);
router.get("/:token/audio/:versionNumber", getSharedAudio);
router.post("/:token/request", requestAccess);
router.use((_req, res) => { res.sendStatus(404); });

export default router;
