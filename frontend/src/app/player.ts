import { Component, DestroyRef, Injectable, Renderer2, afterRenderEffect, computed, effect, inject, signal, untracked, viewChild, ElementRef } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { DOCUMENT } from '@angular/common';
import { Router } from '@angular/router';
import { Observable, Subscription } from 'rxjs';
import { AuthService } from './services/auth';
import { VersionService } from './services/version';
import { ActionMenu } from './shared/action-menu';
import { ReleaseCover, type ReleaseSummary } from './shared/release-cover';
import { TrackVisualizer } from './shared/track-visualizer';

export interface Mix {
  title: string;
  versionNumber: number;
  createdAt?: string;
  audioAlternative?: string;
}

export interface SetTrack extends Mix { id: string }
export interface ReleasePlaybackTrack extends SetTrack { demoId: string; versionId: string; index: number }

export interface PlayingRelease {
  api: string;
  bandId: string;
  id: string;
  canEdit: boolean;
  type: ReleaseSummary['type'];
  cover: string | null;
}

interface AlbumPlayback { release: PlayingRelease; tracks: ReleasePlaybackTrack[]; index: number }
export interface ReleaseTrackAction { release: PlayingRelease; track: ReleasePlaybackTrack }

interface QueueTrack {
  mix: SetTrack;
  api: string;
  shared: boolean;
  load: () => Observable<Blob>;
}

interface Track {
  api: string;
  mix: Mix;
  shared: boolean;
  url: string;
  bytes: Blob;
  playlist?: { api: string; id: string; release?: PlayingRelease; releaseTrack?: ReleasePlaybackTrack };
}

interface PlaybackBookmark {
  api: string;
  mix: Mix;
  account: string | null;
  position: number;
  album?: AlbumPlayback;
}

const bookmarkKey = 'demoroom-playback';
const demoAudioApi = /^\/api\/demos\/[a-f0-9]{24}$/i;
const publicAudioApi = /^\/api\/shared\/listen\/[A-Za-z0-9_-]{43}$/;
const sharedAudioApi = /^\/api\/shared\/(?:[A-Za-z0-9_-]{43}|[a-fA-F0-9]{24})$|^\/api\/listening-sets\/shared\/[A-Za-z0-9_-]{43}\/tracks\/[a-fA-F0-9]{24}$/;

function isBookmarkMix(mix: Mix | null | undefined) {
  return !!mix && typeof mix.title === 'string' && Number.isSafeInteger(mix.versionNumber) && mix.versionNumber > 0;
}

function bookmarkAlbum(album: AlbumPlayback | undefined, { api, mix }: PlaybackBookmark) {
  if (!album?.release || !Array.isArray(album.tracks) || album.tracks.length > 100 || !Number.isInteger(album.index)) return;
  const { release, tracks, index } = album;
  const workspace = '/api/bands/' + release.bandId + '/releases/';
  if (!/^[a-f0-9]{24}$/i.test(release.bandId) || !/^(?:[a-fA-F0-9]{24})?$/.test(release.id) ||
      release.api !== workspace + (release.id || 'new') + '/preview' ||
      !['Album', 'EP', 'Single'].includes(release.type) || typeof release.canEdit !== 'boolean' ||
      (release.cover !== null && (typeof release.cover !== 'string' ||
        !release.cover.startsWith(workspace + release.id + '/cover?revision=') ||
        !/^\d+$/.test(release.cover.split('=')[1] ?? '')))) return;
  if (!tracks.every(track => isBookmarkMix(track) && demoAudioApi.test('/api/demos/' + track.demoId) &&
      /^[a-f0-9]{24}$/i.test(track.versionId) && Number.isInteger(track.index) &&
      track.id === track.index + ':' + track.versionId)) return;
  const active = tracks[index];
  return active && '/api/demos/' + active.demoId === api && active.versionNumber === mix.versionNumber ? album : undefined;
}

