import mongoose from "mongoose";

export async function connectDatabase(): Promise<void> {
    
    //gets my mongodb connection string from the .env
    const uri = process.env.MONGODB_URI; 

    console.log("MongoDB URI loaded:", Boolean(uri));

    if (!uri) {
        throw new Error("MONGODB_URI is missing");
    }

    await mongoose.connect(uri); //connects to it 
    try {
        const topology = await mongoose.connection.db!.admin().command({ hello: 1 });
        if (!topology.setName && topology.msg !== "isdbgrid") {
            throw new Error("DemoRoom requires a MongoDB replica set or sharded cluster for recording transactions");
        }
    } catch (error) {
        await mongoose.disconnect();
        throw error;
    }

    console.log("Connected to MongoDB");
}
