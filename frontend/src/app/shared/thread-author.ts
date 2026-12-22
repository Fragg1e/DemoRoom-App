import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, computed, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription } from 'rxjs';
import type { ThreadIdentity } from '../models/comment';
import { PhotoAvatar } from './photo-avatar';

interface Musician extends ThreadIdentity {
  bio?: string;
  instruments?: string[];
  bands?: { _id: string; name: string; instruments: string[] }[];
}

let nextDialog = 0;

@Component({
  selector: 'app-thread-author',
  imports: [PhotoAvatar],
  template: `
    @if (author(); as person) {
      <a #link class="byline" [attr.href]="'#' + dialogId" aria-haspopup="dialog"
        (click)="open($event, dialog)">
        <app-photo-avatar [username]="person.username" [photoUrl]="photo()" (denied)="denied.emit($event)" />
        <span>{{ person.username }}</span>
      </a>
      <dialog #dialog [id]="dialogId" [attr.aria-labelledby]="dialogId + '-heading'" (close)="reset(link)">
        <h2 [id]="dialogId + '-heading'">Musician profile</h2>
        @if (opened()) {
          @if (profile(); as musician) {
            <div class="byline">
              <app-photo-avatar [username]="musician.username" [photoUrl]="musician.hasPhoto ? endpoint() + '/photo' : null"
                (denied)="denied.emit($event)" />
              <strong>{{ musician.username }}</strong>
            </div>
            @if (musician.bio) { <p class="bio">{{ musician.bio }}</p> }
            @if (musician.instruments?.length) { <p>{{ musician.instruments?.join(' / ') }}</p> }
            @if (musician.bands?.length) {
              <h3>Bands</h3>
              <ul>
                @for (band of musician.bands; track band._id) {
                  <li>{{ band.name }} @if (band.instruments.length) { · {{ band.instruments.join(' / ') }} }</li>
                }
              </ul>
            }
          } @else if (error()) {
            <p role="alert">Musician profile unavailable.</p>
          } @else {
            <p role="status">Loading musician profile…</p>
          }
        }
        <button type="button" class="secondary" autofocus (click)="dialog.close()">Back to comment</button>
      </dialog>
    } @else {
      <span class="byline muted">
        <app-photo-avatar />
        <span>Unavailable author</span>
      </span>
    }
  `,
  styles: `
    .byline { display: inline-flex; gap: .5rem; align-items: center; max-width: 100%;
      font-weight: 600; overflow-wrap: anywhere; vertical-align: middle }
    span.byline { font-weight: 400 }
    dialog { box-sizing: border-box; width: min(30rem, calc(100vw - 2rem)); max-height: calc(100dvh - 2rem);
      padding: 1.25rem; border: 1px solid var(--border); border-radius: .75rem; background: var(--surface);
      color: var(--text); white-space: normal; overflow-wrap: anywhere }
    dialog::backdrop { background: rgb(0 0 0 / .55) }
    h2 { margin: 0 0 1rem }
    .bio { white-space: pre-wrap }
    button { display: block; margin-top: 1rem }
  `,
})
export class ThreadAuthor {
  readonly author = input<ThreadIdentity | null>(null);
  readonly scope = input.required<string>();
  readonly denied = output<HttpErrorResponse>();
  readonly dialogId = 'musician-profile-' + ++nextDialog;
  readonly endpoint = computed(() => this.scope() + '/authors/' + encodeURIComponent(this.author()?.id ?? ''));
  readonly photo = computed(() => this.author()?.hasPhoto ? this.endpoint() + '/photo' : null);
  readonly opened = signal(false);
  readonly profile = signal<Musician | null>(null);
  readonly error = signal(false);
  private readonly http = inject(HttpClient);
  private readonly destroy = inject(DestroyRef);
  private request?: Subscription;

  open(event: MouseEvent, dialog: HTMLDialogElement) {
    event.preventDefault();
    if (this.opened()) return;
    this.opened.set(true);
    this.error.set(false);
    this.profile.set(null);
    dialog.showModal();
    this.request = this.http.get<Musician>(this.endpoint()).pipe(
      takeUntilDestroyed(this.destroy),
    ).subscribe({
      next: profile => this.profile.set(profile),
      error: (error: HttpErrorResponse) => {
        this.error.set(true);
        if ([401, 403, 404, 409].includes(error.status)) this.denied.emit(error);
      },
    });
  }

  reset(link: HTMLAnchorElement) {
    this.request?.unsubscribe();
    this.opened.set(false);
    this.profile.set(null);
    link.focus();
  }
}