@Injectable({ providedIn: 'root' })
export class Playback {
  private readonly auth = inject(AuthService);
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly versions = inject(VersionService);
  private readonly document = inject(DOCUMENT);
  private check?: Subscription;
  private queue?: { api: string; tracks: QueueTrack[] };
  private readonly album = signal<AlbumPlayback | null>(null);
  private audioRequest?: Subscription;
  private resumeRequest?: Subscription;
  readonly restoringApi = signal<string | null>(null);
  readonly loadingTrack = signal<{ api: string; id: string; versionNumber: number } | null>(null);
  readonly setFailure = signal<{ api: string; status: number; mix: SetTrack; remaining: SetTrack[] } | null>(null);
  private owner = this.auth.session();
  readonly position = signal(0);
  readonly playing = signal(false);
  readonly seekRequest = signal<{ url: string; seconds: number } | null>(null);
  readonly playRequest = signal<string | null>(null);
  readonly track = signal<Track | null>(null);
  readonly visualizerOpen = signal(false);
  private readonly visualizerRequest = signal<{ api: string; version: number; id?: string } | null>(null);
  private readonly bookmarkSecond = computed(() => Math.floor(this.position()));
  readonly releaseTrackAction = signal<ReleaseTrackAction | null>(null);
  readonly albumNavigation = computed(() => {
    const album = this.album();
    if (!album || album.tracks.length < 2) return null;
    const ready = !this.loadingTrack();
    return { previous: ready && album.index > 0, next: ready && album.index < album.tracks.length - 1 };
  });

  constructor() {
    effect(() => {
      const request = this.visualizerRequest();
      const track = this.track();
      if (request && track?.api === request.api && track.mix.versionNumber === request.version &&
          (!request.id || track.playlist?.id === request.id)) {
        this.visualizerRequest.set(null);
        this.visualizerOpen.set(true);
      }
    });
    effect(() => {
      const session = this.auth.session();
      if (session !== this.owner) {
        untracked(() => {
          this.releaseTrackAction.set(null);
          this.stop();
        });
        this.owner = session;
      }
    });
    effect(() => {
      if (!this.track()) return;
      this.bookmarkSecond();
      this.album();
      untracked(() => this.rememberPosition());
    });
    inject(DestroyRef).onDestroy(() => this.reset());
  }

  select(api: string, mix: Mix, shared: boolean, bytes: Blob, seconds?: number, playlist?: Track['playlist']) {
    this.reset();
    this.owner = this.auth.session();
    this.track.set({ api, mix, shared, url: URL.createObjectURL(bytes), bytes, playlist });
    if (seconds !== undefined) this.seek(seconds);
  }

  rememberPosition(position = this.position()) {
    const track = this.track();
    if (!track) return;
    const account = this.auth.currentUser()?.id ?? null;
    const album = this.album();
    const pending = this.seekRequest();
    const bookmark: PlaybackBookmark = { api: track.api, mix: track.mix, account,
      position: pending?.url === track.url ? pending.seconds : position, ...(album && { album }) };
    try { this.document.defaultView?.sessionStorage.setItem(bookmarkKey, JSON.stringify(bookmark)); }
    catch { /* Playback is available when browser storage is disabled. */ }
  }

  restorePosition() {
    let bookmark: PlaybackBookmark | null;
    try {
      bookmark = JSON.parse(this.document.defaultView?.sessionStorage.getItem(bookmarkKey) ?? 'null');
    } catch {
      this.clearBookmark();
      return;
    }
    if (!bookmark || this.track() || this.restoringApi()) return;
    const { api, mix, account, position } = bookmark;
    const local = typeof api === 'string' && demoAudioApi.test(api);
    const isPublic = typeof api === 'string' && publicAudioApi.test(api);
    const shared = typeof api === 'string' && sharedAudioApi.test(api);
    const viewer = this.auth.currentUser()?.id ?? null;
    if ((!local && !shared && !isPublic) || account !== viewer || (!viewer && (!isPublic ||
        this.document.location.pathname !== api.slice('/api/shared'.length))) ||
        !isBookmarkMix(mix) || !Number.isFinite(position) || position < 0) {
      this.clearBookmark();
      return;
    }
    const album = local ? bookmarkAlbum(bookmark.album, bookmark) : undefined;
    const session = this.auth.session();
    this.owner = session;
    this.restoringApi.set(api);
    const audio = api + (local ? '/versions/' + mix.versionNumber + '/audio' : '/audio/' + mix.versionNumber);
    this.resumeRequest = this.http.get(audio, { responseType: 'blob' }).subscribe({
      next: bytes => {
        if (session !== this.auth.session() || this.track()) return;
        const releaseTrack = album?.tracks[album.index];
        this.select(api, mix, !local, bytes, position, album && releaseTrack ? {
          api: album.release.api, id: releaseTrack.id, release: album.release, releaseTrack,
        } : undefined);
        if (album) this.album.set(album);
      },
      error: error => {
        this.restoringApi.set(null);
        if ([401, 403, 404].includes(error.status)) this.clearBookmark();
      },
    });
  }

