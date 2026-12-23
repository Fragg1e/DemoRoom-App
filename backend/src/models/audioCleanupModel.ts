import { model, Schema } from "mongoose";

export const AudioCleanupModel = model("AudioCleanup", new Schema({
    path: { type: String, required: true },
    availableAt: { type: Date, default: Date.now, index: true },
    staged: Boolean,
    claimed: Boolean
}));
