import { Feedback } from './feedback';
import { DatePipe, DOCUMENT } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { Subscription } from 'rxjs';
import { AuthService } from '../services/auth';

import { Playback, Mix } from '../player';
import { desktopDemoLink } from './desktop-link';

@Component({
  selector: 'app-listen',
  imports: [DatePipe, Feedback],
  templateUrl: './listen.html',
  host: {
    '(window:focus)': 'refresh()', '(window:pageshow)': 'refresh()',
    '(document:visibilitychange)': '!document.hidden && refresh()',
  },
  styles: `
    main { max-width: 44rem; grid-template-columns: minmax(0,1fr); margin: auto; display: grid; gap: 1rem }
    h1 { font-size: clamp(2.25rem, 7vw, 4rem); margin: .65rem 0 }
    .jacket p { margin: 0 }
    .label { font: bold .8rem var(--mono); letter-spacing: .12em; color: #ff997e }
    code { display: block; font-size: 1rem; user-select: all }
    .card button { margin-top: .75rem }
    .jacket .muted { font: .9rem/1.5 var(--mono) }
    .ready { position: absolute; clip-path: inset(50%); width: 1px; height: 1px; overflow: hidden }
    .update { display: flex; gap: .5rem; align-items: center; justify-content: space-between;
      background: color-mix(in srgb, var(--action) 19%, var(--background)); padding: .6rem; border-radius: .6rem }
    .update p { margin: 0; font-weight: 750 }
    .update button { flex-shrink: 0; padding-inline: .65rem }
    @media (max-width: 30rem) {
      .update { font-size: .875rem }
      .jacket { padding-left: 1rem }
    }
  `,
})
export class Listen {
  protected readonly listenOnly = inject(ActivatedRoute).snapshot.data['listenOnly'] === true;
  protected readonly document = inject(DOCUMENT);
  private readonly http = inject(HttpClient);
  private readonly params = toSignal(inject(ActivatedRoute).paramMap, { requireSync: true });
  protected readonly desktopLink = computed(() => desktopDemoLink(
    this.document.location.origin, (this.listenOnly ? '/listen/' : '/s/') + this.params().get('token')
  ));
  readonly user = inject(AuthService).currentUser;
  readonly access = signal<'checking' | 'request' | 'pending' | 'unavailable' | 'approved'>('checking');
  readonly mix = signal<Mix | null>(null);
  readonly newer = signal<Mix | null>(null);
  readonly hasListened = signal(false);
  readonly playback = inject(Playback);
  source() {
    const track = this.playback.track();
    return track?.api === this.api ? track.url : null;
  }
  readonly loadingVersion = signal<number | null>(null);
  readonly busy = signal(false);
  readonly failed = signal(false);
  protected api = '';
  private request?: Subscription;
  private audio?: Subscription;
  private audioFailed = false;

  constructor() {
    let restoring: string | null = null;
    effect(() => {
      const pending = this.playback.restoringApi();
      const finished = restoring && pending !== restoring ? restoring : null;
      restoring = pending;
      if (finished && finished === this.api) untracked(() => {
        const mix = this.mix();
        if (mix && this.access() === 'approved' && !this.playback.track() && !this.audioFailed && this.loadingVersion() === null) {
          this.load(mix);
        }
      });
    });
    effect(onCleanup => {
      const token = this.params().get('token');
      if (!this.listenOnly && !this.user()) return;
      if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
        this.access.set('unavailable');
        return;
      }
      this.api = (this.listenOnly ? '/api/shared/listen/' : '/api/shared/') + token;
      untracked(() => this.refresh());
      onCleanup(() => {
        this.api = '';
        this.request?.unsubscribe();
        this.clearPlayer(false);
        this.failed.set(false);
        this.access.set('checking');
      });
    });
  }

  refresh(staleVersion?: number, explicitRetry = false): void {
    if (!this.api || (!this.listenOnly && !this.user()) || this.busy()) return;
    const retryAudio = explicitRetry && this.audioFailed;
    const retry = this.failed() || staleVersion !== undefined;
    this.failed.set(false);
    this.busy.set(true);
    this.request = this.http.get<Mix>(this.api).subscribe({
      next: current => {
        this.busy.set(false);
        this.access.set('approved');
        const active = this.playback.track();
        const displayed = active?.api === this.api ? active.mix : this.mix();
        if (this.source()) this.hasListened.set(true);
        if (this.hasListened() && displayed && displayed.versionNumber !== current.versionNumber) {
          this.mix.set(displayed);
          this.newer.set(current);
          if (retryAudio) this.load(current);
          return;
        }
        this.newer.set(null);
        this.mix.set(current);
        if (!explicitRetry && this.playback.restoringApi() === this.api) return;
        if (this.loadingVersion() === current.versionNumber) return;
        if (staleVersion === current.versionNumber) this.failed.set(true);
        else if (retryAudio || (!active && (!displayed || retry || this.loadingVersion() !== null))) this.load(current);
      },
      error: error => this.handleError(error),
    });
  }

  requestAccess(): void {
    if (this.busy() || !this.api || this.access() !== 'request') return;
    this.busy.set(true);
    this.failed.set(false);
    this.request = this.http.post(this.api + '/request', {}).subscribe({
      next: () => {
        this.busy.set(false);
        this.access.set('pending');
      },
      error: error => this.handleError(error),
    });
  }

  jump(seconds: number) {
    const mix = this.mix();
    if (!mix) return;
    if (this.playback.matches(this.api, mix.versionNumber)) this.playback.seek(seconds);
    else this.load(mix, seconds);
  }

  load(next: Mix, seconds?: number, play = false): void {
    this.playback.cancelRestore();
    this.audioFailed = false;
    this.audio?.unsubscribe();
    this.loadingVersion.set(next.versionNumber);
    this.failed.set(false);
    const previous = this.playback.track();
    this.audio = this.http.get(this.api + '/audio/' + next.versionNumber, {responseType: 'blob'}).subscribe({
      next: bytes => {
        this.loadingVersion.set(null);
        if (previous !== this.playback.track()) return;
        this.hasListened.set(true);
        this.mix.set(next);
        if (this.newer()?.versionNumber === next.versionNumber) this.newer.set(null);
        this.playback.select(this.api, next, true, bytes, seconds);
        if (play) this.playback.play();
      },
      error: (error: HttpErrorResponse) => {
        this.loadingVersion.set(null);
        this.audioFailed = true;
        if (error.status === 403) {
          // Blob requests hide the JSON pending flag. Check access again without the player.
          this.request?.unsubscribe();
          this.clearPlayer();
          this.access.set('checking');
          this.refresh(next.versionNumber);
        } else if (error.status === 404) {
          // A new publication can invalidate the audio URL between the two GETs.
          this.request?.unsubscribe();
          this.busy.set(false);
          this.refresh(next.versionNumber);
        } else {
          this.handleError(error, true);
        }
      },
    });
  }

  protected handleError(error: HttpErrorResponse, fromAudio = false): void {
    if (!fromAudio) this.busy.set(false);
    if ([401, 403, 404].includes(error.status)) {
      this.request?.unsubscribe();
      this.clearPlayer();
      this.access.set(!this.listenOnly && error.status === 403 ? (error.error?.pending ? 'pending' : 'request') : 'unavailable');
    } else {
      this.failed.set(true);
    }
  }

  private clearPlayer(stop = true): void {
    this.audioFailed = false;
    this.audio?.unsubscribe();
    this.loadingVersion.set(null);
    if (stop) this.playback.stop(this.api);
    this.hasListened.set(false);
    this.mix.set(null);
    this.newer.set(null);
    this.busy.set(false);
  }
}
