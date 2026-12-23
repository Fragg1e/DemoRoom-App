import { BandModel } from "../models/bandModel.js";
import mongoose from "mongoose";
import { DemoVersionModel } from "../models/demoVersionModel.js";

interface DuplicateVersion {
    _id: { demoId: mongoose.Types.ObjectId; versionNumber: number };
    count: number;
}

export async function ensureVersionIndex(): Promise<void> {
    const duplicates = DemoVersionModel.aggregate<DuplicateVersion>([
        { $group: { _id: { demoId: "$demoId", versionNumber: "$versionNumber" }, count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } }
    ]).allowDiskUse(true).cursor({ batchSize: 100 });

    let foundDuplicates = false;
    for await (const { _id, count } of duplicates) {
        foundDuplicates = true;
        console.error("Duplicate demo version number", { ..._id, count });
    }

    if (foundDuplicates) {
        throw new Error("Cannot install the unique demo version index");
    }

    await DemoVersionModel.createIndexes();
}

export async function connectDatabase(): Promise<void> {
    const uri = process.env.MONGODB_URI;
    if (!uri) throw new Error("MONGODB_URI is missing");

    await mongoose.connect(uri);

    try {
        const topology = await mongoose.connection.db!.admin().command({ hello: 1 });
        if (!topology.setName && topology.msg !== "isdbgrid") {
            console.error("Demo version publication requires a MongoDB replica set or sharded cluster");
            throw new Error("MongoDB transactions are unavailable");
        }
        await ensureVersionIndex();
        await BandModel.init();
    } catch (error) {
        await mongoose.disconnect();
        throw error;
    }

    console.log("Connected to MongoDB");
}
