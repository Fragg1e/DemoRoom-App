import { ActionMenu } from '../../shared/action-menu';
import { Playback } from '../../player';
import { Feedback } from '../../shared/feedback';
import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { Subscription } from 'rxjs';
import { AuthService } from '../../services/auth';
import { VersionService } from '../../services/version';
import { CommentList } from '../comment-list/comment-list';
import type { Version } from '../../models/version';

@Component({
  selector: 'app-demo-versions',
  imports: [ActionMenu, CommentList, Feedback],
  styleUrl: './demo-versions.css',
  templateUrl: './demo-versions.html',
})
export class DemoVersions {
  private readonly versionService = inject(VersionService);
  private readonly auth = inject(AuthService);
  protected readonly isSignedIn = this.auth.isAuthenticated;

  versions = signal<Version[]>([]);
  protected readonly newestFirst = computed(() => [...this.versions()].reverse());
  loading = signal(true);
  errorMessage = signal<string | null>(null);

  demoId = input.required<string>();

  readonly playVersion = input<number | null>(null);
  readonly showUpload = input(false);

  uploading = signal(false);
  uploadError = signal<string | null>(null);

  readonly title = input('Recording');
  protected readonly playback = inject(Playback);
  protected readonly api = computed(() => 'http://localhost:3000/api/demos/' + this.demoId());
  protected readonly selected = computed(() => {
    const track = this.playback.track();
    return track?.api === this.api() ? track.mix.versionNumber : null;
  });
  protected readonly audioStatus = signal<Partial<Record<number, 'pending' | 'failed'>>>({});
  protected readonly downloadStatus = signal<Partial<Record<number, 'pending' | 'denied' | 'failed'>>>({});
  private audioRequest?: Subscription;
  private session?: { demoId: string; token: string; requests: Subscription };

  constructor() {
    effect((onCleanup) => {
      const demoId = this.demoId();
      const token = this.auth.token();
      const playVersion = this.playVersion();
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
        this.uploadError.set(null);
      });

      requests.add(this.versionService.getVersions(demoId).subscribe({
        next: (data) => {
          this.versions.set(data);
          this.loading.set(false);
          if (playVersion && data.some(version => version.versionNumber === playVersion)) this.loadAudio(playVersion, true);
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
    if (session?.demoId === this.demoId() && session.token === this.auth.token()) {
      return session;
    }
    return undefined;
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

  protected loadAudio(versionNumber: number, play = false) {
    if (this.selected() === versionNumber && play) {
      this.playback.play();
      return;
    }
    const session = this.activeSession();
    if (!session || this.selected() === versionNumber || this.audioStatus()[versionNumber] === 'pending') {
      return;
    }

    this.audioRequest?.unsubscribe();
    const previous = this.playback.track();
    this.audioStatus.set({ [versionNumber]: 'pending' });
    this.audioRequest = this.versionService.getAudio(session.demoId, versionNumber).subscribe({
      next: (recording) => {
        if (previous === this.playback.track()) {
          this.playback.select(this.api(), { title: this.title(), versionNumber }, false, recording);
          if (play) this.playback.play();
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

  //gets change note and audio from form and creates new version
  uploadVersion(audioInput: HTMLInputElement, noteInput: HTMLTextAreaElement) {
    const session = this.activeSession();
    if (!session || this.uploading()) return;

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
        this.versions.update((versions) => [...versions, version]);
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
