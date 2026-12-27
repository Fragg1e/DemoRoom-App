import { model, Schema } from "mongoose";

const refreshSession = new Schema({
    digest: { type: String, required: true, unique: true },
    userId: { type: Schema.Types.ObjectId, required: true },
    sessionVersion: { type: Number, required: true },
    rememberMe: Boolean,
    expiresAt: { type: Date, required: true, expires: 0 },
});

export const RefreshSession = model("RefreshSession", refreshSession);
