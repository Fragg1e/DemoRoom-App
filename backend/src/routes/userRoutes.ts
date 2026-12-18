import { Router } from "express";
import { AuthController } from "../controllers/auth.js";
import { authenticateJWT } from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import { UnauthorizedError } from "../utils/apperrors.js";
import { UserModel, profileSchema, loginSchema, registrationSchema } from "../models/userModel.js";

const router = Router();
const authController = new AuthController();

router.post("/register", validate(registrationSchema, "Invalid registration"), authController.register);

router.post("/login", validate(loginSchema, "Email and password are required"), authController.login);

router.get("/me", authenticateJWT, authController.me);

router.get("/profile", authenticateJWT, async (req, res) => {
    const user = await UserModel.findById(req.user!.sub).select("bio instruments").lean();
    if (!user) throw new UnauthorizedError("You are not logged in");
    res.json({ bio: user.bio ?? "", instruments: user.instruments ?? [] });
});

router.put("/profile", authenticateJWT, validate(profileSchema), async (req, res) => {
    const { bio, instruments } = req.body;
    const result = await UserModel.updateOne({ _id: req.user!.sub }, { $set: { bio, instruments } });
    if (!result.matchedCount) throw new UnauthorizedError("You are not logged in");
    res.json({ bio, instruments });
});

export default router;
