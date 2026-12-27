import { Router } from "express";
import { z } from "zod";
import { AuthService } from "../services/auth.js";
import { exportAccount } from "../services/accountExport.js";
import { declinePendingSignup, verifyEmail } from "../services/emailVerification.js";
import { AuthController } from "../controllers/auth.js";
import { authenticateJWT } from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import { UnauthorizedError } from "../utils/apperrors.js";
import { UserModel, emailSchema, profileSchema, loginSchema, registrationSchema } from "../models/userModel.js";

import { normalizePhoto, photoUpload, protectIdentity, sendProfilePhoto } from "../services/profilePhoto.js";

const router = Router();
const authController = new AuthController();
const authService = new AuthService();
const emailCode = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

router.post("/register", validate(registrationSchema, "Invalid registration"), authController.register);

router.post("/login", validate(loginSchema, "Email and password are required"), authController.login);
router.route("/session").post(authController.refresh).delete(authController.logout);

router.post("/email-verification/resend", validate(loginSchema, "Email and password are required"), async (req, res) => {
    await authService.resendVerification(req.body.email, req.body.password);
    res.sendStatus(204);
});

router.post("/email-verification/confirm", validate(z.object({ body: z.strictObject({
    code: emailCode,
    password: z.string().min(1).max(256)
}) }), "Enter a valid verification link and password."), async (req, res) => {
    await verifyEmail(req.body.code, req.body.password);
    res.sendStatus(204);
});

router.post("/email-verification/decline", validate(z.object({ body: z.strictObject({ code: emailCode }) })),
    async (req, res) => {
        await declinePendingSignup(req.body.code);
        res.sendStatus(204);
    });

router.post("/recover", validate(z.object({ body: z.strictObject({
    email: emailSchema,
    code: z.string().trim().regex(/^[A-Za-z0-9_-]{43}$/),
    password: z.string().min(1).max(256)
}) }), "Enter an email, saved recovery code and new password."), async (req, res) => {
    await authService.recover(req.body.email, req.body.code, req.body.password);
    res.sendStatus(204);
});

router.get("/me", authenticateJWT, authController.me);

router.post("/me/password", authenticateJWT, validate(z.object({ body: z.strictObject({
    currentPassword: z.string().min(1).max(256), password: z.string().min(1).max(256)
}) })), async (req, res) => {
    await authService.changePassword(req.user!.sub, req.user!.sessionVersion!, req.body.currentPassword, req.body.password);
    res.sendStatus(204);
});

router.post("/me/recovery-code", authenticateJWT, validate(z.object({ body: z.strictObject({
    currentPassword: z.string().min(1).max(256)
}) })), async (req, res) => {
    res.json(await authService.issueRecoveryCode(req.user!.sub, req.user!.sessionVersion!, req.body.currentPassword));
});

router.delete("/me/sessions", authenticateJWT, async (req, res) => {
    await authService.endSessions(req.user!.sub, req.user!.sessionVersion!);
    res.sendStatus(204);
});

router.get("/me/export", authenticateJWT, async (req, res) => {
    const data = await exportAccount(req.user!.sub);
    res.attachment("demoroom-account.json").json(data);
});

router.route("/me/deletion-request").all(authenticateJWT)
    .get(async (req, res) => {
        res.json(await authService.deletionStatus(req.user!.sub, req.user!.sessionVersion!));
    })
    .post(validate(z.object({ body: z.strictObject({ currentPassword: z.string().min(1).max(256) }) })),
        async (req, res) => {
            res.json(await authService.requestDeletion(req.user!.sub, req.user!.sessionVersion!, req.body.currentPassword));
        })
    .delete(async (req, res) => {
        await authService.cancelDeletion(req.user!.sub, req.user!.sessionVersion!);
        res.sendStatus(204);
    });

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
