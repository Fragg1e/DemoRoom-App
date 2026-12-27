import jwt from "jsonwebtoken";
import { createHash, randomBytes } from "node:crypto";
import { env } from "../config/env.js";
import { objectIdSchema } from "../validation/demoSchemas.js";
import { ConflictError, EmailVerificationRequiredError, ServiceBusyError, UnauthorizedError, ValidationError } from "../utils/apperrors.js";
import { PasswordService } from "./passwordService.js";
import { UserService } from "./userService.js";
import { registrationSchema, UserModel } from "../models/userModel.js";
import { RefreshSession } from "../models/refreshSession.js";
import { issueVerification } from "./emailVerification.js";
import { sendPasswordRecoveryNotice } from "./accountMail.js";

const userService = new UserService();
const passwordService = new PasswordService();
const day = 86_400_000;

export interface TokenPayload {
    sub: string;
    email?: string;
    sessionVersion?: number;
    browserSessionId?: string;
}

function sessionFilter(sub: string, version: number) {
    return {
        _id: sub,
        suspendedAt: { $exists: false },
        pendingRegistrationExpiresAt: { $exists: false },
        ...(env.emailVerificationRequired && { emailVerifiedAt: { $type: "date" as const } }),
        ...(version === 0 ? { $or: [{ sessionVersion: 0 }, { sessionVersion: { $exists: false } }] }
            : { sessionVersion: version })
    };
}

const recoveryDigest = (code: string) => createHash("sha256").update(code).digest("hex");

function requireStrongPassword(user: { email: string; username: string }, password: string) {
    const result = registrationSchema.safeParse({ body: { username: user.username, email: user.email, password } });
    if (!result.success) throw new ValidationError("Choose a stronger password.", result.error.issues);
}

async function confirmPassword(sub: string, version: number, currentPassword: string) {
    const user = await UserModel.findOne(sessionFilter(sub, version))
        .select("email username +passwordHash +recoveryCodeHash");
    if (!user || !await passwordService.verifyPassword(user.passwordHash, currentPassword)) {
        throw new ValidationError("The current password is incorrect.", []);
    }
    return user;
}

export class AuthService {
    async register(username: string, email: string, password: string) {
        if (await userService.getUserByEmail(email)) {
            if (env.emailVerificationRequired) return { verificationRequired: true as const };
            throw new ConflictError("Email is already registered");
        }

        if (!env.emailVerificationRequired) return userService.createUser(username, email, password);
        let id: string;
        try {
            ({ id } = await userService.createUser(username, email, password, new Date(Date.now() + 2 * 86_400_000)));
        } catch (error) {
            if ((error as { code?: number } | null)?.code !== 11000) throw error;
            return { verificationRequired: true as const };
        }
        try {
            await issueVerification(id);
        } catch (error) {
            // Keep a pending registration retryable if delivery fails.
            if (!(error instanceof ServiceBusyError)) throw error;
        }
        return { verificationRequired: true as const };
    }

    async login(email: string, password: string) {
        const user = await userService.getUserForLogin(email);

        if (!user || !(await passwordService.verifyPassword(user.passwordHash, password))) {
            throw new UnauthorizedError("Invalid email or password");
        }
        if (user.pendingRegistrationExpiresAt || (env.emailVerificationRequired && !user.emailVerifiedAt)) {
            throw new EmailVerificationRequiredError();
        }

        const id = user._id.toString();
        return {
            token: this.createToken({ sub: id, sessionVersion: user.sessionVersion ?? 0 }),
            user: { id, username: user.username, email: user.email }
        };
    }

    async resendVerification(email: string, password: string) {
        if (!env.mail) throw new ServiceBusyError("Account email is temporarily unavailable.");
        const user = await userService.getUserForLogin(email);
        if (!user || !await passwordService.verifyPassword(user.passwordHash, password)) {
            throw new UnauthorizedError("Invalid email or password");
        }
        if (!user.emailVerifiedAt) await issueVerification(user.id, user.passwordHash);
    }

