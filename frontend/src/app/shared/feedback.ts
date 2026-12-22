import { DatePipe } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, effect, inject, input, output, signal, untracked } from '@angular/core';
import { finalize, Subscription } from 'rxjs';
import type { ThreadIdentity } from '../models/comment';
import { ThreadAuthor } from './thread-author';

const choices = [
  ['like', '❤️ Like'], ['fire', '🔥 Fire'], ['applause', '👏 Applause'], ['mindBlown', '🤯 Mind blown'],
] as const;
type Kind = typeof choices[number][0];
interface Reactions { counts: Record<Kind, number>; mine: Kind | null }
interface Note { id: string; author?: ThreadIdentity | null; text: string; createdAt: string }

@Component({
  selector: 'app-feedback',
  imports: [DatePipe, ThreadAuthor],
  templateUrl: './feedback.html',
  styles: `
    :host { display: grid; gap: 1rem; min-width: 0 }
    .choices { display: flex; flex-wrap: wrap; gap: .5rem }
    .choices button { flex: auto; border-radius: 2rem; padding-inline: .75rem }
    [aria-pressed=false] { color: var(--text); background: var(--surface); border: 1px solid var(--field-border) }
    [aria-pressed=false]:hover { border-color: var(--action) }
    h2, p { margin: 0 }
    h2 { font-size: 1.15rem }
    article { border-top: 1px solid var(--border); padding-top: 1rem; overflow-wrap: anywhere }
    article p { white-space: pre-wrap; margin-top: .4rem }
    time { font-size: .85rem; margin-left: .5rem }
    textarea { min-height: 5rem; width: 100% }
    button { justify-self: start }
  `,
})
export class Feedback {
  readonly api = input.required<string>();
  readonly version = input.required<number>();
  readonly history = input(false);
  readonly denied = output<HttpErrorResponse>();
  readonly stale = output<void>();
  readonly choices = choices;
  readonly reactions = signal<Reactions | null>(null);
  readonly reacting = signal(false);
  readonly reactionError = signal(false);
  readonly notes = signal<Note[] | null>(null);
  readonly draft = signal('');
  readonly reuse = signal(false);
  readonly conflict = signal(false);
  readonly blocked = signal(false);
  readonly posting = signal(false);
  readonly threadError = signal(false);
  private readonly http = inject(HttpClient);
  private song = new Subscription();
  private thread = new Subscription();
  private recheckingAuthor = false;

  constructor() {
    effect(cleanup => {
      const api = this.api();
      const history = this.history();
      this.song = new Subscription();
      cleanup(() => this.song.unsubscribe());
      this.blocked.set(false);
      this.draft.set('');
      this.reactions.set(null);
      if (!history) untracked(() => this.react());
    });

    effect(cleanup => {
      this.api();
      this.version();
      this.thread = new Subscription();
      cleanup(() => this.thread.unsubscribe());
      this.conflict.set(false);
      this.posting.set(false);
      this.notes.set(null);
      this.reuse.set(!!untracked(this.draft).trim());
      untracked(() => this.load());
    });
  }

  react(kind?: Kind) {
    const url = this.api() + '/reaction';
    const method = !kind ? 'GET' : this.reactions()?.mine === kind ? 'DELETE' : 'PUT';
    this.reacting.set(true);
    this.reactionError.set(false);
    this.song.add(this.http.request<Reactions>(method, url, {
      body: method === 'PUT' ? { kind } : undefined,
    }).subscribe({
      next: result => {
        this.reactions.set(result);
        this.reacting.set(false);
      },
      error: error => {
        this.reacting.set(false);
        this.reactionError.set(true);
        this.checkAccess(error);
      },
    }));
  }

  threadUrl() {
    return this.api() + '/versions/' + this.version() + (this.history() ? '/listener-comments' : '/comments');
  }

  load() {
    this.threadError.set(false);
    this.thread.add(this.http.get<Note[]>(this.threadUrl()).subscribe({
      next: notes => this.notes.set(notes),
      error: error => this.fail(error),
    }));
  }

  post() {
    const text = this.draft().trim();
    if (!text || this.posting() || this.reuse() || this.conflict()) return;
    this.posting.set(true);
    this.threadError.set(false);
    this.thread.add(this.http.post<Note>(this.threadUrl(), { text }).subscribe({
      next: note => {
        this.notes.update(notes => [...(notes ?? []), note]);
        this.draft.set('');
        this.posting.set(false);
      },
      error: error => this.fail(error),
    }));
  }

  private fail(error: HttpErrorResponse) {
    this.posting.set(false);
    if (error.status === 409 && !this.history()) {
      this.conflict.set(true);
      this.stale.emit();
    } else {
      this.threadError.set(true);
      this.checkAccess(error);
    }
  }

  authorAccessFailed(error: HttpErrorResponse) {
    if (error.status === 401 || error.status === 403) {
      this.checkAccess(error);
      return;
    }
    if (this.history() || this.recheckingAuthor || this.blocked()) return;
    if (error.status === 409) {
      this.stale.emit();
      return;
    }
    if (error.status !== 404) return;

    // A missing author or picture can look like a revoked link. Check the link itself.
    this.recheckingAuthor = true;
    this.song.add(this.http.get<{ versionNumber: number }>(this.api()).pipe(
      finalize(() => { this.recheckingAuthor = false; }),
    ).subscribe({
      next: mix => {
        if (mix.versionNumber !== this.version()) this.stale.emit();
      },
      error: accessError => this.checkAccess(accessError),
    }));
  }

  private checkAccess(error: HttpErrorResponse) {
    if (![401, 403, 404].includes(error.status)) return;
    this.song.unsubscribe();
    this.thread.unsubscribe();
    this.blocked.set(true);
    this.draft.set('');
    this.notes.set(null);
    this.reactions.set(null);
    this.denied.emit(error);
  }
}
