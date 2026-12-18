import mongoose from "mongoose";
import { BandModel } from "../models/bandModel.js";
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

export async function roster(id: string, ownerId: string) {
    const band = await BandModel.findOne(owned(id, ownerId)).select("+invitationIds");
    if (!band) throw new NotFoundError("Band unavailable");
    const accounts = (ids: mongoose.Types.ObjectId[]) =>
        UserModel.find({ _id: { $in: ids } }).select("_id username").lean();
    return { members: await accounts(band.memberIds), invitations: await accounts(band.invitationIds ?? []) };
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

export async function cancel(id: string, ownerId: string, accountId: string) {
    requireMatch(await BandModel.updateOne(
        { ...owned(id, ownerId), invitationIds: accountId },
        { $pull: { invitationIds: accountId } }
    ));
}

export async function respond(id: string, userId: string, accept: boolean) {
    requireMatch(await BandModel.updateOne({ ...invited(userId), _id: id }, {
        $pull: { invitationIds: userId },
        ...(accept && { $addToSet: { memberIds: userId } })
    }));
}

export async function remove(id: string, actor: string, target?: string) {
    const accountId = target ?? actor;
    await mongoose.connection.transaction(async session => {
        requireMatch(await BandModel.updateOne({
            ...named, _id: id,
            ownerId: target ? { $eq: actor, $ne: accountId } : { $ne: actor },
            memberIds: { $all: [actor, accountId] }
        }, { $pull: { memberIds: accountId } }, { session }));
        // Serialize with concurrent favourite changes even when this band was not yet selected.
        await UserModel.updateOne({ _id: accountId }, { $inc: { __v: 1 } }, { session });
        await UserModel.updateOne({ _id: accountId, favouriteBandId: id }, { favouriteBandId: null }, { session });
    });
}
