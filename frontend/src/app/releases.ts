import { ActionMenu } from './shared/action-menu';
import { ExportMusic } from './shared/export-music';
import { NgTemplateOutlet } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { afterNextRender, Component, Injector, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { catchError, EMPTY, Subscription, switchMap } from 'rxjs';

interface Track { title: string; demoId?: string; versionId?: string }
interface Crop { x: number; y: number; zoom: number }
interface DemoChoice {
  partial?: boolean;
  loading?: boolean;
  failed?: boolean;
  _id: string;
  title: string;
  currentVersionId: string | null;
  versions: { _id: string; versionNumber: number; durationSeconds?: number }[];
}
interface Release {
  _id: string;
  type: 'Single' | 'EP' | 'Album';
  title: string;
  artist: string;
  releaseDate: string;
  revision: number;
  tracks: Track[];
  crop: Crop | null;
  canEdit: boolean;
}
interface Catalogue { name: string; personal: boolean; releases: Release[]; demos: DemoChoice[] }

const centered: Crop = { x: .5, y: .5, zoom: 1 };

import { DOCUMENT } from '@angular/common';

@Component({
  imports: [ActionMenu, RouterLink, FormsModule, NgTemplateOutlet, ExportMusic],
  templateUrl: './releases.html',
  styleUrl: './releases.css',
})
export class Releases {
  private http = inject(HttpClient);
  private destroyRef = inject(DestroyRef);
  private writing?: Subscription;
  private readingCover?: Subscription;
  private untilDestroyed = takeUntilDestroyed<Release>();
  private artwork?: File;
  private cropChanged = false;
  private dragging: number | null = null;
  bandId = '';
  catalogue = signal<Catalogue | null>(null);
  draft = signal<Release | null>(null);
  saving = signal(false);
  error = signal('');
  conflict = signal(false);
  coverError = signal('');
  coverUrl = signal('');
  coverSize = signal<{ width: number; height: number } | null>(null);
  selectedDemo = '';
  previewOpen = signal(false);
  previewService = signal<'spotify' | 'apple'>('spotify');
  previewSize = signal<'phone' | 'desktop'>('phone');
  brokenCover = signal(false);

  private get url() {
    return '/api/bands/' + this.bandId + '/releases';
  }

  constructor() {
    this.destroyRef.onDestroy(() => this.clearCover());
    inject(ActivatedRoute).paramMap.pipe(
      switchMap(params => {
        this.writing?.unsubscribe();
        this.saving.set(false);
        this.close();
        this.catalogue.set(null);
        this.bandId = params.get('id')!;
        return this.http.get<Catalogue>(this.url + '?mixes=selected').pipe(catchError(() => {
          this.error.set('Could not open releases. Check your membership and try again.');
          return EMPTY;
        }));
      }),
      takeUntilDestroyed(),
    ).subscribe(data => this.catalogue.set({ ...data, demos: data.demos ?? [] }));
  }

  private readonly injector = inject(Injector);
  private readonly doc = inject(DOCUMENT);

  openCover(row: Release) {
    this.open(row);
    afterNextRender(() => this.doc.getElementById('release-cover-input')?.focus(), { injector: this.injector });
  }

  chooseMix(index: number) {
    const select = this.doc.getElementById('release-mix-' + index) as HTMLSelectElement | null;
    select?.focus();
    try { select?.showPicker?.(); } catch { /* The focused select remains available via the keyboard. */ }
  }

  confirmRemoveTrack(index: number) {
    if (window.confirm('Remove this track from the draft tracklist?')) this.removeTrack(index);
  }

  open(row?: Release) {
    this.close();
    this.draft.set(row ? {
      ...row, tracks: (row.tracks ?? []).map(track => ({ ...track })), crop: row.crop ? { ...row.crop } : null,
    } : {
      _id: '', title: '', artist: '', type: 'Single', releaseDate: '', revision: 0, canEdit: true, tracks: [], crop: null,
    });
    if (row?.crop) {
      const url = this.url + '/' + row._id + '/cover' + (row.canEdit ? '/source' : '');
      this.readingCover = this.http.get(url, { responseType: 'blob' }).subscribe({
        next: blob => this.showCover(blob),
        error: () => this.coverError.set('Could not load the saved cover.'),
      });
    }
  }

  close() {
    this.previewOpen.set(false);
    this.clearCover();
    this.artwork = undefined;
    this.cropChanged = false;
    this.selectedDemo = '';
    this.dragging = null;
    this.draft.set(null);
    this.conflict.set(false);
    this.error.set('');
    this.coverError.set('');
  }

  demo(id?: string) {
    return this.catalogue()?.demos.find(demo => demo._id === id);
  }

  loadMixes(source: DemoChoice) {
    if (!source.partial || source.loading) return;
    const change = (patch: Partial<DemoChoice>) => {
      Object.assign(source, patch);
      this.catalogue.update(data => data?.demos.includes(source) ? { ...data } : data);
    };
    change({ loading: true, failed: false });
    this.http.get<DemoChoice['versions']>('/api/demos/' + source._id + '/versions')
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: versions => change({ loading: false, partial: false, versions: versions.reverse() }),
        error: () => change({ loading: false, failed: true }),
      });
  }

  exportSaved(dialog: ExportMusic, id: string) {
    const saved = this.catalogue()?.releases.find(row => row._id === id);
    if (!saved) return;
    const tracks = saved.tracks.flatMap(track => {
      const demo = this.demo(track.demoId);
      const mix = demo?.versions.find(version => version._id === track.versionId);
      return demo && mix ? [{ title: track.title, demoId: demo._id, version: mix.versionNumber }] : [];
    });
    dialog.open({
      type: saved.type, title: saved.title || 'Untitled', artist: saved.artist,
      year: Number(saved.releaseDate?.slice(0, 4)) || undefined,
      coverUrl: saved.crop ? this.url + '/' + id + '/cover?revision=' + saved.revision : undefined,
      tracks: saved.title && tracks.length === saved.tracks.length ? tracks : [],
    });
  }

  trackDuration(track: Track) {
    const mix = this.demo(track.demoId)?.versions.find(version => version._id === track.versionId);
    if (!mix?.durationSeconds || !Number.isFinite(mix.durationSeconds) || mix.durationSeconds < 0) return null;
    const seconds = Math.floor(mix.durationSeconds);
    return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  }

  coverFailed() {
    this.brokenCover.set(true);
    this.coverError.set('Could not read the cover image.');
  }

  mixUnavailable(demo: DemoChoice, id: string) {
    return !demo.versions.some(mix => mix._id === id);
  }

  addTrack(demo?: DemoChoice) {
    const row = this.draft();
    if (!row?.canEdit || this.saving() || row.tracks.length >= 100) return;
    row.tracks.push(demo
      ? { title: demo.title, demoId: demo._id, versionId: demo.currentVersionId ?? undefined }
      : { title: '' });
    this.selectedDemo = '';
  }

  moveTrack(from: number, to: number) {
    const row = this.draft();
    if (!row?.canEdit || this.saving() || from === to || to < 0 || from < 0
      || from >= row.tracks.length || to >= row.tracks.length) return;
    const [track] = row.tracks.splice(from, 1);
    row.tracks.splice(to, 0, track);
  }

  removeTrack(index: number) {
    const row = this.draft();
    if (row?.canEdit && !this.saving()) row.tracks.splice(index, 1);
  }

  startTrackDrag(event: DragEvent, index: number) {
    if (!this.draft()?.canEdit || this.saving() || !event.dataTransfer) return;
    this.dragging = index;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', String(index + 1));
  }

  allowTrackDrop(event: DragEvent) {
    if (this.dragging !== null) event.preventDefault();
  }

  dropTrack(event: DragEvent, index: number) {
    if (this.dragging === null) return;
    event.preventDefault();
    this.moveTrack(this.dragging, index);
    this.endTrackDrag();
  }

  endTrackDrag() {
    this.dragging = null;
  }

  chooseArtwork(input: HTMLInputElement) {
    const row = this.draft();
    const file = input.files?.[0];
    input.value = '';
    if (!row?.canEdit || this.saving() || !file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024) {
      this.coverError.set('Choose a JPEG, PNG or WebP up to 8 MB.');
      return;
    }
    this.clearCover();
    this.coverError.set('');
    this.artwork = file;
    this.cropChanged = true;
    row.crop = { ...centered };
    this.showCover(file);
  }

  removeArtwork() {
    const row = this.draft();
    if (!row?.canEdit || this.saving()) return;
    this.clearCover();
    this.coverError.set('');
    this.artwork = undefined;
    this.cropChanged = true;
    row.crop = null;
  }

  coverLoaded(image: HTMLImageElement) {
    this.coverSize.set({ width: image.naturalWidth, height: image.naturalHeight });
  }

  cropPreview(crop: Crop) {
    const size = this.coverSize();
    if (!size) return { width: 100, height: 100, left: 0, top: 0 };
    const edge = Math.floor(Math.min(size.width, size.height) / crop.zoom);
    return {
      width: size.width / edge * 100,
      height: size.height / edge * 100,
      left: -Math.round((size.width - edge) * crop.x) / edge * 100,
      top: -Math.round((size.height - edge) * crop.y) / edge * 100,
    };
  }

  adjustCrop(axis: keyof Crop, value: number) {
    const crop = this.draft()?.crop;
    if (!crop) return;
    crop[axis] = value;
    this.cropChanged = true;
  }

  private showCover(blob: Blob) {
    this.coverUrl.set(URL.createObjectURL(blob));
  }

  private clearCover() {
    this.readingCover?.unsubscribe();
    const url = this.coverUrl();
    if (url) URL.revokeObjectURL(url);
    this.coverUrl.set('');
    this.brokenCover.set(false);
    this.coverSize.set(null);
  }

  reloadDraft(row: Release) {
    if (!this.conflict() || this.saving()) return;
    this.saving.set(true);
    this.writing = this.http.get<Catalogue>(this.url + '?mixes=selected').pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: data => {
        this.saving.set(false);
        this.catalogue.set(data);
        const latest = data.releases.find(release => release._id === row._id);
        if (latest) this.open(latest);
        else {
          this.close();
          this.error.set('This draft is no longer available.');
        }
      },
      error: () => {
        this.saving.set(false);
        this.error.set('Could not reload the latest draft. Your edits are still open.');
      },
    });
  }

  save(row: Release) {
    if (!row.canEdit || this.saving() || this.conflict()) return;
    if (row.tracks.some(track => !track.title.trim())) {
      this.error.set('Give each track a title before saving.');
      return;
    }
    this.saving.set(true);
    this.error.set('');
    const { type, title, artist, releaseDate, tracks, crop } = row;
    let body: object = {
      type, title, artist, releaseDate, tracks,
      ...(row._id ? { revision: row.revision } : {}),
      ...(this.cropChanged ? { crop } : {}),
    };
    if (this.artwork) {
      const form = new FormData();
      form.set('draft', JSON.stringify(body));
      form.set('artwork', this.artwork);
      body = form;
    }
    const request = row._id ? this.http.put<Release>(this.url + '/' + row._id, body)
      : this.http.post<Release>(this.url, body);
    this.writing = request.pipe(this.untilDestroyed).subscribe({
      next: saved => {
        this.catalogue.update(data => data && ({
          ...data, releases: [saved, ...data.releases.filter(r => r._id !== saved._id)],
        }));
        this.close();
        this.saving.set(false);
      },
      error: err => {
        this.saving.set(false);
        if (err.status === 404 || err.status === 403 || err.status === 401) {
          this.catalogue.set(null);
          this.close();
          this.error.set('Release unavailable. Check your membership.');
        } else if (err.status === 409) {
          this.conflict.set(true);
          this.error.set('This draft changed since you opened it. Load the latest draft to continue.');
        } else if (err.status === 413) {
          this.error.set('The cover file exceeds 8 MB. Choose a smaller file.');
        } else {
          this.error.set(err.error?.message || 'Could not save this draft. Check the details and try again.');
        }
      },
    });
  }
}
