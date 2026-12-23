import mongoose from "mongoose";
import { createHash, randomBytes } from "node:crypto";
import { BandModel, type Membership } from "../models/bandModel.js";
import { UserModel } from "../models/userModel.js";
import { ConflictError, NotFoundError } from "../utils/apperrors.js";

const named = { personal: { $ne: true } };
const owned = (_id: string, ownerId: string) => ({ ...named, _id, ownerId, memberIds: ownerId });
const invited = (invitationIds: string) => ({
    ...named, invitationIds, memberIds: { $ne: invitationIds }, ownerId: { $ne: invitationIds }
});

function requireMatch(result: { matchedCount: number }) {
    if (!result.matchedCount) throw new NotFoundError("Band or invitation unavailable");
}

// Changing the band document makes a stale transactional membership check conflict with removal.
export async function lockBandMembership(bandId: string | mongoose.Types.ObjectId, memberId: string,
    session: mongoose.ClientSession) {
    const membership = await BandModel.updateOne(
        { _id: bandId, memberIds: memberId },
        { $inc: { __v: 1 } },
        { session, timestamps: false }
    );
    return membership.matchedCount > 0;
}

export async function favourite(userId: string) {
    const user = await UserModel.findById(userId).select("favouriteBandId");
    if (!user) throw new NotFoundError("Account unavailable");
    const id = user.favouriteBandId;
    if (id && !await BandModel.exists({ ...named, _id: id, memberIds: userId })) {
        await UserModel.updateOne({ _id: userId, favouriteBandId: id }, { favouriteBandId: null });
        return { favouriteBandId: null };
    }
    return { favouriteBandId: id ?? null };
}

export async function setFavourite(userId: string, favouriteBandId: string | null) {
    return mongoose.connection.transaction(async session => {
        if (favouriteBandId && !await BandModel.exists({
            ...named, _id: favouriteBandId, memberIds: userId
        }).session(session)) throw new NotFoundError("Band unavailable");
        const user = await UserModel.findByIdAndUpdate(userId, { favouriteBandId },
            { session, returnDocument: "after" }).select("favouriteBandId");
        if (!user) throw new NotFoundError("Account unavailable");
        return { favouriteBandId: user.favouriteBandId };
    });
}

export async function rename(id: string, ownerId: string, name: string) {
    const band = await BandModel.findOneAndUpdate(owned(id, ownerId), { $set: { name } },
        { returnDocument: "after" });
    if (!band) throw new NotFoundError("Band unavailable");
    return band;
}

export function invitations(userId: string) {
    return BandModel.find(invited(userId)).select("_id name").lean();
}

export async function roster(id: string, viewer: string) {
    const band = await BandModel.findOne({ ...named, _id: id, memberIds: viewer }).select("+invitationIds +lineup");
    if (!band) throw new NotFoundError("Band unavailable");
    const accounts = (ids: mongoose.Types.ObjectId[]) =>
        UserModel.find({ _id: { $in: ids } }).select("_id username").lean();
    const mine = band.lineup?.get(viewer);
    const members = (await accounts(band.memberIds)).map(account => ({
        ...account, instruments: band.lineup?.get(String(account._id))?.instruments ?? []
    }));
    return {
        name: band.name, ownerId: band.ownerId, members,
        mine: { instruments: mine?.instruments ?? [], shareProfile: !!mine?.shareProfile,
            shareMembership: !!mine?.shareMembership },
        ...(band.ownerId.equals(viewer) && { invitations: await accounts(band.invitationIds ?? []) })
    };
}

export async function editMembership(id: string, viewer: string, membership: Membership) {
    requireMatch(await BandModel.updateOne({ ...named, _id: id, memberIds: viewer },
        { $set: { [`lineup.${viewer}`]: membership } }));
}

