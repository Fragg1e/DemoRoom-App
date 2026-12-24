import { Component, DestroyRef, Injectable, afterRenderEffect, effect, inject, signal, untracked, viewChild, ElementRef } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { AuthService } from './services/auth';

export interface Mix {
  title: string;
  versionNumber: number;
  createdAt?: string;
}

export interface SetTrack extends Mix { id: string }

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
  private queue?: { api: string; tracks: SetTrack[] };
  private audioRequest?: Subscription;
  readonly loadingTrack = signal<{ api: string; id: string } | null>(null);
  readonly setFailure = signal<{ api: string; status: number } | null>(null);
  private owner = this.auth.token();
  readonly position = signal(0);
  readonly playing = signal(false);
  readonly seekRequest = signal<{ url: string; seconds: number } | null>(null);
  readonly playRequest = signal<string | null>(null);
  readonly track = signal<Track | null>(null);

  constructor() {
    effect(() => {
      const session = this.auth.token();
      if (session !== this.owner) {
        untracked(() => this.stop());
        this.owner = session;
      }
    });
    inject(DestroyRef).onDestroy(() => this.stop());
  }

  select(api: string, mix: Mix, shared: boolean, bytes: Blob, seconds?: number) {
    this.stop();
    this.owner = this.auth.token();
    this.track.set({ api, mix, shared, url: URL.createObjectURL(bytes) });
    if (seconds !== undefined) this.seek(seconds);
  }

  seek(seconds: number) {
    const track = this.track();
    if (track) this.seekRequest.set({ url: track.url, seconds });
  }

  matches(api: string, version: number) {
    const track = this.track();
    return track?.api === api && track.mix.versionNumber === version;
  }

  play() {
    this.playRequest.set(this.track()?.url ?? null);
  }

  playSet(api: string, [mix, ...remaining]: SetTrack[]) {
    if (!mix) return;
    this.cancelQueue();
    const trackApi = api + '/tracks/' + mix.id;
    const session = this.auth.token();
    if (!session) return;
    if (session !== this.owner) this.stop();
    this.owner = session;
    this.loadingTrack.set({ api, id: mix.id });
    this.audioRequest = this.http.get(trackApi + '/audio/' + mix.versionNumber, { responseType: 'blob' }).subscribe({
      next: bytes => {
        if (session !== this.auth.token()) return;
        this.select(trackApi, mix, true, bytes);
        if (remaining.length) this.queue = { api, tracks: remaining };
        this.play();
      },
      error: error => {
        this.loadingTrack.set(null);
        this.setFailure.set({ api, status: error.status });
      },
    });
  }

  refreshSet(api: string, tracks: SetTrack[]) {
    const current = this.track();
    if (current?.api.startsWith(api + '/tracks/') && !tracks.some(t => api + '/tracks/' + t.id === current.api)) {
      this.stop(current.api);
    }
    const pending = this.loadingTrack();
    if (pending?.api === api && !tracks.some(t => t.id === pending.id)) this.cancelQueue();
    if (this.queue?.api === api) {
      this.queue.tracks = this.queue.tracks.flatMap(mix => tracks.find(t => t.id === mix.id) ?? []);
    }
  }

  ended(url: string) {
    if (this.track()?.url === url && this.queue) this.playSet(this.queue.api, this.queue.tracks);
  }

  private cancelQueue() {
    this.audioRequest?.unsubscribe();
    this.queue = undefined;
    this.loadingTrack.set(null);
    this.setFailure.set(null);
  }

  stop(api?: string) {
    const track = this.track();
    if (api && track?.api !== api) return;
    this.cancelQueue();
    if (!track) return;
    this.check?.unsubscribe();
    URL.revokeObjectURL(track.url);
    this.track.set(null);
    this.position.set(0);
    this.playing.set(false);
    this.seekRequest.set(null);
    this.playRequest.set(null);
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
          (loadedmetadata)="applySeek(audio)" (timeupdate)="updatePosition(audio)" (seeked)="updatePosition(audio)"
          (play)="updatePosition(audio)" (pause)="updatePosition(audio)"
          (ended)="updatePosition(audio); playback.ended(audio.currentSrc)"
          [attr.aria-label]="track.mix.title + ', version ' + track.mix.versionNumber"></audio>
        <button type="button" class="secondary" (click)="playback.stop()">Stop</button>
        @if (playback.setFailure()) { <small role="alert">Could not load the requested recording.</small> }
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
    small { grid-column: 1 / -1 }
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

  protected updatePosition(audio: HTMLAudioElement) {
    if (audio.currentSrc !== this.playback.track()?.url) return;
    this.playback.position.set(audio.currentTime);
    this.playback.playing.set(!audio.paused && !audio.ended);
  }

  protected applySeek(audio: HTMLAudioElement) {
    const request = this.playback.seekRequest();
    if (request?.url !== audio.currentSrc || audio.readyState < 1) return;
    audio.currentTime = Number.isFinite(audio.duration) ? Math.min(request.seconds, audio.duration) : request.seconds;
    this.playback.seekRequest.set(null);
    this.updatePosition(audio);
  }

  constructor() {
    effect(() => {
      const request = this.playback.seekRequest();
      const audio = this.audio()?.nativeElement;
      if (request && audio) untracked(() => this.applySeek(audio));
    });
    afterRenderEffect(() => {
      const request = this.playback.playRequest();
      const audio = this.audio()?.nativeElement;
      if (request && audio?.getAttribute('src') === request) {
        this.playback.playRequest.set(null);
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
