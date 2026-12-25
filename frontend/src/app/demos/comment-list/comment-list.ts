import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Component, computed, DestroyRef, inject, input, output, signal } from '@angular/core';
import { playbackTime, commentId, removeThreadComment, type DemoComment, type ThreadComment } from '../../models/comment';
import { CommentService } from '../../services/comment';
import { ThreadComments } from '../../shared/thread-comments';

@Component({
  selector: 'app-comment-list',
  imports: [ThreadComments],
  styleUrl: './comment-list.css',
  templateUrl: './comment-list.html',
})
export class CommentList {
  readonly jump = output<number>();
  readonly currentTime = input<number | null>(null);
  readonly playbackTime = playbackTime;
  readonly timestamp = signal<number | undefined>(undefined);
  readonly denied = output<void>();
  private readonly destroyRef = inject(DestroyRef);
  private commentService = inject(CommentService);

  demoId = input.required<string>();
  versionNumber = input.required<number>();
  comments = signal<DemoComment[]>([]);
  readonly scope = computed(() => this.commentService.threadUrl(this.demoId(), this.versionNumber()));
  loading = signal(false);
  private loaded = false;

  authorAccessFailed(status: number) {
    if (status === 401 || status === 403) this.accessDenied();
  }

  private accessDenied() {
    this.loaded = false;
    this.comments.set([]);
    this.replying.set(null);
    this.errorMessage.set('Band comments unavailable.');
    this.denied.emit();
  }
  errorMessage = signal<string | null>(null);

  replying = signal<ThreadComment | null>(null);
  posting = signal(false);
  postError = signal<string | null>(null);

  replyTo(comment: ThreadComment, textarea: HTMLTextAreaElement) {
    this.replying.set(comment);
    textarea.focus();
  }

  updateComment(changed: ThreadComment) {
    if ('_id' in changed) this.comments.update(comments => comments.map(comment => comment._id === changed._id ? changed : comment));
  }

  removeComment(id: string) {
    this.comments.update(comments => removeThreadComment(comments, id));
    const reply = this.replying();
    if (reply && commentId(reply) === id) this.replying.set(null);
  }

  attachTime() {
    const seconds = this.currentTime();
    if (seconds !== null && Number.isFinite(seconds)) this.timestamp.set(Math.floor(seconds));
  }

  postComment(textarea: HTMLTextAreaElement) {
    const text = textarea.value.trim();

    if (!text || !this.loaded || this.errorMessage() || this.posting()) {
      return;
    }

    this.posting.set(true);
    this.postError.set(null);

    //adds the comment to a specific version of a specific demo
    const parent = this.replying();
    this.commentService.addComment(this.demoId(), this.versionNumber(), text, parent ? commentId(parent) : undefined, this.timestamp()).pipe(
      takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: (comment) => {
        this.comments.update((comments) => [...comments, comment]);
        textarea.value = '';
        this.timestamp.set(undefined);
        this.replying.set(null);
        this.posting.set(false);
      },
      error: error => {
        if ([401, 403].includes(error.status)) this.accessDenied();
        this.postError.set('Could not post comment. Please try again.');
        this.posting.set(false);
      },
    });
  }

  load() {
    if (this.loading() || this.loaded) return;
    this.postError.set(null);
    this.errorMessage.set(null);
    this.loading.set(true);
    this.commentService.getComments(this.demoId(), this.versionNumber()).pipe(
      takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: (comments) => {
        this.comments.set(comments);
        this.loaded = true;
        this.loading.set(false);
      },
      error: error => {
        if ([401, 403, 404].includes(error.status)) this.accessDenied();
        else this.errorMessage.set('Could not load comments.');
        this.loading.set(false);
      },
    });
  }
}
