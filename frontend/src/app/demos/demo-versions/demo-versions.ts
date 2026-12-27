import { ActionMenu } from '../../shared/action-menu';
import { ExportMusic } from '../../shared/export-music';
import { Playback } from '../../player';
import { Feedback } from '../../shared/feedback';
import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { Subscription } from 'rxjs';
import { AuthService } from '../../services/auth';
import { VersionService } from '../../services/version';
import { MusicSync } from '../../services/music-sync';
import { CommentList } from '../comment-list/comment-list';
import type { Version } from '../../models/version';

@Component({
  selector: 'app-demo-versions',
  imports: [ActionMenu, CommentList, Feedback, ExportMusic],
  styleUrl: './demo-versions.css',
  templateUrl: './demo-versions.html',
})
export class DemoVersions {
  protected readonly sync = inject(MusicSync);
  private readonly versionService = inject(VersionService);
  private readonly auth = inject(AuthService);
  protected readonly isSignedIn = this.auth.isAuthenticated;

  versions = signal<Version[]>([]);
  protected readonly mixA = signal(0);
  protected readonly mixB = signal(0);
  protected readonly newestFirst = computed(() => [...this.versions()].reverse());

  protected exportMix(dialog: ExportMusic, version: number) {
    dialog.open({
      type: 'Demo', title: this.title(), artist: '',
      tracks: [{ title: this.title(), demoId: this.demoId(), version }],
    });
  }
  loading = signal(true);
  errorMessage = signal<string | null>(null);

  demoId = input.required<string>();

  readonly playVersionId = input<string | null>(null);
  readonly showUpload = input(false);
  readonly canEditAlternative = input(false);
  protected readonly alternativeSaving = signal(false);
  protected readonly alternativeNotice = signal<{ version: number; text: string; error?: true } | null>(null);

  uploading = signal(false);
  protected readonly restoring = signal<number | null>(null);
  protected readonly restoreError = signal<{ version: number; message: string } | null>(null);
  protected readonly restored = signal<number | null>(null);
  uploadError = signal<string | null>(null);

  readonly title = input('Recording');
  protected readonly playback = inject(Playback);
  protected readonly api = computed(() => '/api/demos/' + this.demoId());
  protected readonly selected = computed(() => {
    const track = this.playback.track();
    return track?.api === this.api() ? track.mix.versionNumber : null;
  });
  protected readonly audioStatus = signal<Partial<Record<number, 'pending' | 'failed'>>>({});
  protected readonly downloadStatus = signal<Partial<Record<number, 'pending' | 'denied' | 'failed'>>>({});
  private audioRequest?: Subscription;
  protected readonly historyRetry = signal(0);
  private session?: { demoId: string; token: number; requests: Subscription };

  constructor() {
    effect((onCleanup) => {
      const demoId = this.demoId();
      this.historyRetry();
      const token = this.auth.session();
      const playVersionId = this.playVersionId();
      if (!token) return;

      const requests = new Subscription();
      this.session = { demoId, token, requests };
      onCleanup(() => {
        requests.unsubscribe();
        this.session = undefined;
        this.audioStatus.set({});
        this.downloadStatus.set({});
        this.versions.set([]);
        this.loading.set(true);
        this.errorMessage.set(null);
        this.uploading.set(false);
        this.restoring.set(null);
        this.restoreError.set(null);
        this.restored.set(null);
        this.uploadError.set(null);
        this.alternativeSaving.set(false);
        this.alternativeNotice.set(null);
      });

      requests.add(this.versionService.getVersions(demoId).subscribe({
        next: (data) => {
          this.versions.set(data);
          this.mixA.set(data.at(-1)?.versionNumber ?? 0);
          this.mixB.set(data.at(-2)?.versionNumber ?? 0);
          this.loading.set(false);
          const current = playVersionId && data.find(version => version._id === playVersionId);
          if (current && this.playback.restoringApi() !== this.api() && this.playback.track()?.api !== this.api()) {
            this.loadAudio(current.versionNumber, true);
          }
        },
        error: error => {
          if ([401, 403, 404].includes(error.status)) this.playback.stop(this.api());
          this.errorMessage.set('Error fetching versions.');
          this.loading.set(false);
        },
      }));
    });
  }

  private activeSession() {
    const session = this.session;
    if (session?.demoId === this.demoId() && session.token === this.auth.session()) {
      return session;
    }
    return undefined;
  }

  protected saveAlternative(version: number, text: string) {
    const session = this.activeSession();
    if (!session || this.alternativeSaving()) return;
    this.alternativeSaving.set(true);
    this.alternativeNotice.set(null);
    session.requests.add(this.versionService.saveAudioAlternative(session.demoId, version, text).subscribe({
      next: ({ audioAlternative }) => {
        this.versions.update(versions => versions.map(mix =>
          mix.versionNumber === version ? { ...mix, audioAlternative } : mix));
        this.alternativeSaving.set(false);
        this.alternativeNotice.set({ version, text: audioAlternative ? 'Text alternative saved.' : 'Text alternative removed.' });
      },
      error: () => {
        this.alternativeSaving.set(false);
        this.alternativeNotice.set({ version, text: 'Could not save the text alternative.', error: true });
      },
    }));
  }

