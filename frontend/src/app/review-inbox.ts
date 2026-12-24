import { DatePipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { finalize } from 'rxjs';

interface ReviewItem {
  formerBand?: false;
  id: string;
  title: string;
  versionId: string;
  reviewActive: boolean;
  pending: number;
  feedback: { version: number; count: number; latest: string }[];
}
interface FormerBandShare { id: string; title: string; formerBand: true }

@Component({
  imports: [DatePipe, RouterLink],
  template: `
    <main>
      <h1>Review inbox</h1>
      <p>Access requests, listener feedback and mixes you’ve marked for review.</p>
      <button type="button" class="secondary" [disabled]="busy()" (click)="load()">Refresh</button>
      @if (error()) { <p role="alert">{{ error() }}</p> }
      @if (busy() && !items()) { <p role="status">Loading reviews…</p> }
      @for (item of items(); track item.id) {
        <article class="card">
          @if (item.formerBand) {
            <h2>{{ item.title }}</h2>
            <p>This link is still active for a band you’ve left.</p>
            <button type="button" class="secondary" [disabled]="busy()" (click)="revoke(item)">Stop sharing</button>
          } @else {
            <h2><a [routerLink]="['/demos', item.id]">{{ item.title }}</a></h2>
            @if (item.pending) {
              <a [routerLink]="['/demos', item.id]" [queryParams]="{ action: 'share' }">
                Pending listener requests ({{ item.pending }})
              </a>
            }
            @if (item.reviewActive) { <p role="status">Current mix in review</p> }
            @if (item.feedback.length) {
              <ul>
                @for (entry of item.feedback; track entry.version) {
                  <li>Version {{ entry.version }} · {{ entry.count }} comments · {{ entry.latest | date:'mediumDate' }}</li>
                }
              </ul>
            }
            <button type="button" class="secondary" [disabled]="busy()" (click)="toggle(item)">
              {{ item.reviewActive ? 'Finish review' : 'Mark current mix for review' }}
            </button>
          }
        </article>
      } @empty {
        @if (items()) { <p>Your uploaded demos will appear here.</p> }
      }
    </main>
  `,
  styles: `main { max-width: 48rem; margin: auto } article { margin-block: 1rem } h2 { margin-top: 0 }`,
})
export class ReviewInbox {
  private readonly http = inject(HttpClient);
  private readonly destroy = inject(DestroyRef);
  protected readonly items = signal<(ReviewItem | FormerBandShare)[] | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  constructor() {
    this.load();
  }

  protected load() {
    this.error.set('');
    this.busy.set(true);
    this.http.get<(ReviewItem | FormerBandShare)[]>('/api/review').pipe(takeUntilDestroyed(this.destroy),
      finalize(() => this.busy.set(false))).subscribe({
        next: items => this.items.set(items),
        error: () => this.error.set('Could not load the review inbox.'),
      });
  }

  protected toggle(item: ReviewItem) {
    this.error.set('');
    this.busy.set(true);
    const active = !item.reviewActive;
    this.http.put('/api/review/' + item.id, { active, versionId: item.versionId }).pipe(
      takeUntilDestroyed(this.destroy), finalize(() => this.busy.set(false)),
    ).subscribe({
      next: () => this.items.update(items =>
          items?.map(row => row === item ? { ...item, reviewActive: active } : row) ?? null),
      error: () => this.error.set('Could not update this review. Refresh to check the latest mix.'),
    });
  }

  protected revoke(item: FormerBandShare) {
    if (this.busy() || !window.confirm('Stop sharing? This link will stop working and all requests and approvals will be cleared.')) return;
    this.error.set('');
    this.busy.set(true);
    this.http.delete('/api/demos/' + item.id + '/share').pipe(
      takeUntilDestroyed(this.destroy), finalize(() => this.busy.set(false)),
    ).subscribe({
      next: () => this.items.update(items => items?.filter(row => row.id !== item.id) ?? null),
      error: () => this.error.set('Could not stop sharing. Try again.'),
    });
  }
}