  cancelRestore() {
    this.resumeRequest?.unsubscribe();
    this.restoringApi.set(null);
  }

  private clearBookmark() {
    try { this.document.defaultView?.sessionStorage.removeItem(bookmarkKey); } catch { /* Storage is optional. */ }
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

  playSet(api: string, tracks: SetTrack[]) {
    this.playQueue(api, tracks.map(mix => this.setTrack(api, mix)));
  }

  playRelease(release: PlayingRelease, tracks: ReleasePlaybackTrack[], index = 0) {
    if (tracks[index]) this.loadAlbumTrack({ release, tracks, index });
  }

  visualizeRelease(release: PlayingRelease, tracks: ReleasePlaybackTrack[], index: number) {
    const target = tracks[index];
    if (!target) return;
    const current = this.track()?.playlist;
    this.visualizeTrack('/api/demos/' + target.demoId, target.versionNumber, target.id);
    if (current?.api !== release.api || current.id !== target.id) this.playRelease(release, tracks, index);
  }

  visualizeTrack(api: string, version: number, id?: string) {
    this.visualizerRequest.set({ api, version, id });
  }

  skipAlbum(direction: -1 | 1) {
    const album = this.album();
    if (!album || this.loadingTrack()) return;
    const index = album.index + direction;
    if (album.tracks[index]) this.loadAlbumTrack({ ...album, index });
  }

  editReleaseTrack() {
    const playlist = this.track()?.playlist;
    const release = playlist?.release;
    const track = playlist?.releaseTrack;
    if (!release?.canEdit || !release.id || !track) return;
    const request = { release, track };
    const route = ['/bands', release.bandId, 'releases'];
    this.releaseTrackAction.set(request);
    if (!this.router.isActive(this.router.createUrlTree(route), {
      paths: 'exact', queryParams: 'ignored', fragment: 'ignored', matrixParams: 'ignored',
    })) {
      const clear = () => {
        if (this.releaseTrackAction() === request) this.releaseTrackAction.set(null);
      };
      void this.router.navigate(route, { queryParams: { release: release.id } })
        .then(moved => { if (!moved) clear(); }, clear);
    }
  }

  private loadAlbumTrack(album: AlbumPlayback) {
    const mix = album.tracks[album.index];
    this.playQueue(album.release.api, [{
      mix, api: '/api/demos/' + mix.demoId, shared: false,
      load: () => this.versions.getAudio(mix.demoId, mix.versionNumber),
    }], album);
  }

  private setTrack(api: string, mix: SetTrack): QueueTrack {
    const trackApi = api + '/tracks/' + mix.id;
    return {
      mix, api: trackApi, shared: true,
      load: () => this.http.get(trackApi + '/audio/' + mix.versionNumber, { responseType: 'blob' }),
    };
  }

  private playQueue(api: string, [current, ...remaining]: QueueTrack[], album?: AlbumPlayback) {
    if (!current) return;
    this.cancelRestore();
    this.cancelQueue();
    const session = this.auth.session();
    if (!session) return;
    if (session !== this.owner) this.stop();
    if (this.album()?.tracks !== album?.tracks) this.album.set(null);
    this.owner = session;
    const { mix } = current;
    this.loadingTrack.set({ api, id: mix.id, versionNumber: mix.versionNumber });
    // Keep the remaining tracks refreshable while this download is in flight.
    const queue = { api, tracks: remaining };
    if (!album) this.queue = queue;
    this.audioRequest = current.load().subscribe({
      next: bytes => {
        if (session !== this.auth.session()) return;
        this.select(current.api, mix, current.shared, bytes, undefined, {
          api, id: mix.id,
          ...(album && { release: album.release, releaseTrack: album.tracks[album.index] }),
        });
        if (album) this.album.set(album);
        else if (queue.tracks.length) this.queue = queue;
        this.play();
      },
      error: error => {
        this.queue = undefined;
        this.loadingTrack.set(null);
        this.setFailure.set({ api, status: error.status, mix, remaining: queue.tracks.map(track => track.mix) });
      },
    });
  }

  refreshSet(api: string, tracks: SetTrack[]) {
    const current = this.track();
    if (current?.api.startsWith(api + '/tracks/') && !tracks.some(t => api + '/tracks/' + t.id === current.api)) {
      this.stop(current.api);
    }
    const available = (queued: SetTrack[]) => queued.flatMap(mix => tracks.find(t => t.id === mix.id) ?? []);
    if (this.queue?.api === api) {
      this.queue.tracks = available(this.queue.tracks.map(track => track.mix)).map(mix => this.setTrack(api, mix));
    }
    const pending = this.loadingTrack();
    if (pending?.api === api) {
      const requested = tracks.find(t => t.id === pending.id);
      if (!requested) this.cancelQueue();
      else if (pending.versionNumber !== requested.versionNumber) {
        this.playQueue(api, [this.setTrack(api, requested), ...(this.queue?.tracks ?? [])]);
      }
    }
    const failed = this.setFailure();
    if (failed?.api === api) {
      this.setFailure.set(null);
      // Publication can invalidate an audio URL between the track list and the GET.
      const replacement = tracks.find(t => t.id === failed.mix.id);
      if (failed.status === 404 && replacement && replacement.versionNumber > failed.mix.versionNumber) {
        this.playSet(api, [replacement, ...available(failed.remaining)]);
      }
    }
  }

  ended(url: string) {
    if (this.track()?.url !== url || this.loadingTrack()) return;
    if (this.album()) {
      if (!this.setFailure()) this.skipAlbum(1);
    } else if (this.queue) this.playQueue(this.queue.api, this.queue.tracks);
  }

  private cancelQueue() {
    this.audioRequest?.unsubscribe();
    this.queue = undefined;
    this.loadingTrack.set(null);
    this.setFailure.set(null);
  }

  stop(api?: string) {
    const track = this.track();
    if (api && track?.api !== api && this.restoringApi() !== api) return;
    this.visualizerRequest.set(null);
    this.visualizerOpen.set(false);
    this.clearBookmark();
    this.reset();
  }

  private reset() {
    const track = this.track();
    this.cancelRestore();
    this.album.set(null);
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
    if (!track) return;
    const prefix = track.api.startsWith('/api/shared/listen/') ? '/listen/' : '/s/';
    if (track.shared && this.router.url.split(/[?#]/)[0] === prefix + track.api.split('/').pop()) return;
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
  imports: [ActionMenu, ReleaseCover, TrackVisualizer],
  host: {
    '(window:focus)': 'playback.recheck()', '(window:pageshow)': 'playback.recheck()',
    '(window:pagehide)': 'savePosition()',
    '(document:visibilitychange)': 'document.hidden ? savePosition() : playback.recheck()',
  },
  template: `
    @if (playback.track(); as track) {
      <aside [attr.aria-label]="'Audio player for ' + track.mix.title + ', version ' + track.mix.versionNumber"
        [class.playing]="playback.playing()">
        <audio #audio hidden preload="metadata" [src]="track.url"
          (loadedmetadata)="readDuration(audio); applySeek(audio)" (durationchange)="readDuration(audio)"
          (timeupdate)="updatePosition(audio)" (seeked)="updatePosition(audio)"
          (play)="updatePosition(audio)" (pause)="updatePosition(audio)" (error)="mediaError(audio)"
          (ended)="updatePosition(audio); playback.ended(audio.currentSrc)"></audio>
        @let release = track.playlist?.release;
        <div class="track" [attr.tabindex]="release?.canEdit && release?.id ? 0 : null">
          @if (release?.cover; as cover) {
            <app-release-cover [type]="release!.type" [url]="cover" />
          } @else {
            <div class="meter" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
          }
          <div class="track-label">
            <strong [title]="track.mix.title">{{ track.mix.title }}</strong>
            <span>Version {{ track.mix.versionNumber }}</span>
          </div>
          @if (release?.canEdit && release?.id) {
            @for (current of [track]; track current.url) {
              <app-action-menu [label]="current.mix.title" [contextOnly]="true">
                <button type="button" role="menuitem" tabindex="-1" (click)="playback.editReleaseTrack()">Edit track</button>
              </app-action-menu>
            }
          }
        </div>
        <div class="transport">
          @let navigation = playback.albumNavigation();
          @if (navigation) {
            <button type="button" class="skip previous" aria-label="Previous track" title="Previous track"
              [attr.aria-disabled]="!navigation.previous" (click)="playback.skipAlbum(-1)">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5h2v14H5zm14 0L8 12l11 7z"/></svg>
            </button>
          }
          <button type="button" class="play" (click)="toggle(audio)"
            [attr.aria-label]="playback.playing() ? 'Pause' : 'Play'"
            [title]="playback.playing() ? 'Pause' : 'Play'"
            [disabled]="failedSource() === track.url">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              @if (playback.playing()) { <path d="M8 5h3v14H8zm5 0h3v14h-3z"/> }
              @else { <path d="m9 5 11 7-11 7z"/> }
            </svg>
          </button>
          @if (navigation) {
            <button type="button" class="skip next" aria-label="Next track" title="Next track"
              [attr.aria-disabled]="!navigation.next" (click)="playback.skipAlbum(1)">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 5h2v14h-2zM5 5l11 7-11 7z"/></svg>
            </button>
          }
          <div class="timeline">
            <div class="scrubber" [class.seeking]="audio.seeking" [style.--played]="played() + '%'">
              <div class="seek-art" aria-hidden="true">
                @if (waveform(); as shape) {
                  <svg class="wave" viewBox="0 0 192 32" preserveAspectRatio="none"><path [attr.d]="shape"/></svg>
                  <svg class="wave played" viewBox="0 0 192 32" preserveAspectRatio="none"><path [attr.d]="shape"/></svg>
                } @else {
                  <div class="rail"><div class="played"></div></div>
                }
              </div>
              <input #seek class="seek" type="range" min="0" [max]="duration()" step="any"
                [value]="playback.position()" [disabled]="!duration() || failedSource() === track.url"
                aria-label="Playback position"
                [attr.aria-valuetext]="formatTime(playback.position()) + ' of ' + formatTime(duration())"
                (input)="seekTo(audio, seek.valueAsNumber)">
            </div>
            <div class="times" aria-hidden="true">
              <span>{{ formatTime(playback.position()) }}</span>
              <span>{{ duration() ? formatTime(duration()) : '–:––' }}</span>
            </div>
          </div>
        </div>
        <div class="actions">
          <button type="button" class="visualizer" aria-label="Track visualizer" title="Track visualizer"
            (click)="playback.visualizerOpen.set(true)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10v4m4-8v12m4-15v18m4-14v10m4-7v4"/></svg>
          </button>
          <details #settings (keydown.escape)="closeSettings(settings); settingsButton.focus()"
            (pointerenter)="hoverSettings(settings, $event)" (pointerleave)="leaveSettings(settings, $event)">
            <summary #settingsButton title="Playback settings" aria-label="Playback settings"
              (click)="pinSettings(settings, $event)">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="17" r="2"/></svg>
            </summary>
            <div class="settings">
              <label>Volume
                <input #volume type="range" min="0" max="1" step=".05" [value]="audio.volume"
                  (input)="audio.volume = volume.valueAsNumber">
              </label>
              <label>Playback speed
                <select #speed [value]="audio.playbackRate" (change)="audio.playbackRate = +speed.value">
                  <option value="0.5">0.5×</option><option value="0.75">0.75×</option>
                  <option value="1">1×</option><option value="1.25">1.25×</option>
                  <option value="1.5">1.5×</option><option value="2">2×</option>
                </select>
              </label>
            </div>
          </details>
          <button type="button" class="stop" aria-label="Stop" title="Stop" (click)="stop($event)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>
          </button>
        </div>
        <app-track-visualizer [audio]="audio" [title]="track.mix.title" [open]="playback.visualizerOpen()"
          (closed)="playback.visualizerOpen.set(false)" />
        @if (failedSource() === track.url) {
          <small role="alert">This recording couldn’t play. Tap Stop, then load it again.</small>
        } @else if (playback.setFailure(); as failure) {
          <small role="alert">Could not load “{{ failure.mix.title }}”.</small>
        }
      </aside>
    }
  `,
  styles: `
    :host { display: block }
    :host:has(aside) { height: var(--player-space) }
    aside {
      --panel: #242128;
      --accent: #ff9778;
      --quiet: #d3c7ce;
      position: fixed;
      inset: auto max(.5rem, var(--gutter)) calc(.65rem + env(safe-area-inset-bottom));
      z-index: 5;
      max-width: 62rem;
      margin-inline: auto;
      padding: .85rem 1rem;
      display: grid;
      grid-template-columns: minmax(8rem, 1fr) minmax(12rem, 2fr) auto;
      align-items: center;
      gap: .35rem clamp(.75rem, 2.5vw, 2rem);
      border: 1px solid #62525e;
      border-radius: 1.25rem;
      background: linear-gradient(110deg, #342832, var(--panel) 48%, #29252f);
      color: #fff9f4;
      color-scheme: dark;
      box-shadow: 0 .75rem 2.5rem #18101850;
      animation: arrive .22s ease-out both;
    }
    @keyframes arrive { from { opacity: 0; transform: translateY(.5rem) } }
    audio[hidden] { display: none }
    .track, .transport, .actions { display: flex; align-items: center; min-width: 0 }
    .track, .transport { gap: .8rem }
    .track-label { flex: 1; min-width: 0; line-height: 1.35 }
    .track app-release-cover { --release-cover-size: 2.75rem; flex: none }
    .track app-action-menu { position: absolute }
    strong { display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis }
    .track-label span, .times { color: var(--quiet); font-size: .75rem }
    .meter {
      flex: 0 0 2.75rem;
      height: 2.75rem;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 3px;
      border: 1px solid #79545c;
      border-radius: .8rem;
      background: linear-gradient(145deg, #623d50, #442e42);
      color: #ffb59d;
    }
    .meter i { width: 3px; height: 1.15rem; border-radius: 3px; background: currentColor; transform: scaleY(.55);
      animation: meter 1s ease-in-out infinite alternate; animation-play-state: paused }
    .meter i:nth-child(2) { animation-delay: -.6s; height: 1.55rem }
    .meter i:nth-child(3) { animation-delay: -.2s; height: 1.2rem }
    .meter i:nth-child(4) { animation-delay: -.75s; height: .85rem }
    .playing .meter i { animation-play-state: running }
    @keyframes meter { from { transform: scaleY(.35) } to { transform: scaleY(1) } }
    .play, .skip, .stop, .visualizer, summary {
      width: 2.75rem;
      min-height: 2.75rem;
      padding: 0;
      border-radius: 50%;
      display: grid;
      place-items: center;
      flex: none;
      transition: background-color .18s ease, transform .18s ease;
    }
    :is(.play, .skip, .stop, .visualizer):active:enabled, summary:active { transform: scale(.93) }
    .play { background: var(--accent); color: #271a20; box-shadow: 0 3px 15px #ff947447 }
    .play:hover:enabled { background: #ffc0a9 }
    .play svg, .skip svg { fill: currentColor; stroke: none }
    .play svg { width: 1.5rem; height: 1.5rem }
    .skip { background: transparent; color: #f2e7ed }
    .skip:hover:not([aria-disabled=true]) { background: #483c49 }
    .skip[aria-disabled=true] { opacity: .46; cursor: default }
    .transport:has(.skip) { gap: .3rem }
    .timeline { flex: 1; min-width: 0 }
    .scrubber { position: relative; height: 2rem }
    .seek-art { position: absolute; inset: 0 .375rem; pointer-events: none }
    .wave { position: absolute; width: 100%; height: 100%; fill: #978197; stroke: none }
    .rail { position: absolute; inset: calc(50% - 2px) 0 auto; height: 4px; background: #978197; border-radius: 9px }
    .played { clip-path: inset(0 calc(100% - var(--played)) 0 0) }
    .wave.played { fill: #ffac91 }
    .rail .played { height: 100%; border-radius: inherit; background: linear-gradient(90deg, #f47769, #ffbe9d) }
    @media (prefers-reduced-motion: no-preference) {
      .playing .scrubber:not(.seeking):not(:has(.seek:active)) .played { transition: clip-path .22s linear }
    }
    input.seek[type="range"] { appearance: none; position: relative; height: 100%; margin: 0; padding: 0;
      border: 0; background: transparent; cursor: pointer }
    .seek::-webkit-slider-thumb { appearance: none; width: .75rem; height: .75rem; border: 0;
      border-radius: 50%; background: #ffbfaa }
    .seek::-moz-range-thumb { width: .75rem; height: .75rem; border: 0; border-radius: 50%; background: #ffbfaa }
    .seek:disabled { visibility: hidden }
    .times { display: flex; justify-content: space-between; font-family: var(--mono); line-height: 1.15 }
    .stop, .visualizer, summary { background: transparent; color: #f2e7ed; cursor: pointer }
    .stop:hover:enabled, .visualizer:hover:enabled, summary:hover, details[open] summary { background: #483c49 }
    summary { list-style: none }
    summary::-webkit-details-marker { display: none }
    summary circle { fill: var(--panel) }
    details { position: relative }
    .settings { position: absolute; right: 0; bottom: calc(100% + 1.3rem); width: 11rem;
      padding: .75rem; background: var(--panel); border: 1px solid #62525e; border-radius: .8rem;
      box-shadow: 0 .5rem 1.5rem #14101760 }
    .settings label { font-size: .8rem }
    .settings input, .settings select { margin: .25rem 0 .65rem; padding: .3rem; background: #34303a; accent-color: var(--accent) }
    .settings select { margin-bottom: 0 }
    small[role=alert] { color: #ffad95 }
    :focus-visible { outline-color: #ff997e }
    small { grid-column: 1 / -1 }
    @media (max-width: 640px) {
      aside { grid-template-columns: minmax(0, 1fr) auto; padding: .65rem .75rem }
      .transport { grid-area: 2 / 1 / 3 / -1 }
      .actions { grid-area: 1 / 2 }
      .settings { bottom: calc(100% + .9rem) }
    }
    @media (prefers-reduced-motion: reduce) {
      aside, .meter i { animation: none }
      .play, .skip, .stop, .visualizer, summary { transition: none }
    }
    @media (forced-colors: active) {
      .seek-art { display: none }
      input.seek[type="range"] { appearance: auto }
    }
  `,
})
export class Player {
  protected readonly document = inject(DOCUMENT);
  readonly playback = inject(Playback);
  protected readonly failedSource = signal('');
  private readonly metadata = signal<{ url: string; seconds: number } | null>(null);
  protected readonly duration = computed(() => {
    const metadata = this.metadata();
    return metadata && metadata.url === this.playback.track()?.url ? metadata.seconds : 0;
  });
  protected readonly played = computed(() =>
    this.duration() ? Math.min(100, 100 * this.playback.position() / this.duration()) : 0
  );
  private readonly waveformData = signal<{ url: string; path: string } | null>(null);
  protected readonly waveform = computed(() => {
    const waveform = this.waveformData();
    return waveform && waveform.url === this.playback.track()?.url ? waveform.path : '';
  });
  private readonly audio = viewChild<ElementRef<HTMLAudioElement>>('audio');
  private readonly settings = viewChild<ElementRef<HTMLDetailsElement>>('settings');
  private hoveredSettings?: HTMLDetailsElement;
  private hoverTimer?: ReturnType<typeof setTimeout>;

  protected savePosition() {
    const audio = this.audio()?.nativeElement;
    if (audio && audio.currentSrc === this.playback.track()?.url) this.playback.rememberPosition(audio.currentTime);
  }

  protected hoverSettings(settings: HTMLDetailsElement, event: PointerEvent) {
    if (event.pointerType !== 'mouse') return;
    clearTimeout(this.hoverTimer);
    if (!settings.open) {
      this.hoveredSettings = settings;
      settings.open = true;
    }
  }

  protected leaveSettings(settings: HTMLDetailsElement, event: PointerEvent) {
    if (event.pointerType !== 'mouse' || this.hoveredSettings !== settings) return;
    clearTimeout(this.hoverTimer);
    this.hoverTimer = setTimeout(() => {
      if (!settings.contains(this.document.activeElement)) this.closeSettings(settings);
    }, 180);
  }

  protected pinSettings(settings: HTMLDetailsElement, event: MouseEvent) {
    if (this.hoveredSettings !== settings || !settings.open) return;
    clearTimeout(this.hoverTimer);
    this.hoveredSettings = undefined;
    event.preventDefault();
  }

  protected closeSettings(settings: HTMLDetailsElement) {
    clearTimeout(this.hoverTimer);
    this.hoveredSettings = undefined;
    settings.open = false;
  }

  protected formatTime(seconds: number) {
    const whole = Math.floor(seconds);
    const minutes = Math.floor(whole / 60);
    const remainder = String(whole % 60).padStart(2, '0');
    return minutes < 60 ? minutes + ':' + remainder :
      Math.floor(minutes / 60) + ':' + String(minutes % 60).padStart(2, '0') + ':' + remainder;
  }

  protected readDuration(audio: HTMLAudioElement) {
    if (audio.currentSrc === this.playback.track()?.url) {
      this.metadata.set({ url: audio.currentSrc, seconds: Number.isFinite(audio.duration) ? audio.duration : 0 });
    }
  }

  protected toggle(audio: HTMLAudioElement) {
    if (audio.paused || audio.ended) this.playAudio(audio);
    else audio.pause();
  }

  protected seekTo(audio: HTMLAudioElement, seconds: number) {
    if (audio.currentSrc !== this.playback.track()?.url || !Number.isFinite(seconds)) return;
    audio.currentTime = seconds;
    this.updatePosition(audio);
  }

  private playAudio(audio: HTMLAudioElement) {
    void audio.play().catch(() => this.mediaError(audio));
  }

  private async buildWaveform(bytes: Blob) {
    // Decoding is separate from playback and uses low-rate PCM for the preview.
    const context = new OfflineAudioContext(1, 1, 8000);
    const audio = await context.decodeAudioData(await bytes.arrayBuffer());
    const peaks = new Float32Array(64);
    for (let channel = 0; channel < audio.numberOfChannels; channel++) {
      const samples = audio.getChannelData(channel);
      for (let bar = 0; bar < peaks.length; bar++) {
        const start = Math.floor(bar * samples.length / peaks.length);
        const end = Math.floor((bar + 1) * samples.length / peaks.length);
        for (let index = start; index < end; index++) {
          peaks[bar] = Math.max(peaks[bar], Math.abs(samples[index]));
        }
      }
    }
    const peak = Math.max(...peaks);
    return Array.from(peaks, (value, bar) => {
      const height = peak ? Math.round(2 + 28 * value / peak) : 2;
      return 'M' + bar * 3 + ' ' + (16 - height / 2) + 'h2v' + height + 'h-2Z';
    }).join('');
  }

  protected stop(event: MouseEvent) {
    const hadFocus = this.document.activeElement === event.currentTarget;
    this.playback.stop();
    if (hadFocus) this.document.getElementById('page-content')?.focus();
  }

  protected mediaError(audio: HTMLAudioElement) {
    if (audio.error && audio.currentSrc === this.playback.track()?.url) {
      this.playback.playing.set(false);
      this.failedSource.set(audio.currentSrc);
    }
  }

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
    const renderer = inject(Renderer2);
    effect(cleanup => {
      const settings = this.settings()?.nativeElement;
      if (!settings) return;
      const unlisten = renderer.listen(this.document, 'click', (event: MouseEvent) => {
        if (settings.open && !event.composedPath().includes(settings)) this.closeSettings(settings);
      }, { capture: true });
      cleanup(() => {
        this.closeSettings(settings);
        unlisten();
      });
    });
    effect(cleanup => {
      const track = this.playback.track();
      const duration = this.duration();
      this.waveformData.set(null);
      // Keep long recordings playable without decoding the entire file a second time.
      if (!track || !duration || duration > 15 * 60 || track.bytes.size > 32 * 1024 * 1024) return;
      let active = true;
      cleanup(() => { active = false; });
      void this.buildWaveform(track.bytes).then(path => {
        if (active) this.waveformData.set({ url: track.url, path });
      }).catch(() => { /* Keep the regular seek bar if waveform decoding is unavailable. */ });
    });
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
        this.playAudio(audio);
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
