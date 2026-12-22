export interface ThreadIdentity {
  id: string;
  username: string;
  hasPhoto: boolean;
}

export interface DemoComment {
  author?: ThreadIdentity | null;
  _id: string;
  text: string;
  createdAt: string;
}
