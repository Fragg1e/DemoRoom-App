export interface Demo {
  _id: string;
  updatedAt: string;
  currentVersionNumber?: number | null;
  shared?: boolean;
  title: string;
  description: string;
  bandId: string;
  userId: string;
  currentVersionId: string | null;
  tempo?: number;
  key?: string;
}
