export interface Band {
    _id: string;
    personal?: boolean;
    name: string;
    ownerId: string;
    memberIds: string[];
}

