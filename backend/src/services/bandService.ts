import type { HydratedDocument } from "mongoose";
import { BandModel, type IBand } from "../models/bandModel.js";
import { NotFoundError } from "../utils/apperrors.js";


export class BandService {

    async getPersonalBand(ownerId: string) {
        const filter = { ownerId, personal: true };
        try {
            return await BandModel.findOneAndUpdate(
                filter,
                { $setOnInsert: { name: "My demos", memberIds: [ownerId] } },
                { upsert: true, returnDocument: "after" }
            );
        } catch (error) {
            // Another first request may have inserted the personal band concurrently.
            if (error instanceof Error && "code" in error && error.code === 11000) {
                const winner = await BandModel.findOne(filter);
                if (winner) return winner;
            }
            throw error;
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

