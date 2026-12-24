import { DatePipe } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Component, computed, DestroyRef, effect, inject, input, output, signal } from '@angular/core';
import { finalize, Subscription } from 'rxjs';
import { playbackTime, commentId, type CommentReaction, type ThreadComment, type ThreadIdentity } from '../models/comment';
import { AuthService } from '../services/auth';
import { ActionMenu } from './action-menu';
import { ThreadAuthor } from './thread-author';

interface Reactor { author: ThreadIdentity; emojis: string[] }

const quick = [
  ['❤️', 'Heart'], ['🔥', 'Fire'], ['👏', 'Applause'], ['🙌', 'Celebration'], ['👍', 'Thumbs up'],
] as const;
const more = [
  ...quick, ['🎵', 'Musical note'], ['🎸', 'Guitar'], ['🥁', 'Drum'], ['🎤', 'Microphone'],
  ['🎧', 'Headphones'], ['🎹', 'Keyboard'], ['🤯', 'Mind blown'], ['😍', 'Heart eyes'],
  ['😂', 'Laughing'], ['😮', 'Surprised'], ['🤔', 'Thinking'], ['💯', 'Hundred points'],
  ['💡', 'Light bulb'], ['✨', 'Sparkles'], ['🚀', 'Rocket'], ['👀', 'Eyes'],
] as const;

@Component({
  selector: 'app-thread-comments',
  imports: [ActionMenu, DatePipe, ThreadAuthor],
  templateUrl: './thread-comments.html',
  styleUrl: './thread-comments.css',
})
export class ThreadComments {
  readonly scope = input.required<string>();
  readonly comments = input.required<readonly ThreadComment[]>();
  readonly canPost = input(true);
  readonly canSeek = input(false);
  readonly seek = output<number>();
  protected readonly playbackTime = playbackTime;
  readonly reply = output<ThreadComment>();
  readonly changed = output<ThreadComment>();
  readonly removed = output<string>();
  readonly accessFailed = output<HttpErrorResponse>();
  readonly authorFailed = output<HttpErrorResponse>();
  protected readonly viewer = inject(AuthService, { optional: true });
  protected readonly quick = quick;
  protected readonly more = more;
  protected readonly commentId = commentId;
  protected readonly editing = signal<string | null>(null);
  protected readonly editText = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal(false);
  protected readonly reactors = signal<Reactor[] | null>(null);
  protected readonly filter = signal<string | null>(null);
  protected readonly viewing = signal<string | null>(null);
  protected readonly choosing = signal<ThreadComment | null>(null);
  protected readonly deleting = signal<ThreadComment | null>(null);
  protected readonly reactionOptions = computed(() => [...new Set(this.reactors()?.flatMap(person => person.emojis))]);
  protected readonly visibleReactors = computed(() => {
    const filter = this.filter();
    return this.reactors()?.filter(person => !filter || person.emojis.includes(filter)) ?? [];
  });
  protected readonly rows = computed(() => {
    const children = new Map<string | undefined, ThreadComment[]>();
    const comments = this.comments();
    const ids = new Set(comments.map(commentId));
    for (const comment of comments) {
      const parent = comment.parentId && ids.has(comment.parentId) ? comment.parentId : undefined;
      const siblings = children.get(parent) ?? [];
      siblings.push(comment);
      children.set(parent, siblings);
    }
    const rows: { comment: ThreadComment; depth: number }[] = [];
    const stack = (children.get(undefined) ?? []).map(comment => ({ comment, depth: 0 })).reverse();
    while (stack.length) {
      const row = stack.pop()!;
      rows.push(row);
      const replies = children.get(commentId(row.comment)) ?? [];
      for (let index = replies.length - 1; index >= 0; index--) {
        stack.push({ comment: replies[index], depth: Math.min(row.depth + 1, 3) });
      }
    }
    return rows;
  });

