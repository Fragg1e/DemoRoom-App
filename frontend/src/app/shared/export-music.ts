import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, ElementRef, effect, inject, signal, viewChild } from '@angular/core';
import { firstValueFrom, Subject, takeUntil } from 'rxjs';
import { AuthService } from '../services/auth';
import { VersionService } from '../services/version';
import { buildMusicExport, musicFiles, MusicExport, MusicTrack, needsZip } from './music-export';
import { chooseMusicFolder, MusicDestination, savedMusicFolder, supportsMusicFolders, writeMusicFile } from './music-folders';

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
    .folder-actions { display: flex; flex-wrap: wrap; gap: .45rem }
  `,
})
export class ExportMusic {
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly versions = inject(VersionService);
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private job?: Subject<void>;
  private session: number | null = null;
  readonly item = signal<MusicExport | null>(null);
  readonly progress = signal('');
  readonly error = signal('');
  readonly ready = signal<{ url: string; name: string } | null>(null);
  readonly needsZip = needsZip;
  protected readonly supportsMusicFolders = supportsMusicFolders;
  protected readonly directStatus = signal('');
  protected readonly folderNames = signal<Partial<Record<MusicDestination, string>>>({});
  private readonly folders = new Map<MusicDestination, NonNullable<Awaited<ReturnType<typeof savedMusicFolder>>>>();
  protected readonly foldersLoading = signal(false);

  constructor() {
    effect(() => {
      if (this.auth.session() !== this.session && this.item()) this.close();
    });
    inject(DestroyRef).onDestroy(() => this.reset());
  }

  open(item: MusicExport) {
    this.reset();
    this.session = this.auth.session();
    this.item.set(item);
    this.dialog().nativeElement.showModal();
    const account = this.auth.currentUser()?.id;
    if (account && this.supportsMusicFolders) {
      this.foldersLoading.set(true);
      void Promise.all((['apple', 'spotify'] as const).map(async destination => {
        const handle = await savedMusicFolder(account, destination);
        if (handle && this.item() === item && this.auth.session() === this.session) this.storeFolder(destination, handle);
      })).finally(() => { if (this.item() === item) this.foldersLoading.set(false); });
    }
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
    this.directStatus.set('');
    this.folderNames.set({});
    this.folders.clear();
    this.foldersLoading.set(false);
  }

  private storeFolder(destination: MusicDestination, handle: NonNullable<Awaited<ReturnType<typeof savedMusicFolder>>>) {
    this.folders.set(destination, handle);
    this.folderNames.update(names => ({ ...names, [destination]: handle.name }));
  }

  async prepare(item: MusicExport, artist: string, artwork?: File, destination?: MusicDestination, changeFolder = false) {
    if (this.progress() || this.ready()) return;
    if (artwork && (artwork.size > 8 * 1024 * 1024 || !['image/jpeg', 'image/png'].includes(artwork.type))) {
      this.error.set('Choose a JPEG or PNG up to 8 MB.');
      return;
    }
    const job = this.job = new Subject<void>();
    const check = () => {
      if (this.job !== job || this.auth.session() !== this.session) throw new Error('Export cancelled');
    };
    this.error.set('');
    this.directStatus.set('');
    this.progress.set('Preparing export…');
    let written = 0;
    try {
      const account = this.auth.currentUser()?.id;
      const folder = destination && account
        ? await chooseMusicFolder(account, destination, changeFolder ? undefined : this.folders.get(destination))
        : undefined;
      check();
      if (destination && folder) this.storeFolder(destination, folder);
      const cover = item.coverUrl
        ? await firstValueFrom(this.http.get(item.coverUrl, { responseType: 'arraybuffer' }).pipe(takeUntil(job)))
        : await artwork?.arrayBuffer();
      const load = async (track: MusicTrack, index: number) => {
        check();
        this.progress.set('Preparing track ' + (index + 1) + ' of ' + item.tracks.length + '…');
        const audio = await firstValueFrom(this.versions.downloadOriginal(track.demoId, track.version).pipe(takeUntil(job)));
        return audio.arrayBuffer();
      };
      const details = { ...item, artist: artist.trim() };
      if (folder && destination) {
        const files = [];
        for await (const file of musicFiles(details, cover, load)) files.push(file);
        for (const file of files) {
          this.progress.set('Saving track ' + (written + 1) + ' of ' + files.length + '…');
          await writeMusicFile(folder, file.name, file.input, check);
          written++;
        }
        check();
        this.directStatus.set('Saved ' + written + (written === 1 ? ' track' : ' tracks') + ' to ' + folder.name + '.');
      } else {
        const file = await buildMusicExport(details, cover, load);
        check();
        this.ready.set({ name: file.name, url: URL.createObjectURL(file.blob) });
      }
    } catch (error) {
      if (this.job !== job) return;
      if (error instanceof DOMException && error.name === 'AbortError' && !written) return;
      this.error.set(written ? 'Saved ' + written + ' of ' + item.tracks.length + ' tracks before the export stopped.'
        : error instanceof HttpErrorResponse && error.status === 409
        ? 'This release changed. Reload Releases before exporting.'
        : destination === 'apple' && error instanceof DOMException && error.name === 'NotFoundError'
          ? 'Choose your Apple Music folder or its Automatically Add to Apple Music folder.'
          : 'Export failed. Check your folder access, membership and selected mixes, then try again.');
    } finally {
      if (this.job === job) this.progress.set('');
    }
  }
}
