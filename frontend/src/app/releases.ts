import { ActionMenu } from './shared/action-menu';
import { ExportMusic } from './shared/export-music';
import { ReleaseCover, ReleaseSummary, releaseCoverUrl } from './shared/release-cover';
import { HttpClient } from '@angular/common/http';
import { afterNextRender, Component, effect, ElementRef, Injector, DestroyRef, inject, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { catchError, EMPTY, Subscription, switchMap } from 'rxjs';
import { Playback, type PlayingRelease, type ReleasePlaybackTrack, type ReleaseTrackAction } from './player';
import { BandService } from './services/band';
import type { Band } from './models/band';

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
interface Release extends ReleaseSummary {
  releaseDate: string;
  tracks: Track[];
  canEdit: boolean;
}
interface Catalogue { name: string; personal: boolean; releases: Release[]; demos: DemoChoice[] }

const centered: Crop = { x: .5, y: .5, zoom: 1 };

export function dominantCoverColors(pixels: Uint8ClampedArray) {
  const buckets = new Map<number, { red: number; green: number; blue: number; weight: number }>();
  let total = 0;
  for (let index = 0; index < pixels.length; index += 4) {
    const [red, green, blue, alpha] = [pixels[index], pixels[index + 1], pixels[index + 2], pixels[index + 3]];
    if (!alpha) continue;
    const key = ((red >> 5) << 6) | ((green >> 5) << 3) | (blue >> 5);
    const bucket = buckets.get(key) ?? { red: 0, green: 0, blue: 0, weight: 0 };
    const weight = alpha / 255;
    bucket.red += red * weight;
    bucket.green += green * weight;
    bucket.blue += blue * weight;
    bucket.weight += weight;
    total += weight;
    buckets.set(key, bucket);
  }
  const colors = [...buckets.values()].sort((a, b) => b.weight - a.weight)
    .map(({ red, green, blue, weight }) => ({
      rgb: [red, green, blue].map(channel => Math.round(channel / weight)),
      weight,
    }));
  const primary = colors[0];
  if (!primary) return null;
  const secondary = colors.find(color => color.weight >= total * .12 &&
    Math.hypot(...color.rgb.map((channel, index) => channel - primary.rgb[index])) >= 45) ?? primary;
  return { primary: 'rgb(' + primary.rgb.join(' ') + ')', secondary: 'rgb(' + secondary.rgb.join(' ') + ')' };
}

import { DOCUMENT } from '@angular/common';

@Component({
  imports: [ActionMenu, RouterLink, FormsModule, ExportMusic, ReleaseCover],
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
  protected readonly coverColors = signal<ReturnType<typeof dominantCoverColors>>(null);
  private readonly previewImage = viewChild<ElementRef<HTMLImageElement>>('previewImage');
  selectedDemo = '';
  previewOpen = signal(false);
  previewService = signal<'spotify' | 'apple'>('apple');
  previewSize = signal<'phone' | 'desktop'>('desktop');
  brokenCover = signal(false);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly bands = inject(BandService);
  protected readonly workspaces = signal<Band[] | null>(null);
  protected readonly loadingWorkspaces = signal(false);
  protected readonly destination = signal('');
  private readonly destinationDemos = signal<DemoChoice[] | null>(null);
  private loadingDestination?: Subscription;
  protected readonly changingWorkspace = signal(false);
  protected readonly playback = inject(Playback);

  protected coverThumbnail(row: Release) {
    return releaseCoverUrl(this.url, row);
  }

  private get url() {
    return '/api/bands/' + this.bandId + '/releases';
  }

  constructor() {
    this.destroyRef.onDestroy(() => this.clearCover());
    effect(() => {
      const request = this.playback.releaseTrackAction();
      const catalogue = this.catalogue();
      if (request?.release.bandId !== this.bandId || !catalogue) return;
      untracked(() => {
        this.playback.releaseTrackAction.set(null);
        this.applyPlayerAction(request, catalogue);
      });
    });
    this.route.paramMap.pipe(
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
    ).subscribe(data => {
      this.catalogue.set({ ...data, demos: data.demos ?? [] });
      const requested = this.route.snapshot?.queryParamMap.get('release');
      const row = requested && data.releases.find(release => release._id === requested);
      if (row) this.openPreview(row);
    });
  }

  private readonly injector = inject(Injector);
  private readonly doc = inject(DOCUMENT);

  private applyPlayerAction(request: ReleaseTrackAction, catalogue: Catalogue) {
    const saved = catalogue.releases.find(row => row._id === request.release.id);
    if (!saved?.canEdit || this.saving() || this.conflict()) {
      this.error.set('This album track cannot be edited right now.');
      return;
    }

    const draft = this.draft();
    if (draft && draft._id !== saved._id &&
        (this.cropChanged || JSON.stringify(draft) !== JSON.stringify(catalogue.releases.find(row => row._id === draft._id)))) {
      this.error.set('Save or cancel this draft before editing the playing release.');
      return;
    }
    if (draft?._id !== saved._id) this.open(saved);
    this.previewOpen.set(false);
    const row = this.draft()!;
    const matches = (track: Track | undefined) => track?.demoId === request.track.demoId &&
      track.versionId === request.track.versionId && (track.title.trim() || 'Untitled track') === request.track.title;
    let index = request.track.index;
    if (!matches(row.tracks[index])) {
      const matchesAt = row.tracks.flatMap((track, i) => matches(track) ? [i] : []);
      if (matchesAt.length !== 1) {
        this.error.set('This track has changed. Select it in the tracklist to edit it.');
        return;
      }
      index = matchesAt[0];
    }
    this.error.set('');
    afterNextRender(() => this.doc.getElementById('release-track-title-' + index)?.focus(),
      { injector: this.injector });
  }

  openPreview(row: Release) {
    this.open(row);
    this.previewOpen.set(true);
  }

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
    if (this.draft()?.canEdit) this.loadWorkspaces();
    if (row?.crop || row?.automaticCover) {
      const url = this.url + '/' + row._id + '/cover' + (row.crop && row.canEdit ? '/source' : '');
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
    this.loadingDestination?.unsubscribe();
    this.destination.set('');
    this.destinationDemos.set(null);
    this.changingWorkspace.set(false);
    this.draft.set(null);
    this.conflict.set(false);
    this.error.set('');
    this.coverError.set('');
  }

  demo(id?: string) {
    return this.demoChoices()?.find(demo => demo._id === id);
  }

  protected demoChoices() {
    return this.destinationDemos() ?? this.catalogue()?.demos ?? [];
  }

  protected loadWorkspaces() {
    if (this.workspaces() || this.loadingWorkspaces()) return;
    this.loadingWorkspaces.set(true);
    this.bands.getBands().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: bands => this.workspaces.set(bands),
      error: () => this.loadingWorkspaces.set(false),
      complete: () => this.loadingWorkspaces.set(false),
    });
  }

  protected chooseWorkspace(id: string) {
    this.loadingDestination?.unsubscribe();
    this.error.set('');
    this.destination.set(id === this.bandId ? '' : id);
    this.destinationDemos.set(null);
    this.changingWorkspace.set(!!this.destination());
    if (!this.destination()) return;
    this.loadingDestination = this.http.get<Catalogue>('/api/bands/' + id + '/releases?mixes=selected')
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: data => {
          this.destinationDemos.set(data.demos ?? []);
          this.changingWorkspace.set(false);
        },
        error: () => {
          this.destination.set('');
          this.changingWorkspace.set(false);
          this.error.set('Could not open that workspace.');
        },
      });
  }

  loadMixes(source: DemoChoice) {
    if (!source.partial || source.loading) return;
    const change = (patch: Partial<DemoChoice>) => {
      Object.assign(source, patch);
      this.catalogue.update(data => data?.demos.includes(source) ? { ...data } : data);
      this.destinationDemos.update(demos => demos?.includes(source) ? [...demos] : demos);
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
      const mix = this.catalogue()?.demos.find(demo => demo._id === track.demoId)?.versions.find(v => v._id === track.versionId);
      return track.demoId && mix ? [{ title: track.title, demoId: track.demoId, version: mix.versionNumber }] : [];
    });
    dialog.open({
      type: saved.type, title: saved.title || 'Untitled', artist: saved.artist,
      year: Number(saved.releaseDate?.slice(0, 4)) || undefined,
      coverUrl: this.coverThumbnail(saved) ?? undefined,
      tracks: saved.title && tracks.length === saved.tracks.length ? tracks : [],
    });
  }

  private selectedMix(track: Track) {
    return this.demo(track.demoId)?.versions.find(version => version._id === track.versionId);
  }

  protected previewTracks(row: Release) {
    const tracks = row.tracks.map((track, index) => {
      const selected = this.selectedMix(track);
      const title = track.title.trim() || 'Untitled track';
      const mix: ReleasePlaybackTrack | null = track.demoId && selected ? {
        id: index + ':' + selected._id, demoId: track.demoId, versionId: selected._id, index,
        versionNumber: selected.versionNumber, title,
      } : null;
      return { track, title, mix, duration: this.trackDuration(selected?.durationSeconds) };
    });
    return { tracks, playable: tracks.flatMap(track => track.mix ?? []) };
  }

  private trackDuration(duration: number | undefined) {
    if (duration === undefined || !Number.isFinite(duration) || duration < 0) return null;
    const seconds = Math.floor(duration);
    return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  }

  protected playingRelease(row: Release): PlayingRelease {
    const saved = this.catalogue()?.releases.find(release => release._id === row._id);
    return {
      api: this.url + '/' + (row._id || 'new') + '/preview', bandId: this.bandId, id: row._id,
      type: row.type, canEdit: row.canEdit, cover: saved ? this.coverThumbnail(saved) : null,
    };
  }

  coverFailed() {
    this.brokenCover.set(true);
    this.coverColors.set(null);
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

  protected previewCoverLoaded(image: HTMLImageElement) {
    this.coverLoaded(image);
    this.sampleCoverColors(image);
  }

  private sampleCoverColors(image: HTMLImageElement) {
    if (!image.naturalWidth || !image.naturalHeight) return;
    const canvas = this.doc.createElement('canvas');
    canvas.width = canvas.height = 20;
    const context = canvas.getContext('2d');
    if (!context) return;
    const row = this.draft();
    const crop = row?.canEdit ? row.crop : null;
    try {
      if (crop) {
        const { edge, x, y } = this.cropBounds(image.naturalWidth, image.naturalHeight, crop);
        context.drawImage(image, x, y, edge, edge, 0, 0, canvas.width, canvas.height);
      } else {
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
      }
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      this.coverColors.set(dominantCoverColors(data));
    } catch {
      this.coverColors.set(null);
    }
  }

  private cropBounds(width: number, height: number, crop: Crop) {
    const edge = Math.max(1, Math.floor(Math.min(width, height) / crop.zoom));
    return { edge, x: Math.round((width - edge) * crop.x), y: Math.round((height - edge) * crop.y) };
  }

  cropPreview(crop: Crop) {
    const size = this.coverSize();
    if (!size) return { width: 100, height: 100, left: 0, top: 0 };
    const { edge, x, y } = this.cropBounds(size.width, size.height, crop);
    return {
      width: size.width / edge * 100,
      height: size.height / edge * 100,
      left: -x / edge * 100,
      top: -y / edge * 100,
    };
  }

  adjustCrop(axis: keyof Crop, value: number) {
    const crop = this.draft()?.crop;
    if (!crop) return;
    crop[axis] = value;
    this.cropChanged = true;
    const image = this.previewImage()?.nativeElement;
    if (image?.complete) this.sampleCoverColors(image);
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
    this.coverColors.set(null);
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
    if (!row.canEdit || this.saving() || this.conflict() || this.changingWorkspace()) return;
    const destination = this.destination();
    if (destination && row.tracks.some(track => track.demoId && !this.demo(track.demoId))) {
      this.error.set('Choose tracks from the destination workspace or keep the unavailable tracks as titles only.');
      return;
    }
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
      ...(row._id && destination ? { destinationBandId: destination } : {}),
      ...(this.cropChanged ? { crop } : {}),
    };
    if (this.artwork) {
      const form = new FormData();
      form.set('draft', JSON.stringify(body));
      form.set('artwork', this.artwork);
      body = form;
    }
    const request = row._id ? this.http.put<Release>(this.url + '/' + row._id, body)
      : this.http.post<Release>(destination ? '/api/bands/' + destination + '/releases' : this.url, body);
    this.writing = request.pipe(this.untilDestroyed).subscribe({
      next: saved => {
        if (destination) {
          this.catalogue.update(data => data && ({ ...data, releases: data.releases.filter(r => r._id !== saved._id) }));
          this.close();
          this.saving.set(false);
          void this.router.navigate(['/bands', destination, 'releases'], { queryParams: { release: saved._id } });
          return;
        }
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