  private readonly http = inject(HttpClient);
  private readonly destroy = inject(DestroyRef);
  private listOrigin?: HTMLButtonElement;
  private listRequest?: Subscription;
  private dialogOrigin?: HTMLButtonElement;

  constructor() {
    effect(() => {
      this.scope();
      this.error.set(false);
      this.editing.set(null);
    });
  }

  protected mine(emoji: string, comment: ThreadComment) {
    return comment.reactions?.some(reaction => reaction.emoji === emoji && reaction.mine) ?? false;
  }

  protected beginEdit(comment: ThreadComment, area: HTMLTextAreaElement) {
    this.error.set(false);
    this.editing.set(commentId(comment));
    this.editText.set(comment.text);
    queueMicrotask(() => area.focus());
  }

  protected saveEdit(comment: ThreadComment, trigger: HTMLButtonElement) {
    const text = this.editText().trim();
    if (!text || this.busy()) return;
    this.mutate<ThreadComment>('PATCH', this.endpoint(comment), { text }, edited => {
      this.changed.emit(edited);
      this.stopEditing(trigger);
    });
  }

  protected stopEditing(trigger: HTMLButtonElement) {
    this.editing.set(null);
    this.editText.set('');
    trigger.focus();
  }

  protected askDelete(comment: ThreadComment, dialog: HTMLDialogElement, trigger: HTMLButtonElement) {
    this.deleting.set(comment);
    this.dialogOrigin = trigger;
    dialog.showModal();
  }

  protected confirmDelete(comment: ThreadComment, dialog: HTMLDialogElement) {
    if (this.busy()) return;
    this.mutate<void>('DELETE', this.endpoint(comment), undefined, () => {
      dialog.close();
      this.removed.emit(commentId(comment));
    });
  }

  protected openPicker(comment: ThreadComment, dialog: HTMLDialogElement, trigger: HTMLButtonElement) {
    this.choosing.set(comment);
    this.dialogOrigin = trigger;
    dialog.showModal();
  }

  protected closeActionDialog() {
    this.deleting.set(null);
    this.choosing.set(null);
    this.dialogOrigin?.focus();
    this.dialogOrigin = undefined;
  }

  protected react(comment: ThreadComment, emoji: string) {
    if (this.busy()) return;
    this.mutate<CommentReaction[]>(this.mine(emoji, comment) ? 'DELETE' : 'PUT',
      this.endpoint(comment) + '/reactions', { emoji }, reactions => {
        this.changed.emit({ ...comment, reactions });
      });
  }

  protected openList(comment: ThreadComment, dialog: HTMLDialogElement, button: HTMLButtonElement) {
    if (this.viewing()) return;
    this.viewing.set(commentId(comment));
    this.reactors.set(null);
    this.filter.set(null);
    this.error.set(false);
    this.listOrigin = button;
    dialog.showModal();
    this.listRequest = this.http.get<Reactor[]>(this.endpoint(comment) + '/reactions').pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: reactors => { if (this.viewing() === commentId(comment)) this.reactors.set(reactors); },
      error: error => {
        dialog.close();
        this.fail(error);
      },
    });
  }

  protected closeList() {
    this.listRequest?.unsubscribe();
    this.viewing.set(null);
    this.reactors.set(null);
    this.listOrigin?.focus();
    this.listOrigin = undefined;
  }

  private endpoint(comment: ThreadComment) {
    return this.scope() + '/' + encodeURIComponent(commentId(comment));
  }

  private mutate<T>(method: string, url: string, body: unknown, accept: (result: T) => void) {
    this.error.set(false);
    this.busy.set(true);
    this.http.request<T>(method, url, { body }).pipe(
      takeUntilDestroyed(this.destroy),
      finalize(() => this.busy.set(false)),
    ).subscribe({ next: accept, error: error => this.fail(error) });
  }

  private fail(error: HttpErrorResponse) {
    this.error.set(true);
    if ([401, 403, 404, 409].includes(error.status)) this.accessFailed.emit(error);
  }
}