    async startBrowserSession(accessToken: string, rememberMe: boolean, previous?: string) {
        const { sub, sessionVersion } = this.verifyToken(accessToken);
        const refreshToken = randomBytes(32).toString("base64url");
        const expiresAt = new Date(Date.now() + (rememberMe ? 30 * day : day));
        const session = await RefreshSession.create({
            digest: recoveryDigest(refreshToken), userId: sub, sessionVersion: sessionVersion!, rememberMe, expiresAt,
        });
        if (previous) await this.endBrowserSession(previous);
        return { refreshToken, cookieExpires: rememberMe ? expiresAt : undefined, token: this.createToken({
            sub, sessionVersion: session.sessionVersion, browserSessionId: session.id,
        }) };
    }

    async refreshBrowserSession(previous: string) {
        const invalid = () => new UnauthorizedError("This session has ended. Log in again.");
        const filter = { digest: recoveryDigest(previous), expiresAt: { $gt: new Date() } };
        const session = await RefreshSession.findOne(filter);
        if (!session) throw invalid();
        const id = session.userId.toString();
        const user = await UserModel.findOne(sessionFilter(id, session.sessionVersion)).select("username email");
        if (!user) throw invalid();
        const refreshToken = randomBytes(32).toString("base64url");
        const rotated = await RefreshSession.updateOne({ ...filter, _id: session._id }, {
            $set: { digest: recoveryDigest(refreshToken) },
        });
        if (!rotated.matchedCount) throw invalid();
        // Sessions created before the checkbox already had persistent cookies.
        return { refreshToken, cookieExpires: session.rememberMe === false ? undefined : session.expiresAt,
            token: this.createToken({ sub: id, sessionVersion: session.sessionVersion, browserSessionId: session.id }),
            user: { id, username: user.username, email: user.email } };
    }

    async endBrowserSession(refreshToken: string) {
        await RefreshSession.deleteOne({ digest: recoveryDigest(refreshToken) });
    }

    async revokeBrowserSession(accessToken: string) {
        let payload: TokenPayload;
        try {
            // An expired access token can only revoke the browser session it was issued for.
            payload = this.verifyToken(accessToken, { ignoreExpiration: true });
        } catch {
            throw new UnauthorizedError("A browser session is required.");
        }
        const { sub, browserSessionId, sessionVersion } = payload;
        if (!browserSessionId || sessionVersion === undefined) {
            throw new UnauthorizedError("A browser session is required.");
        }
        await RefreshSession.deleteOne({ _id: browserSessionId, userId: sub, sessionVersion });
    }

    async getCurrentUser(id: string) {
        const user = await userService.getUserById(id);

        if (!user) {
            throw new UnauthorizedError("You are not logged in");
        }

        return { id: user._id.toString(), username: user.username, email: user.email };
    }

    createToken(payload: TokenPayload): string {
        const { sub, sessionVersion = 0, browserSessionId } = payload;
        return jwt.sign({ sub, sessionVersion, ...(browserSessionId && { browserSessionId }) }, env.jwtSecret, {
            algorithm: "HS256",
            expiresIn: env.jwtExpiresIn as NonNullable<jwt.SignOptions["expiresIn"]>
        });
    }

    verifyToken(token: string, { ignoreExpiration = false } = {}): TokenPayload {
        const payload = jwt.verify(token, env.jwtSecret, {
            algorithms: ["HS256"], ignoreExpiration
        });

        if (
            typeof payload === "string" ||
            typeof payload.sub !== "string" ||
            typeof payload.sessionVersion !== "number" ||
            !Number.isSafeInteger(payload.sessionVersion) || payload.sessionVersion < 0 ||
            typeof payload.exp !== "number" ||
            !objectIdSchema.safeParse(payload.sub).success ||
            (payload.browserSessionId !== undefined && !objectIdSchema.safeParse(payload.browserSessionId).success)
        ) {
            throw new Error("Invalid token payload");
        }

        return { sub: payload.sub, sessionVersion: payload.sessionVersion,
            ...(payload.browserSessionId && { browserSessionId: payload.browserSessionId }) };
    }

