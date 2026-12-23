export interface Band {
    _id: string;
    name: string;
    ownerId: string;
    personal?: boolean;
    memberIds: string[];
}
