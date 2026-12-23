import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { AuthController } from "../controllers/auth.js";
import { authenticateJWT } from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import { loginSchema, registrationSchema } from "../models/userModel.js";

const router = Router();
const authController = new AuthController();
const accountLimit = rateLimit({
    windowMs: 15 * 60_000,
    limit: 20,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { message: "Too many account requests. Try again later." }
});

router.post("/register", accountLimit, validate(registrationSchema, "Invalid registration"), authController.register);

router.post("/login", accountLimit, validate(loginSchema, "Email and password are required"), authController.login);

router.get("/session", authController.session);
router.post("/logout", authController.logout);

router.get("/me", authenticateJWT, authController.me);

export default router;
