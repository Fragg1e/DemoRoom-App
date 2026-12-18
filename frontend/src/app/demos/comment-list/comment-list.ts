import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Component, DestroyRef, inject, input, output, signal } from '@angular/core';
import type { DemoComment } from '../../models/comment';
import { CommentService } from '../../services/comment';

@Component({
  selector: 'app-comment-list',
  styleUrl: './comment-list.css',
  templateUrl: './comment-list.html',
})
export class CommentList {
  readonly denied = output<void>();
  private readonly destroyRef = inject(DestroyRef);
  private commentService = inject(CommentService);

  demoId = input.required<string>();
  versionNumber = input.required<number>();
  comments = signal<DemoComment[]>([]);
  loading = signal(true);
  errorMessage = signal<string | null>(null);

  posting = signal(false);
  postError = signal<string | null>(null);

  // gets comments from the form and calls addComment method
  postComment(textarea: HTMLTextAreaElement) { //reads area inside text box
    const text = textarea.value.trim(); //extracts text

    if (!text || this.posting()) { //prevents repeated submissions
      return;
    }

    this.posting.set(true);
    this.postError.set(null);

    //adds the comment to a specific version of a specific demo
    this.commentService.addComment(this.demoId(), this.versionNumber(), text).pipe(
      takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: (comment) => {
        this.comments.update((comments) => [...comments, comment]);
        textarea.value = '';
        this.posting.set(false);
      },
      error: error => {
        if (error.status === 403) this.denied.emit();
        this.postError.set('Could not post comment. Please try again.');
        this.posting.set(false);
      },
    });
  }

  ngOnInit() {
    //gets all current comments
    this.commentService.getComments(this.demoId(), this.versionNumber()).pipe(
      takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: (comments) => {
        this.comments.set(comments);
        this.loading.set(false);
      },
      error: error => {
        if (error.status === 403) this.denied.emit();
        this.errorMessage.set('Error fetching comments.');
        this.loading.set(false);
      },
    });
  }
}