  protected downloadOriginal(version: number) {
    const session = this.activeSession();
    if (!session || this.downloadStatus()[version] === 'pending') return;

    this.downloadStatus.update(status => ({ ...status, [version]: 'pending' }));
    session.requests.add(this.versionService.downloadOriginal(session.demoId, version).subscribe({
      next: recording => {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(recording);
        link.download = `demo-v${version}.mp3`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 0);
        this.downloadStatus.update(status => ({ ...status, [version]: undefined }));
      },
      error: error => {
        if ([401, 403, 404].includes(error.status)) this.playback.stop(this.api());
        this.downloadStatus.update(status => ({
          ...status, [version]: error.status === 403 ? 'denied' : 'failed',
        }));
      },
    }));
  }

  protected loadAudio(versionNumber: number, play = false, seek?: number, compare = false) {
    const session = this.activeSession();
    if (!session) return;
    this.playback.cancelRestore();
    if (this.selected() === versionNumber) {
      this.audioRequest?.unsubscribe();
      this.audioStatus.set({});
      if (seek !== undefined) this.playback.seek(seek);
      if (play) this.playback.play();
      return;
    }
    if (this.audioStatus()[versionNumber] === 'pending') return;

    this.audioRequest?.unsubscribe();
    const previous = this.playback.track();
    this.audioStatus.set({ [versionNumber]: 'pending' });
    this.audioRequest = this.versionService.getAudio(session.demoId, versionNumber).subscribe({
      next: (recording) => {
        if (previous === this.playback.track()) {
          const retainPosition = compare && previous?.api === this.api();
          const seconds = retainPosition ? this.playback.position() : seek;
          const resume = retainPosition && this.playback.playing();
          this.playback.select(this.api(), { title: this.title(), versionNumber }, false, recording, seconds);
          if (play || resume) this.playback.play();
        }
        this.audioStatus.update((status) => ({ ...status, [versionNumber]: undefined }));
      },
      error: error => {
        if ([401, 403, 404].includes(error.status)) this.playback.stop(this.api());
        this.audioStatus.update((status) => ({ ...status, [versionNumber]: 'failed' }));
      },
    });
    session.requests.add(this.audioRequest);
  }

  protected visualize(versionNumber: number) {
    this.playback.visualizeTrack(this.api(), versionNumber);
    this.loadAudio(versionNumber, true);
  }

  private published(version: Version) {
    void this.sync.refresh();
    this.versions.update(versions => [...versions, version]);
    if (!this.mixA()) this.mixA.set(version.versionNumber);
    else if (!this.mixB()) this.mixB.set(version.versionNumber);
    this.restoreError.set(null);
  }

  protected restore(version: number) {
    const session = this.activeSession();
    const latest = this.versions().at(-1);
    if (!session || !latest || this.restoring() || this.uploading()) return;
    if (!window.confirm(`Publish version ${version} as a new mix? Existing links will play it. All recordings and their comments will stay in history.`)) return;
    this.restoring.set(version);
    this.restoreError.set(null);
    this.restored.set(null);
    session.requests.add(this.versionService.restoreVersion(session.demoId, version, latest._id).subscribe({
      next: mix => {
        this.published(mix);
        this.restoring.set(null);
        this.restored.set(mix.versionNumber);
      },
      error: error => {
        this.restoring.set(null);
        if ([401, 403].includes(error.status)) this.playback.stop(this.api());
        this.restoreError.set({ version, message: error.status === 409
          ? 'The current mix changed. Reload to review the latest version.'
          : 'Could not restore this recording. Check your access and try again.' });
      },
    }));
  }

  uploadVersion(audioInput: HTMLInputElement, noteInput: HTMLTextAreaElement) {
    const session = this.activeSession();
    if (!session || this.loading() || this.errorMessage() || this.uploading() || this.restoring()) return;

    const audio = audioInput.files?.[0];
    const changeNote = noteInput.value.trim();

    if (!audio || !audio.name.toLowerCase().endsWith('.mp3') || !changeNote) {
      this.uploadError.set('Choose an MP3 and enter a change note.');
      return;
    }

    this.uploading.set(true);
    this.uploadError.set(null);

    session.requests.add(this.versionService.addVersion(session.demoId, audio, changeNote).subscribe({
      next: (version) => {
        this.published(version);
        this.restored.set(null);
        audioInput.value = '';
        noteInput.value = '';
        this.uploading.set(false);
      },
      error: error => {
        if ([401, 403, 404].includes(error.status)) this.playback.stop(this.api());
        this.uploadError.set('Could not upload version. Please try again.');
        this.uploading.set(false);
      },
    }));
  }
}
