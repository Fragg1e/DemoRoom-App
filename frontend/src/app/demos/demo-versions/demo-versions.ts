import { Component, computed, DestroyRef, inject, input, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AuthService } from '../../services/auth';
import { VersionService } from '../../services/version';
import { SharingService, type ListenerComment } from '../../shared/sharing-service';
import { CommentList } from '../comment-list/comment-list';
import type { Version } from '../../models/version';

@Component({
  selector: 'app-demo-versions',
  imports: [CommentList],
  styleUrl: './demo-versions.css',
  templateUrl: './demo-versions.html',
})
export class DemoVersions {
  
  private readonly versionService = inject(VersionService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly sharing = inject(SharingService);
  readonly showListenerComments = input(false);
  protected readonly listenerThreads = signal<Record<string, ListenerComment[] | 'loading' | 'error'>>({});
  protected readonly downloadError = signal<string | null>(null);
  protected readonly audio = signal<{ version: number; url?: string; loading?: boolean; error?: string } | null>(null);
  protected readonly openedComments = signal<ReadonlySet<string>>(new Set());

  constructor() {
    this.destroyRef.onDestroy(() => this.releaseAudio());
  }

  protected loadAudio(version: number): void {
    this.releaseAudio();
    this.audio.set({ version, loading: true });
    this.versionService.getAudio(this.demoId(), version)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (file) => {
          this.audio.set({ version, url: URL.createObjectURL(file) });
        },
        error: () => this.audio.set({ version, error: 'Could not load this recording.' }),
      });
  }

  protected downloadAudio(version: number): void {
    this.downloadError.set(null);
    this.versionService.getAudio(this.demoId(), version)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: file => {
          const url = URL.createObjectURL(file);
          const link = document.createElement('a');
          link.href = url;
          link.download = `demo-v${version}.mp3`;
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        },
        error: () => this.downloadError.set('Could not download the original.'),
      });
  }

  protected openListenerThread(version: Version, panel: HTMLDetailsElement): void {
    if (!panel.open || this.listenerThreads()[version._id] === 'loading') return;
    this.listenerThreads.update(threads => ({ ...threads, [version._id]: 'loading' }));
    this.sharing.history(this.demoId(), version.versionNumber)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: comments => this.listenerThreads.update(threads => ({ ...threads, [version._id]: comments })),
        error: () => this.listenerThreads.update(threads => ({ ...threads, [version._id]: 'error' })),
      });
  }

  private releaseAudio(): void {
    const url = this.audio()?.url;
    if (url) URL.revokeObjectURL(url);
  }

  protected openComments(versionId: string, panel: HTMLDetailsElement): void {
    if (panel.open && !this.openedComments().has(versionId)) {
      this.openedComments.update(opened => new Set([...opened, versionId]));
    }
  }

  versions = signal<Version[]>([]);
  protected readonly newestFirst = computed(() => [...this.versions()].reverse());
  protected readonly isSignedIn = inject(AuthService).isAuthenticated;
  loading = signal(true);
  errorMessage = signal<string | null>(null);

  demoId = input.required<string>();

  uploading = signal(false);
  uploadError = signal<string | null>(null);

  //gets change note and audio from form and creates new version
  uploadVersion(audioInput: HTMLInputElement, noteInput: HTMLTextAreaElement) {
    if (this.uploading()) return; //prevents multiple submissions

    const audio = audioInput.files?.[0];
    const changeNote = noteInput.value.trim();

    if (!audio || !audio.name.toLowerCase().endsWith('.mp3') || !changeNote) {
      this.uploadError.set('Choose an MP3 and enter a change note.');
      return;
    }

    this.uploading.set(true);
    this.uploadError.set(null);

    this.versionService.addVersion(this.demoId(), audio, changeNote).subscribe({
      next: (version) => {
        this.versions.update((versions) => [...versions, version]);
        audioInput.value = '';
        noteInput.value = '';
        this.uploading.set(false);
      },
      error: () => {
        this.uploadError.set('Could not upload version. Please try again.');
        this.uploading.set(false);
      },
    });
  }

  ngOnInit() {
    this.versionService.getVersions(this.demoId()).subscribe({
      next: (data) => {
        this.versions.set(data);
        this.loading.set(false);
      },
      error: () => {
        this.errorMessage.set('Error fetching versions.');
        this.loading.set(false);
      },
    });
  }
}
