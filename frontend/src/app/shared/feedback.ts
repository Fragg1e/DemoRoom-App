import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, effect, ElementRef, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { finalize, Subscription } from 'rxjs';
import { playbackTime, commentId, removeThreadComment, type ListenerComment, type ThreadComment } from '../models/comment';
import { ThreadComments } from './thread-comments';

const choices = [
  ['like', '❤️', 'Like'], ['fire', '🔥', 'Fire'], ['applause', '👏', 'Applause'], ['mindBlown', '🤯', 'Mind blown'],
] as const;
type Kind = typeof choices[number][0];
interface Reactions { counts: Record<Kind, number>; mine: Kind | null }

@Component({
  selector: 'app-feedback',
  imports: [ThreadComments],
  templateUrl: './feedback.html',
  styles: `
    :host { display: grid; gap: 1rem; min-width: 0 }
    .choices { display: flex; flex-wrap: wrap; gap: .5rem }
    .choices button { flex: auto; border-radius: 2rem; padding-inline: .75rem }
    .choices strong { white-space: nowrap; font-variant-numeric: tabular-nums }
    [aria-pressed=false] { color: var(--text); background: var(--surface); border: 1px solid var(--field-border) }
    [aria-pressed=false]:hover:enabled { background: var(--background); border-color: var(--link) }
    .composer { display: grid; gap: .75rem }
    .composer:empty { display: none }
    h2, p { margin: 0 }
    h2 { font-size: 1.35rem; font-weight: 800 }
    .choices[role] { padding-bottom: 1.25rem; border-bottom: 1px solid var(--border) }
    .choices[role] button { border-radius: .65rem }
    .choices[role] span:first-child { font-size: 1.3rem }
    #audience { font-size: .875rem }
    textarea { min-height: 5rem; width: 100% }
    button { justify-self: start }
    @media (max-width: 39rem) {
      .choices { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)) }
      .choices button { justify-self: stretch; padding-inline: .35rem; font-size: .875rem }
      .choices[role] { grid-template-columns: repeat(4, minmax(0,1fr)) }
      .choices[role] button { flex-wrap: wrap; gap: .3rem }
      .name { position: absolute; clip-path: inset(50%); width: 1px; overflow: hidden }
      .composer > button { justify-self: stretch }
    }
  `,
})
export class Feedback {
  readonly api = input.required<string>();
  readonly version = input.required<number>();
  readonly history = input(false);
  readonly jump = output<number>();
  readonly currentTime = input<number | null>(null);
  readonly playbackTime = playbackTime;
  readonly timestamp = signal<number | undefined>(undefined);
  readonly denied = output<HttpErrorResponse>();
  readonly stale = output<void>();
  readonly choices = choices;
  readonly reactions = signal<Reactions | null>(null);
  readonly reacting = signal(false);
  readonly reactionError = signal(false);
  readonly notes = signal<ListenerComment[] | null>(null);
  readonly draft = signal('');
  private readonly composer = viewChild<ElementRef<HTMLTextAreaElement>>("area");
  readonly replying = signal<ThreadComment | null>(null);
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
      this.timestamp.set(undefined);
      this.conflict.set(false);
      this.posting.set(false);
      this.notes.set(null);
      this.replying.set(null);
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
    this.thread.add(this.http.get<ListenerComment[]>(this.threadUrl()).subscribe({
      next: notes => this.notes.set(notes),
      error: error => this.fail(error),
    }));
  }

  attachTime() {
    const seconds = this.currentTime();
    if (seconds !== null && Number.isFinite(seconds)) this.timestamp.set(Math.floor(seconds));
  }

  post() {
    const text = this.draft().trim();
    if (!text || this.posting() || this.reuse() || this.conflict()) return;
    this.posting.set(true);
    this.threadError.set(false);
    const parent = this.replying();
    const atSeconds = this.timestamp();
    const body = { text, ...(parent && { parentId: commentId(parent) }),
      ...(atSeconds !== undefined && { atSeconds }) };
    this.thread.add(this.http.post<ListenerComment>(this.threadUrl(), body).subscribe({
      next: note => {
        this.notes.update(notes => [...(notes ?? []), note]);
        this.draft.set('');
        this.timestamp.set(undefined);
        this.replying.set(null);
        this.posting.set(false);
      },
      error: error => this.fail(error),
    }));
  }

  replyTo(comment: ThreadComment) {
    this.replying.set(comment);
    this.composer()?.nativeElement.focus();
  }

  updateComment(changed: ThreadComment) {
    if ('id' in changed) this.notes.update(notes => notes?.map(note => note.id === changed.id ? changed : note) ?? null);
  }

  removeComment(id: string) {
    this.notes.update(notes => notes && removeThreadComment(notes, id));
    const reply = this.replying();
    if (reply && commentId(reply) === id) this.replying.set(null);
  }

  commentAccessFailed(error: HttpErrorResponse) {
    if (error.status === 409) this.fail(error);
    else this.authorAccessFailed(error);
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
    this.replying.set(null);
    this.notes.set(null);
    this.reactions.set(null);
    this.denied.emit(error);
  }
}
