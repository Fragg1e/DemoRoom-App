import mongoose from "mongoose";
import { DemoVersionModel } from "../models/demoVersionModel.js";

export async function ensureVersionIndex(): Promise<void> {
    const duplicates = await DemoVersionModel.aggregate([
        { $group: { _id: { demoId: "$demoId", versionNumber: "$versionNumber" }, count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
        { $limit: 10 }
    ]).allowDiskUse(true);

    if (duplicates.length) {
        console.error("Duplicate demo version numbers. Resolve these pairs before restarting:", duplicates);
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
    } catch (error) {
        await mongoose.disconnect();
        throw error;
    }

    console.log("Connected to MongoDB");
}
