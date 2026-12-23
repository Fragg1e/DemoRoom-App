import type { HydratedDocument } from "mongoose";
import { BandModel, type IBand } from "../models/bandModel.js";
import { NotFoundError } from "../utils/apperrors.js";


export class BandService {

    async getPersonalWorkspace(userId: string) {
        const owner = { ownerId: userId, personal: true };
        try {
            return await BandModel.findOneAndUpdate(owner, {
                $setOnInsert: { name: "Personal workspace", memberIds: [userId] }
            }, { upsert: true, returnDocument: "after" });
        } catch (error) {
            if ((error as { code?: number }).code !== 11000) throw error;
            return await BandModel.findOne(owner).orFail();
        }
    }

    //creates a new band with the given name and owner ID
    async createBand(bandData: IBand): Promise<HydratedDocument<IBand>> {
        const band = new BandModel(bandData);
        return await band.save();
        
    }

    //gets a specific band by its ID
    async getBandById(id: string): Promise<HydratedDocument<IBand>> {
        const band = await this.findBandById(id);
        if (!band) {
            throw new NotFoundError("Band not found");
        }
        return band;
    }

    async findBandById(id: string) {
        return await BandModel.findById(id);
    }

    //gets all bands that a specific user is a member of
    async getBandsByUserId(userId: string) {
        return await BandModel.find({
            memberIds: userId
        });
    }
}

