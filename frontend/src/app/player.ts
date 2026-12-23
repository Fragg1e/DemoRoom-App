import { Component, DestroyRef, Injectable, effect, inject, signal, untracked, viewChild, ElementRef } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { AuthService } from './services/auth';

export interface Mix {
  title: string;
  versionNumber: number;
  createdAt?: string;
}

interface Track {
  api: string;
  mix: Mix;
  shared: boolean;
  url: string;
}

@Injectable({ providedIn: 'root' })
export class Playback {
  private readonly auth = inject(AuthService);
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private check?: Subscription;
  private owner = this.auth.token();
  readonly playRequests = signal(0);
  readonly track = signal<Track | null>(null);

  constructor() {
    effect(() => {
      const session = this.auth.token();
      if (session !== this.owner) untracked(() => this.stop());
    });
    inject(DestroyRef).onDestroy(() => this.stop());
  }

  select(api: string, mix: Mix, shared: boolean, bytes: Blob) {
    this.stop();
    this.owner = this.auth.token();
    this.track.set({ api, mix, shared, url: URL.createObjectURL(bytes) });
  }

  play() {
    this.playRequests.update(count => count + 1);
  }

  stop(api?: string) {
    const track = this.track();
    if (!track || (api && track.api !== api)) return;
    this.check?.unsubscribe();
    URL.revokeObjectURL(track.url);
    this.track.set(null);
  }

  recheck() {
    const track = this.track();
    if (!track || (track.shared && this.router.url.split(/[?#]/)[0] === '/s/' + track.api.split('/').pop())) return;
    // The active Listen route refreshes its own metadata and version offer.
    this.check?.unsubscribe();
    this.check = this.http.get(track.api).subscribe({
      error: error => {
        if ([401, 403, 404].includes(error.status)) this.stop(track.api);
      },
    });
  }
}

@Component({
  selector: 'app-player',
  host: { '(window:focus)': 'playback.recheck()', '(window:pageshow)': 'playback.recheck()' },
  template: `
    @if (playback.track(); as track) {
      <aside aria-label="Audio player">
        <strong>{{ track.mix.title }}</strong>
        <span>Version {{ track.mix.versionNumber }}</span>
        <audio #audio controls controlslist="nodownload" [src]="track.url"
          [attr.aria-label]="track.mix.title + ', version ' + track.mix.versionNumber"></audio>
        <button type="button" class="secondary" (click)="playback.stop()">Stop</button>
      </aside>
    }
  `,
  styles: `
    :host { display:block }
    :host:has(aside) { height: 6rem }
    aside { position: fixed; inset: auto 0 0; z-index: 5; padding: .8rem var(--gutter);
      display: grid; align-items: center; justify-content: center; gap: .75rem;
      grid-template-columns: minmax(0, 15rem) auto minmax(17rem, 34rem) auto;
      background: var(--surface); border-top: 1px solid var(--border); box-shadow: 0 -4px 20px #0001 }
    strong { overflow: hidden; white-space: nowrap; text-overflow: ellipsis }
    span { color: var(--muted); white-space: nowrap }
    audio { width: 100% }
    @media (max-width: 640px) {
      :host:has(aside) { height: 9rem }
      aside { grid-template-columns: minmax(0,1fr) auto auto; gap:.4rem }
      audio { grid-column: 1/-1; grid-row: 2 }
    }
  `,
})
export class Player {
  readonly playback = inject(Playback);
  private audio = viewChild<ElementRef<HTMLAudioElement>>('audio');

  constructor() {
    let playedRequest = 0;
    effect(() => {
      const request = this.playback.playRequests();
      const audio = this.audio()?.nativeElement;
      if (audio && request !== playedRequest) {
        playedRequest = request;
        void audio.play().catch(() => { /* Keep the native play control available. */ });
      }
    });
    effect(cleanup => {
      const audio = this.audio()?.nativeElement;
      if (audio) cleanup(() => {
        audio.removeAttribute('src');
        if (!audio.paused || audio.currentSrc) audio.load();
      });
    });
  }
}
