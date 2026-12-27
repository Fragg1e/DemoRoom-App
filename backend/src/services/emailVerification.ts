import { createHash, randomBytes } from "node:crypto";
import { UserModel } from "../models/userModel.js";
import { ConflictError, ServiceBusyError, ValidationError } from "../utils/apperrors.js";
import { sendVerificationEmail } from "./accountMail.js";
import { PasswordService } from "./passwordService.js";

const passwordService = new PasswordService();
const minute = 60_000;
const hash = (code: string) => createHash("sha256").update(code).digest("hex");

function unverified(now: Date) {
    return {
        emailVerifiedAt: { $exists: false },
        suspendedAt: { $exists: false },
        $or: [{ pendingRegistrationExpiresAt: { $exists: false } }, { pendingRegistrationExpiresAt: { $gt: now } }]
    };
}

export async function issueVerification(id: string, passwordHash?: string) {
    const now = new Date();
    const code = randomBytes(32).toString("base64url");
    const verificationCodeHash = hash(code);
    const previous = await UserModel.findOneAndUpdate({
        ...unverified(now), _id: id, ...(passwordHash && { passwordHash }),
        $and: [{ $or: [
            { verificationSentAt: { $exists: false } }, { verificationSentAt: { $lte: new Date(+now - 2 * minute) } }
        ] }]
    }, { $set: { verificationCodeHash, verificationExpiresAt: new Date(+now + 60 * minute), verificationSentAt: now } },
    { returnDocument: "before" }).select("email +verificationCodeHash +verificationExpiresAt +verificationSentAt").lean();
    if (!previous) throw new ConflictError("Wait two minutes before requesting another verification email, then try again.");

    try {
        await sendVerificationEmail(previous.email, code);
    } catch (error) {
        await UserModel.updateOne({ _id: id, verificationCodeHash }, previous.verificationCodeHash
            ? { $set: {
                verificationCodeHash: previous.verificationCodeHash,
                verificationExpiresAt: previous.verificationExpiresAt,
                verificationSentAt: previous.verificationSentAt
            } }
            : { $unset: { verificationCodeHash: 1, verificationExpiresAt: 1, verificationSentAt: 1 } });
        if (error instanceof ServiceBusyError) throw error;
        throw new ServiceBusyError("Account email is temporarily unavailable.");
    }
}

export async function verifyEmail(code: string, password: string) {
    const now = new Date();
    const filter = {
        ...unverified(now), verificationCodeHash: hash(code), verificationExpiresAt: { $gt: now }
    };
    const invalid = () => new ValidationError("This verification link or password is invalid. You can request a new email from the log-in page.", []);
    const user = await UserModel.findOne(filter).select("_id +passwordHash").lean();
    if (!user || !await passwordService.verifyPassword(user.passwordHash, password)) throw invalid();
    const verifiedAt = new Date();
    const result = await UserModel.updateOne({
        ...filter, ...unverified(verifiedAt), _id: user._id, passwordHash: user.passwordHash,
        verificationExpiresAt: { $gt: verifiedAt }
    }, {
        $set: { emailVerifiedAt: verifiedAt },
        $inc: { sessionVersion: 1 },
        $unset: { verificationCodeHash: 1, verificationExpiresAt: 1, verificationSentAt: 1, pendingRegistrationExpiresAt: 1 }
    });
    if (!result.matchedCount) throw invalid();
}

export async function declinePendingSignup(code: string) {
    const now = new Date();
    const result = await UserModel.deleteOne({
        emailVerifiedAt: { $exists: false },
        pendingRegistrationExpiresAt: { $gt: now },
        suspendedAt: { $exists: false },
        verificationCodeHash: hash(code),
        verificationExpiresAt: { $gt: now }
    });
    if (!result.deletedCount) throw new ValidationError("This link does not match an active pending signup.", []);
}