export async function musician(id: string, viewer: string, target: string) {
    const visible = await BandModel.find({ ...named, memberIds: target,
        $or: [{ memberIds: viewer }, { [`lineup.${target}.shareMembership`]: true }]
    }).select("name memberIds lineup");
    const current = visible.find(b => b._id.equals(id) && b.memberIds.some(m => m.equals(viewer)));
    if (!current) throw new NotFoundError("Musician unavailable");
    const shared = current.lineup?.get(target)?.shareProfile;
    const user = await UserModel.findById(target).select(shared ? "username bio instruments" : "username");
    if (!user) throw new NotFoundError("Musician unavailable");
    return {
        _id: user._id, username: user.username,
        ...(shared && { bio: user.bio ?? "", instruments: user.instruments ?? [] }),
        bands: [current, ...visible.filter(b => b !== current)].map(b => ({
            _id: b._id, name: b.name, instruments: b.lineup?.get(target)?.instruments ?? []
        }))
    };
}

export async function invite(id: string, ownerId: string, accountId: string) {
    const filter = owned(id, ownerId);
    if (!await BandModel.exists(filter)) throw new NotFoundError("Band unavailable");
    if (!await UserModel.exists({ _id: accountId })) throw new NotFoundError("Account unavailable");
    const result = await BandModel.updateOne({
        ...filter, memberIds: { $eq: ownerId, $ne: accountId }, invitationIds: { $ne: accountId }
    }, { $addToSet: { invitationIds: accountId } });
    if (!result.matchedCount) throw new ConflictError("Already a member or invited");
}

const inviteDigest = (token: string) => createHash("sha256").update(token).digest("hex");

export async function createInviteLink(id: string, ownerId: string) {
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    requireMatch(await BandModel.updateOne(owned(id, ownerId),
        { $set: { inviteLink: { digest: inviteDigest(token), expiresAt } } }));
    return { path: "/join/" + token, expiresAt };
}

export async function revokeInviteLink(id: string, ownerId: string) {
    requireMatch(await BandModel.updateOne(owned(id, ownerId), { $unset: { inviteLink: 1 } }));
}

const joinable = (token: string, viewer: string) => ({
    ...named, "inviteLink.digest": inviteDigest(token), "inviteLink.expiresAt": { $gt: new Date() },
    memberIds: { $ne: viewer }
});

export async function previewInviteLink(token: string, viewer: string) {
    const band = await BandModel.findOne(joinable(token, viewer)).select("name -_id").lean();
    if (!band) throw new NotFoundError("Invitation link unavailable");
    return band;
}

export async function redeemInviteLink(token: string, viewer: string, instruments: string[]) {
    const band = await BandModel.findOneAndUpdate(joinable(token, viewer), {
        $addToSet: { memberIds: viewer },
        $pull: { invitationIds: viewer },
        $set: { [`lineup.${viewer}`]: { instruments } },
        $unset: { inviteLink: 1 }
    }).select("_id");
    if (!band) throw new NotFoundError("Invitation link unavailable");
    return { bandId: band.id as string };
}

export async function cancel(id: string, ownerId: string, accountId: string) {
    requireMatch(await BandModel.updateOne(
        { ...owned(id, ownerId), invitationIds: accountId },
        { $pull: { invitationIds: accountId } }
    ));
}

export async function respond(id: string, userId: string, instruments?: string[]) {
    requireMatch(await BandModel.updateOne({ ...invited(userId), _id: id }, {
        $pull: { invitationIds: userId },
        ...(instruments && { $set: { [`lineup.${userId}`]: { instruments } }, $addToSet: { memberIds: userId } })
    }));
}

export async function remove(id: string, actor: string, target?: string) {
    const accountId = target ?? actor;
    await mongoose.connection.transaction(async session => {
        requireMatch(await BandModel.updateOne({
            ...named, _id: id,
            ownerId: target ? { $eq: actor, $ne: accountId } : { $ne: actor },
            memberIds: { $all: [actor, accountId] }
        }, { $pull: { memberIds: accountId }, $unset: { [`lineup.${accountId}`]: 1 } }, { session }));
        // Serialize with concurrent favourite changes even when this band was not yet selected.
        await UserModel.updateOne({ _id: accountId }, { $inc: { __v: 1 } }, { session });
        await UserModel.updateOne({ _id: accountId, favouriteBandId: id }, { favouriteBandId: null }, { session });
    });
}
