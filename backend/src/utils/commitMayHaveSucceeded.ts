import { mongo } from "mongoose";

export function commitMayHaveSucceeded(error: unknown): boolean {
    return error instanceof mongo.MongoError && error.hasErrorLabel("UnknownTransactionCommitResult");
}
