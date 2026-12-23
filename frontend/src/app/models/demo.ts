export interface Demo {
  _id: string;
  title: string;
  description: string;
  bandId: string;
  userId: string;
  currentVersionId: string | null;
  sharingEnabled?: boolean;
  versionNumber?: number;
  updatedAt?: string;
  tempo?: number;
  key?: string;
}