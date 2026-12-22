export interface ThreadIdentity {
  id: string;
  username: string;
  hasPhoto: boolean;
}

export interface CommentReaction {
  emoji: string;
  count: number;
  mine: boolean;
}

interface CommentContent {
  author?: ThreadIdentity | null;
  text: string;
  createdAt: string;
  parentId?: string;
  editedAt?: string;
  deleted?: boolean;
  reactions?: CommentReaction[];
}

export interface DemoComment extends CommentContent {
  _id: string;
}

export interface ListenerComment extends CommentContent {
  id: string;
}

export type ThreadComment = DemoComment | ListenerComment;

export function commentId(comment: ThreadComment) {
  return '_id' in comment ? comment._id : comment.id;
}

export function removeThreadComment<T extends ThreadComment>(comments: T[], id: string): T[] {
  const tombstones = new Map(
    comments.filter(comment => comment.deleted || commentId(comment) === id).map(comment => [commentId(comment), comment]),
  );
  const needed = new Set<string>();
  for (const comment of comments) {
    if (tombstones.has(commentId(comment))) continue;
    let parentId = comment.parentId;
    while (parentId && tombstones.has(parentId) && !needed.has(parentId)) {
      needed.add(parentId);
      parentId = tombstones.get(parentId)?.parentId;
    }
  }
  return comments.flatMap(comment => {
    const key = commentId(comment);
    if (!tombstones.has(key)) return [comment];
    if (!needed.has(key)) return [];
    return key === id ? [{ ...comment, text: '', reactions: [], deleted: true }] : [comment];
  });
}
