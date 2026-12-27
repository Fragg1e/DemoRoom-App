import { HttpClient } from '@angular/common/http';
import { DOCUMENT } from '@angular/common';
import { Component, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { Subscription } from 'rxjs';
import { Playback, type SetTrack } from './player';
import { AuthService } from './services/auth';

interface SharedSet { title: string; tracks: SetTrack[] }

@Component({
  host: {
    '(window:focus)': 'refresh()', '(window:pageshow)': 'refresh()',
    '(document:visibilitychange)': '!document.hidden && refresh()',
  },
  template: `
    <main>
      @if (set(); as list) {
        <h1>{{ list.title }}</h1>
        @if (list.tracks.length > 1) {
          <button type="button" [disabled]="!!loadingTrack()" (click)="play(list.tracks)">Play all</button>
        }
        <ol class="card">
          @for (track of list.tracks; track track.id) {
            <li [attr.aria-current]="isCurrent(track) ? 'true' : null">
              <div class="track">
                <span>{{ track.title }}
                  <small>Version {{ track.versionNumber }} @if (isCurrent(track)) { · In the player }</small>
                </span>
                <button type="button" [disabled]="loadingTrack() === track.id" [attr.aria-label]="'Play ' + track.title" (click)="play([track])">
                  {{ loadingTrack() === track.id ? 'Loading…' : 'Play' }}
                </button>
              </div>
              @if (track.audioAlternative; as alternative) {
                <details>
                  <summary>Audio text alternative for {{ track.title }}</summary>
                  <p class="audio-alternative">{{ alternative }}</p>
                </details>
              }
            </li>
          }
        </ol>
      } @else if (!error()) {
        <p role="status">Loading listening set…</p>
      }
      @if (error()) {
        <p role="alert">{{ error() }}</p>
        <button type="button" class="secondary" (click)="refresh()">Retry</button>
      }
    </main>
  `,
  styles: `
    main { max-width: 46rem; margin: auto }
    ol { padding-inline-start: 2.5rem }
    li { padding: .75rem 0 .75rem .25rem }
    li + li { border-top: 1px solid var(--border) }
    small { display: block; color: var(--muted); font-weight: 500 }
    span { font-weight: 700 }
    [aria-current] small, [aria-current]::marker { color: var(--positive) }
    .track { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: .75rem }
  `,
})
export class SharedListeningSet {
  protected readonly document = inject(DOCUMENT);
  private readonly http = inject(HttpClient);
  private readonly params = toSignal(inject(ActivatedRoute).paramMap, { requireSync: true });
  private readonly auth = inject(AuthService);
  private readonly playback = inject(Playback);
  private request?: Subscription;
  private api = '';
  protected readonly set = signal<SharedSet | null>(null);
  protected readonly error = signal('');
  protected isCurrent(track: SetTrack) {
    return this.playback.matches(this.api + '/tracks/' + track.id, track.versionNumber);
  }
  protected loadingTrack() {
    const pending = this.playback.loadingTrack();
    return pending?.api === this.api ? pending.id : null;
  }

  constructor() {
    effect(cleanup => {
      const token = this.params().get('token');
      if (!this.auth.token()) return;
      if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
        this.error.set('Listening set unavailable.');
        return;
      }
      this.api = '/api/listening-sets/shared/' + token;
      untracked(() => this.refresh());
      cleanup(() => {
        this.request?.unsubscribe();
        this.set.set(null);
        this.api = '';
      });
    });
    effect(() => {
      const failure = this.playback.setFailure();
      if (failure?.api !== this.api) return;
      if ([401, 403, 404].includes(failure.status)) this.refresh();
      else this.error.set('Could not load this track. Try again.');
    });
  }

  protected refresh() {
    if (!this.api) return;
    this.request?.unsubscribe();
    this.error.set('');
    this.request = this.http.get<SharedSet>(this.api).subscribe({
      next: set => {
        this.playback.refreshSet(this.api, set.tracks);
        this.set.set(set);
      },
      error: error => {
        if ([401, 403, 404].includes(error.status)) {
          this.playback.refreshSet(this.api, []);
          this.set.set(null);
        }
        this.error.set('Listening set unavailable.');
      },
    });
  }

  protected play(tracks: SetTrack[]) {
    if (!this.api) return;
    this.error.set('');
    this.playback.playSet(this.api, tracks);
  }
}
