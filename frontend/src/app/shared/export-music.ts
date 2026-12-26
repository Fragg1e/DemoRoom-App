import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, ElementRef, effect, inject, signal, viewChild } from '@angular/core';
import { firstValueFrom, Subject, takeUntil } from 'rxjs';
import { AuthService } from '../services/auth';
import { VersionService } from '../services/version';
import { buildMusicExport, MusicExport, needsZip } from './music-export';

@Component({
  selector: 'app-export-music',
  templateUrl: './export-music.html',
  styles: `
    :host { display: contents }
    [hidden] { display: none }
    input { min-width: 0 }
    dialog { width: min(30rem, 92vw); max-height: 88dvh; color: var(--text); overflow-wrap: anywhere }
    dialog::backdrop { background: #08091499 }
    h2, p { margin: 0 }
    form { display: grid; grid-template-columns: minmax(0, 1fr); gap: .85rem }
    header { display: flex; justify-content: space-between; align-items: center; gap: .5rem }
    details { border-top: 1px solid var(--border); padding-top: .75rem }
    summary { cursor: pointer; min-height: 2rem }
    ol { margin: .5rem 0; padding-left: 1.4rem }
    li + li { margin-top: .5rem }
  `,
})
export class ExportMusic {
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly versions = inject(VersionService);
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private job?: Subject<void>;
  private session: string | null = null;
  readonly item = signal<MusicExport | null>(null);
  readonly progress = signal('');
  readonly error = signal('');
  readonly ready = signal<{ url: string; name: string } | null>(null);
  readonly needsZip = needsZip;

  constructor() {
    effect(() => {
      if (this.auth.token() !== this.session && this.item()) this.close();
    });
    inject(DestroyRef).onDestroy(() => this.reset());
  }

  open(item: MusicExport) {
    this.reset();
    this.session = this.auth.token();
    this.item.set(item);
    this.dialog().nativeElement.showModal();
  }

  close() {
    this.dialog().nativeElement.close();
    this.reset();
  }

  private reset() {
    this.job?.next();
    this.job = undefined;
    const file = this.ready();
    if (file) URL.revokeObjectURL(file.url);
    this.ready.set(null);
    this.item.set(null);
    this.progress.set('');
    this.error.set('');
  }

  async prepare(item: MusicExport, artist: string, artwork?: File) {
    if (this.progress() || this.ready()) return;
    if (artwork && (artwork.size > 8 * 1024 * 1024 || !['image/jpeg', 'image/png'].includes(artwork.type))) {
      this.error.set('Choose a JPEG or PNG up to 8 MB.');
      return;
    }
    const job = this.job = new Subject<void>();
    const check = () => {
      if (this.job !== job || this.auth.token() !== this.session) throw new Error('Export cancelled');
    };
    this.error.set('');
    this.progress.set('Preparing export…');
    try {
      const cover = item.coverUrl
        ? await firstValueFrom(this.http.get(item.coverUrl, { responseType: 'arraybuffer' }).pipe(takeUntil(job)))
        : await artwork?.arrayBuffer();
      const file = await buildMusicExport({ ...item, artist: artist.trim() }, cover, async (track, index) => {
        check();
        this.progress.set('Preparing track ' + (index + 1) + ' of ' + item.tracks.length + '…');
        const audio = await firstValueFrom(this.versions.downloadOriginal(track.demoId, track.version).pipe(takeUntil(job)));
        return audio.arrayBuffer();
      });
      check();
      this.ready.set({ name: file.name, url: URL.createObjectURL(file.blob) });
    } catch (error) {
      if (this.job !== job) return;
      this.error.set(error instanceof HttpErrorResponse && error.status === 409
        ? 'This release changed. Reload Releases before exporting.'
        : 'Export failed. Check your membership, artwork and selected mixes, then try again.');
    } finally {
      if (this.job === job) this.progress.set('');
    }
  }
}
