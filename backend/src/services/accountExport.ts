import { UserModel } from "../models/userModel.js";
import { BandModel } from "../models/bandModel.js";
import { CommentModel } from "../models/commentModel.js";
import { DemoModel } from "../models/demoModel.js";
import { ReactionModel } from "../models/reactionModel.js";
import { Release } from "../models/release.js";
import { UnauthorizedError, ValidationError } from "../utils/apperrors.js";

const limit = 1000;

export async function exportAccount(userId: string) {
    const account = await UserModel.findById(userId)
        .select("username email bio instruments favouriteBandId createdAt updatedAt").lean();
    if (!account) throw new UnauthorizedError("Account unavailable");

    // Allowlist each export field. Avoid profile binaries, tokens, private notes and other authors' content.
    const [bands, comments, reactions, demos, releases] = await Promise.all([
        BandModel.find({ memberIds: userId }).select("name personal ownerId +lineup").limit(limit + 1),
        CommentModel.find({ userId, deletedAt: { $exists: false } })
            .select("audience versionId text atSeconds createdAt editedAt").limit(limit + 1).lean(),
        ReactionModel.find({ userId }).select("demoId kind").limit(limit + 1).lean(),
        DemoModel.find({ userId }).select("title bandId createdAt updatedAt").limit(limit + 1).lean(),
        Release.find({ creatorId: userId }).select("title bandId type artist releaseDate createdAt updatedAt").limit(limit + 1).lean()
    ]);
    if ([bands, comments, reactions, demos, releases].some(records => records.length > limit)) {
        throw new ValidationError("This export is too large. Contact your DemoRoom operator for assistance.", []);
    }

    return {
        account, demos, releases, comments, reactions,
        bands: bands.map(band => ({
            id: band.id,
            name: band.name,
            personal: band.personal,
            owner: band.ownerId.equals(userId),
            membership: band.lineup?.get(userId)
        }))
    };
}
