import { DestroyRef, Injectable, effect, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom, Subject, takeUntil } from 'rxjs';
import { AuthService } from './auth';
import { DemoService } from './demo';
import { VersionService } from './version';
import { buildMusicExport, filename } from '../shared/music-export';

type Picker = (options: {
  suggestedName: string;
  types: { description: string; accept: Record<string, string[]> }[];
  excludeAcceptAllOption: boolean;
}) => Promise<FileSystemFileHandle>;

interface Target {
  token: number;
  handle: FileSystemFileHandle;
  artist: string;
  stamp: number;
  size: number;
  version?: number;
  title?: string;
  cancel: Subject<void>;
}

@Injectable({ providedIn: 'root' })
export class MusicSync {
  private readonly auth = inject(AuthService);
  private readonly demos = inject(DemoService);
  private readonly versions = inject(VersionService);
  private readonly targets = new Map<string, Target>();
  private timer?: number;
  private running = false;
  private again = false;
  private readonly picker = (window as Window & { showSaveFilePicker?: Picker }).showSaveFilePicker;
  readonly supported = !!this.picker;
  readonly status = signal<Record<string, string>>({});
  readonly choosing = signal(false);

  constructor() {
    effect(() => {
      const token = this.auth.session();
      for (const [id, target] of this.targets) {
        if (target.token !== token) this.stop(id);
      }
    });
    inject(DestroyRef).onDestroy(() => {
      for (const id of this.targets.keys()) this.stop(id);
    });
  }

  active(id: string) {
    this.status();
    return this.targets.has(id);
  }

  private message(id: string, text: string) {
    this.status.update(state => ({ ...state, [id]: text }));
  }

  async start(id: string, title: string, artist: string) {
    const token = this.auth.session();
    if (!token || !this.picker || this.choosing() || this.targets.has(id)) return;
    this.choosing.set(true);
    try {
      const handle = await this.picker.call(window, {
        suggestedName: filename(title) + '.mp3',
        types: [{ description: 'MP3 recording', accept: { 'audio/mpeg': ['.mp3'] } }],
        excludeAcceptAllOption: true,
      });
      if (!/\.mp3$/i.test(handle.name)) throw new Error('Expected MP3');
      for (const other of this.targets.values()) {
        if (await handle.isSameEntry(other.handle)) {
          this.message(id, 'Another demo uses this file. Choose a different MP3.');
          return;
        }
      }
      const file = await handle.getFile();
      if (token !== this.auth.session()) return;
      this.targets.set(id, { token, handle, artist: artist.trim(), stamp: file.lastModified,
        size: file.size, cancel: new Subject<void>() });
      this.message(id, 'Checking the latest mix…');
      this.timer ??= window.setInterval(() => this.refresh(), 30000);
      void this.refresh();
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        this.message(id, 'Could not connect. Choose a writable MP3 file.');
      }
    } finally {
      this.choosing.set(false);
    }
  }

  stop(id: string, reason = 'Sync stopped. The local MP3 stays on this device.') {
    this.targets.get(id)?.cancel.next();
    this.targets.delete(id);
    this.message(id, reason);
    if (!this.targets.size) {
      window.clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  // Coalesce uploads during a download, then read the current versions again.
  async refresh() {
    if (!this.targets.size) return;
    if (this.running) { this.again = true; return; }
    this.running = true;
    const batch = [...this.targets];
    try {
      const demos = new Map<string, { title: string; currentVersionNumber?: number | null }>();
      for (let i = 0; i < batch.length; i += 100) {
        const ids = batch.slice(i, i + 100).filter(([id, target]) => this.current(id, target)).map(([id]) => id);
        if (!ids.length) continue;
        const rows = await firstValueFrom(this.demos.syncStatus(ids));
        for (const row of rows) demos.set(row._id, row);
      }
      for (const [id, target] of batch) {
        if (!this.current(id, target)) continue;
        const demo = demos.get(id);
        if (!demo?.currentVersionNumber) {
          this.stop(id, 'Sync stopped. This recording is unavailable.');
          continue;
        }
        try {
          if (target.version !== demo.currentVersionNumber || target.title !== demo.title) {
            await this.write(id, target, demo.title, demo.currentVersionNumber);
          } else if (!await this.unchanged(id, target)) {
            continue;
          }
          if (this.current(id, target)) this.message(id, 'Mix ' + target.version + ' synced to ' + target.handle.name);
        } catch (error) {
          if (!this.current(id, target)) continue;
          if (error instanceof HttpErrorResponse && [401, 403, 404].includes(error.status)) {
            this.stop(id, 'Sync stopped. Check your access to this demo.');
          } else {
            this.message(id, 'Update failed. Check the file and connection. Retrying in 30 seconds.');
          }
        }
      }
    } catch {
      for (const [id, target] of batch) {
        if (this.current(id, target)) this.message(id, 'Could not check for mixes. Retrying in 30 seconds.');
      }
    } finally {
      this.running = false;
      if (this.again) {
        this.again = false;
        void this.refresh();
      }
    }
  }

  private current(id: string, target: Target) {
    return this.targets.get(id) === target && target.token === this.auth.session();
  }

  private async unchanged(id: string, target: Target) {
    const file = await target.handle.getFile();
    if (!this.current(id, target)) return false;
    if (file.lastModified === target.stamp && file.size === target.size) return true;
    this.stop(id, 'Sync stopped because the local file changed. Choose a file again.');
    return false;
  }

  private async write(id: string, target: Target, title: string, version: number) {
    this.message(id, 'Syncing mix ' + version + '…');
    const { blob } = await buildMusicExport({
      title, artist: target.artist, type: 'Demo', tracks: [{ title, demoId: id, version }],
    }, undefined, async () => {
      const mp3 = await firstValueFrom(this.versions.downloadOriginal(id, version).pipe(takeUntil(target.cancel)));
      return mp3.arrayBuffer();
    });
    if (!this.current(id, target)) return;
    const options = { keepExistingData: false, mode: 'exclusive' };
    const stream = await target.handle.createWritable(options);
    let committed = false;
    try {
      await stream.write(blob);
      if (!await this.unchanged(id, target) || !this.current(id, target)) return;
      await stream.close();
      committed = true;
    } finally {
      if (!committed) await stream.abort().catch(() => {});
    }
    const saved = await target.handle.getFile();
    target.stamp = saved.lastModified;
    target.size = saved.size;
    target.version = version;
    target.title = title;
  }
}
