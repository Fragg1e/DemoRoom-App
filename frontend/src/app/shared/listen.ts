import { Feedback } from './feedback';
import { DatePipe } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { Subscription } from 'rxjs';
import { AuthService } from '../services/auth';

interface Mix {
  title: string;
  versionNumber: number;
  createdAt: string;
}

@Component({
  selector: 'app-listen',
  imports: [DatePipe, Feedback],
  templateUrl: './listen.html',
  host: { '(window:focus)': 'refresh()', '(window:pageshow)': 'refresh()' },
  styles: `
    main { max-width: 46rem; margin: auto; display: grid; gap: 1rem }
    h1 { font-size: clamp(2rem, 5vw, 3rem); margin: .65rem 0 }
    .jacket p { margin: 0 }
    .label { font: bold .8rem var(--mono); letter-spacing: .12em; color: #ff997e }
    code { display: block; font-size: 1rem; user-select: all }
    button { margin-top: .75rem }
  `,
})
export class Listen {
  private readonly http = inject(HttpClient);
  private readonly params = toSignal(inject(ActivatedRoute).paramMap, { requireSync: true });
  readonly user = inject(AuthService).currentUser;
  readonly access = signal<'checking' | 'request' | 'pending' | 'unavailable' | 'approved'>('checking');
  readonly mix = signal<Mix | null>(null);
  readonly newer = signal<Mix | null>(null);
  readonly source = signal<string | null>(null);
  readonly loadingVersion = signal<number | null>(null);
  readonly busy = signal(false);
  readonly failed = signal(false);
  protected api = '';
  private request?: Subscription;
  private audio?: Subscription;

  constructor() {
    effect(onCleanup => {
      const token = this.params().get('token');
      if (!this.user()) return;
      if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
        this.access.set('unavailable');
        return;
      }
      this.api = 'http://localhost:3000/api/shared/' + token;
      untracked(() => this.refresh());
      onCleanup(() => {
        this.api = '';
        this.request?.unsubscribe();
        this.clearPlayer();
        this.failed.set(false);
        this.access.set('checking');
      });
    });
  }

  refresh(staleVersion?: number): void {
    if (!this.api || !this.user() || this.busy()) return;
    this.failed.set(false);
    this.busy.set(true);
    this.request = this.http.get<Mix>(this.api).subscribe({
      next: current => {
        this.busy.set(false);
        this.access.set('approved');
        const displayed = this.mix();
        if (this.source() && displayed && displayed.versionNumber !== current.versionNumber) {
          this.newer.set(current);
          return;
        }
        this.mix.set(current);
        if (this.loadingVersion() === current.versionNumber) return;
        if (staleVersion === current.versionNumber) this.failed.set(true);
        else if (!this.source()) this.load(current);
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

  load(next: Mix): void {
    this.audio?.unsubscribe();
    this.loadingVersion.set(next.versionNumber);
    this.failed.set(false);
    this.audio = this.http.get(this.api + '/audio/' + next.versionNumber, {responseType: 'blob'}).subscribe({
      next: bytes => {
        this.loadingVersion.set(null);
        this.revoke();
        this.mix.set(next);
        if (this.newer()?.versionNumber === next.versionNumber) this.newer.set(null);
        this.source.set(URL.createObjectURL(bytes));
      },
      error: (error: HttpErrorResponse) => {
        this.loadingVersion.set(null);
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
      this.access.set(error.status === 403 ? (error.error?.pending ? 'pending' : 'request') : 'unavailable');
    } else {
      this.failed.set(true);
    }
  }

  private clearPlayer(): void {
    this.audio?.unsubscribe();
    this.loadingVersion.set(null);
    this.revoke();
    this.mix.set(null);
    this.newer.set(null);
    this.busy.set(false);
  }

  private revoke(): void {
    const url = this.source();
    if (url) URL.revokeObjectURL(url);
    this.source.set(null);
  }
}
