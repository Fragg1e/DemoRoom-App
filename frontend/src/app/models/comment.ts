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
  atSeconds?: number;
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

export function playbackTime(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

export function commentId(comment: ThreadComment) {
  return '_id' in comment ? comment._id : comment.id;
}

export function removeThreadComment(comments: DemoComment[], id: string): DemoComment[];
export function removeThreadComment(comments: ListenerComment[], id: string): ListenerComment[];
export function removeThreadComment(comments: ThreadComment[], id: string): ThreadComment[] {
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
    if (key !== id) return [comment];
    const { createdAt, parentId } = comment;
    const tombstone = { createdAt, parentId, text: '', author: null, deleted: true };
    return ['_id' in comment ? { _id: key, ...tombstone } : { id: key, ...tombstone }];
  });
}