    async requireSession(sub: string, version: number, browserSessionId?: string) {
        const [user, browser] = await Promise.all([
            UserModel.exists(sessionFilter(sub, version)),
            browserSessionId ? RefreshSession.exists({ _id: browserSessionId, userId: sub,
                sessionVersion: version, expiresAt: { $gt: new Date() } }) : true,
        ]);
        if (!user || !browser) {
            throw new UnauthorizedError("This session has ended. Log in again.");
        }
    }

    async endSessions(sub: string, version: number) {
        const update = await UserModel.updateOne(sessionFilter(sub, version), { $inc: { sessionVersion: 1 } });
        if (!update.matchedCount) throw new UnauthorizedError("This session has ended. Log in again.");
    }

    async changePassword(sub: string, version: number, currentPassword: string, password: string) {
        const filter = sessionFilter(sub, version);
        const user = await confirmPassword(sub, version, currentPassword);
        if (password === currentPassword) throw new ValidationError("Choose a different password.", []);
        requireStrongPassword(user, password);
        const passwordHash = await passwordService.hashPassword(password);
        const update = await UserModel.updateOne({ ...filter, passwordHash: user.passwordHash }, {
            $set: { passwordHash }, $inc: { sessionVersion: 1 }, $unset: { recoveryCodeHash: 1 }
        });
        if (!update.matchedCount) throw new ConflictError("Account credentials changed. Log in and try again.");
    }

    async issueRecoveryCode(sub: string, version: number, currentPassword: string) {
        const filter = sessionFilter(sub, version);
        const user = await confirmPassword(sub, version, currentPassword);
        const code = randomBytes(32).toString("base64url");
        const update = await UserModel.updateOne({ ...filter, passwordHash: user.passwordHash,
            recoveryCodeHash: user.recoveryCodeHash ?? { $exists: false } }, {
            $set: { recoveryCodeHash: recoveryDigest(code) }
        });
        if (!update.matchedCount) throw new ConflictError("Account credentials changed. Log in and try again.");
        return { code };
    }

    async recover(email: string, code: string, password: string) {
        const filter = { email, recoveryCodeHash: recoveryDigest(code), suspendedAt: { $exists: false } };
        const user = await UserModel.findOne(filter).select("email username +emailVerifiedAt");
        const invalid = () => new ValidationError("The email or saved recovery code is invalid.", []);
        if (!user) throw invalid();
        requireStrongPassword(user, password);
        const passwordHash = await passwordService.hashPassword(password);
        const update = await UserModel.updateOne({ ...filter, _id: user._id }, {
            $set: { passwordHash }, $inc: { sessionVersion: 1 }, $unset: { recoveryCodeHash: 1 }
        });
        if (!update.matchedCount) throw invalid();
        if (user.emailVerifiedAt) await sendPasswordRecoveryNotice(user.email);
    }

    async deletionStatus(sub: string, version: number) {
        const user = await UserModel.findOne(sessionFilter(sub, version)).select("_id +deletionRequestedAt").lean();
        if (!user) throw new UnauthorizedError("This session has ended. Log in again.");
        return { requestedAt: user.deletionRequestedAt ?? null };
    }

    async requestDeletion(sub: string, version: number, currentPassword: string) {
        const user = await confirmPassword(sub, version, currentPassword);
        const filter = sessionFilter(sub, version);
        const requestedAt = new Date();
        const update = await UserModel.updateOne({
            ...filter, passwordHash: user.passwordHash, deletionRequestedAt: { $exists: false }
        }, { $set: { deletionRequestedAt: requestedAt } });
        return update.matchedCount ? { requestedAt } : this.deletionStatus(sub, version);
    }

    async cancelDeletion(sub: string, version: number) {
        const update = await UserModel.updateOne(sessionFilter(sub, version), { $unset: { deletionRequestedAt: 1 } });
        if (!update.matchedCount) throw new UnauthorizedError("This session has ended. Log in again.");
    }
}
