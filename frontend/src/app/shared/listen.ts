import { DatePipe } from '@angular/common';
import { Component, DestroyRef, HostListener, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { firstValueFrom, type Observable } from 'rxjs';
import { type ListeningState, type Mix, type Reaction, reactions, SharingService } from './sharing-service';

@Component({
  selector: 'app-listen',
  imports: [DatePipe, FormsModule],
  templateUrl: './listen.html',
  styles: ['audio { display: block; width: 100%; margin-block: 1rem; } .actions { display: flex; flex-wrap: wrap; gap: .5rem; } button[aria-pressed=true] { outline: 2px solid currentColor; outline-offset: 2px; }'],
})
export class Listen {
  private readonly sharing = inject(SharingService);
  private readonly destroy = inject(DestroyRef);
  private token = '';
  private navigation = 0;
  protected readonly state = signal<ListeningState | null>(null);
  protected readonly current = signal<Mix | null>(null);
  protected readonly audio = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly unavailable = signal(false);
  protected readonly message = signal('');
  protected readonly reactions = reactions;
  protected draft = '';

  constructor() {
    this.destroy.onDestroy(() => {
      this.navigation++;
      this.clearAudio();
    });
    inject(ActivatedRoute).paramMap.pipe(takeUntilDestroyed()).subscribe(params => {
      this.navigation++;
      this.token = params.get('token') ?? '';
      this.clearAudio();
      this.current.set(null);
      this.state.set(null);
      this.draft = '';
      this.busy.set(false);
      void this.refresh();
    });
  }

  @HostListener('window:focus')
  protected refresh() {
    return this.run(async navigation => {
      const result = await this.read(this.sharing.listen(this.token));
      if (navigation !== this.navigation) return;
      this.state.set(result);
      if (result.state !== 'approved') {
        this.current.set(null);
        this.clearAudio();
      } else if (!this.current()) {
        this.current.set(result.version);
      }
    });
  }

  protected requestAccess() {
    return this.run(async navigation => {
      await this.read(this.sharing.requestAccess(this.token));
      if (navigation !== this.navigation) return;
      const result = await this.read(this.sharing.listen(this.token));
      if (navigation === this.navigation) {
        this.state.set(result);
        if (result.state === 'approved') this.current.set(result.version);
      }
    });
  }

  protected play(version: Mix) {
    return this.run(async navigation => {
      const file = await this.read(this.sharing.audio(this.token, version.id));
      if (navigation !== this.navigation) return;
      this.clearAudio();
      this.current.set(version);
      this.audio.set(URL.createObjectURL(file));
    }, true).then(status => {
      if (status === 404) void this.refresh();
    });
  }

  protected post() {
    const version = this.current();
    const state = this.state();
    const text = this.draft.trim();
    if (!text || state?.state !== 'approved' || state.version.id !== version?.id) return;
    return this.run(async navigation => {
      const comments = await this.read(this.sharing.postComment(this.token, version.id, text));
      if (navigation !== this.navigation) return;
      this.state.set({ ...state, comments });
      this.draft = '';
    }).then(status => {
      if (status === 409) void this.refresh();
    });
  }

  protected react(reaction: Reaction) {
    const state = this.state();
    if (state?.state !== 'approved') return;
    return this.run(async navigation => {
      const summary = await this.read(this.sharing.react(this.token, state.reactions.mine === reaction ? null : reaction));
      if (navigation === this.navigation) this.state.set({ ...state, reactions: summary });
    });
  }

  private read<T>(request: Observable<T>) {
    return firstValueFrom(request.pipe(takeUntilDestroyed(this.destroy)));
  }

  private async run(action: (navigation: number) => Promise<void>, preservePlayer = false): Promise<number | undefined> {
    if (this.busy()) return undefined;
    const navigation = this.navigation;
    this.busy.set(true);
    this.unavailable.set(false);
    this.message.set('');
    try {
      await action(navigation);
      return undefined;
    } catch (error) {
      if (navigation !== this.navigation) return undefined;
      const status = (error as { status?: number }).status;
      if (status === 404 && !preservePlayer) {
        this.unavailable.set(true);
        this.state.set(null);
        this.current.set(null);
        this.clearAudio();
      } else {
        this.message.set(status === 409 ? 'The current mix changed. Your draft is still here.' : 'Could not complete the request. Try again.');
      }
      return status;
    } finally {
      if (navigation === this.navigation) this.busy.set(false);
    }
  }

  private clearAudio() {
    const source = this.audio();
    if (source) URL.revokeObjectURL(source);
    this.audio.set(null);
  }
}
