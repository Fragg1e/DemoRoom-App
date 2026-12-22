import { Router } from "express";
import { AuthController } from "../controllers/auth.js";
import { authenticateJWT } from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import { UnauthorizedError } from "../utils/apperrors.js";
import { UserModel, profileSchema, loginSchema, registrationSchema } from "../models/userModel.js";

import { normalizePhoto, photoUpload, protectIdentity, sendProfilePhoto } from "../services/profilePhoto.js";

const router = Router();
const authController = new AuthController();

router.post("/register", validate(registrationSchema, "Invalid registration"), authController.register);

router.post("/login", validate(loginSchema, "Email and password are required"), authController.login);

router.get("/me", authenticateJWT, authController.me);

router.get("/profile", authenticateJWT, async (req, res) => {
    protectIdentity(res);
    const user = await UserModel.findById(req.user!.sub).select("bio instruments hasProfilePhoto").lean();
    if (!user) throw new UnauthorizedError("You are not logged in");
    res.json({ bio: user.bio ?? "", instruments: user.instruments ?? [], ...(user.hasProfilePhoto && { hasPhoto: true }) });
});

router.put("/profile", authenticateJWT, validate(profileSchema), async (req, res) => {
    const { bio, instruments } = req.body;
    const result = await UserModel.updateOne({ _id: req.user!.sub }, { $set: { bio, instruments } });
    if (!result.matchedCount) throw new UnauthorizedError("You are not logged in");
    res.json({ bio, instruments });
});

router.route("/profile/photo").all((_req, res, next) => {
    protectIdentity(res);
    next();
}, authenticateJWT)
    .get(async (req, res) => sendProfilePhoto(req.user!.sub, res))
    .put(photoUpload, async (req, res) => {
        const profilePhoto = await normalizePhoto(req.file?.buffer);
        const result = await UserModel.updateOne({ _id: req.user!.sub },
            { $set: { profilePhoto, hasProfilePhoto: true } });
        if (!result.matchedCount) throw new UnauthorizedError("You are not logged in");
        res.status(204).end();
    })
    .delete(async (req, res) => {
        const result = await UserModel.updateOne({ _id: req.user!.sub },
            { $unset: { profilePhoto: 1, hasProfilePhoto: 1 } });
        if (!result.matchedCount) throw new UnauthorizedError("You are not logged in");
        res.status(204).end();
    });

export default router;
