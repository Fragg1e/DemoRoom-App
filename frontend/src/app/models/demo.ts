export interface Demo {
  _id: string;
  updatedAt: string;
  currentVersionNumber?: number | null;
  shared?: boolean;
  approvalLink?: boolean;
  listenOnlyLink?: boolean;
  title: string;
  description: string;
  bandId: string;
  userId: string;
  currentVersionId: string | null;
  artist?: { name: string; bandId?: string } | null;
  tempo?: number;
  key?: string;
}
