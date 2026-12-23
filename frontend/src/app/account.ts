import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { InstrumentPicker } from './instrument-picker';
import { PhotoAvatar } from './shared/photo-avatar';
import { MusicianProfile, AuthService } from './services/auth';

@Component({
  imports: [RouterLink, InstrumentPicker, PhotoAvatar],
  template: `
    @if (auth.currentUser(); as account) {
      <main class="account-page">
        <h1>Account</h1>
        <section class="card">
          <header>
            <app-photo-avatar [username]="account.username" [photoUrl]="hasPhoto() ? auth.photoUrl : null"
              [refresh]="photoRevision()" />
            <div>
              <h2>{{ account.username }}</h2>
              <span class="muted">{{ account.email }}</span>
            </div>
          </header>
          <section class="picture">
            <h2>Profile picture</h2>
            <p class="muted">People who can read your comments can see your username and profile picture.</p>
            <label>{{ hasPhoto() ? 'Change profile picture' : 'Upload profile picture' }}
              <input #photo type="file" accept="image/jpeg,image/png,image/webp" [disabled]="savingPhoto() || !profile()" (change)="uploadPhoto(photo)" />
            </label>
            @if (hasPhoto()) {
              <button type="button" class="secondary" [disabled]="savingPhoto()" (click)="removePhoto()">Remove picture</button>
            }
            @if (photoError()) { <p role="alert">{{ photoError() }}</p> }
            @if (photoStatus()) { <p role="status">{{ photoStatus() }}</p> }
          </section>
          <section class="profile">
            <h2>Musician profile</h2>
            <p class="muted">Your bio and instruments are private by default. Choose whether to share them with bandmates from each band's lineup.</p>
            @if (profile(); as saved) {
              @if (editing()) {
                <fieldset [disabled]="saving()">
                  <label>About me
                    <textarea #bio maxlength="500" [value]="saved.bio" rows="3"></textarea>
                  </label>
                  <app-instrument-picker #picker [(selected)]="instruments" />
                  <div class="actions">
                    <button [disabled]="!!picker.pending()" (click)="save(bio.value)">
                      {{ saving() ? 'Saving...' : 'Save profile' }}
                    </button>
                    <button class="secondary" (click)="editing.set(false); error.set('')">Cancel</button>
                  </div>
                  @if (picker.pending()) { <p role="status">Add or clear the instrument before saving.</p> }
                </fieldset>
              } @else {
                @if (saved.bio) { <p class="bio">{{ saved.bio }}</p> }
                @if (saved.instruments.length) { <p>{{ saved.instruments.join(' / ') }}</p> }
                <button class="secondary" (click)="instruments.set(saved.instruments); editing.set(true)">Edit profile</button>
              }
            } @else if (error()) {
              <button class="secondary" (click)="load()">Try again</button>
            } @else {
              <p role="status">Loading profile...</p>
            }
            @if (error()) { <p role="alert">{{ error() }}</p> }
          </section>
          <label>Account ID
            <input #identifier readonly [value]="account.id" (focus)="identifier.select()" />
          </label>
          <button (click)="copy(identifier)">Copy account ID</button>
          <p role="status">{{ message() }}</p>
          <footer>
            <a routerLink="/bands">Manage bands</a>
            <button class="secondary" (click)="logout()">Log out</button>
          </footer>
        </section>
      </main>
    }
  `,
  styles: `
    .profile { border-block: 1px solid var(--border); padding-block: 1.25rem; margin-bottom: 1.25rem; overflow-wrap: anywhere }
    .bio { white-space: pre-wrap }
    fieldset { border: none; padding: 0; min-width: 0; margin: 0 }
    .actions { display: flex; flex-wrap: wrap; gap: .75rem }
    header, footer { display: flex; align-items: center; gap: 1rem; flex-wrap: wrap }
    header { margin-bottom: 2rem }
    header div { flex: 1 1 10rem; min-width: 0 }
    header app-photo-avatar { --photo-avatar-size: 3.5rem; font-size: 1.5rem }
    .picture { padding-bottom: 1.25rem }
    h2 { margin: 0 0 .25rem }
    input[readonly] { font-family: var(--mono) }
    footer {
      margin-top: 1.75rem;
      padding-top: 1.25rem;
      justify-content: space-between;
      border-top: 1px solid var(--border);
    }
  `,
})
export class AccountPage {
  auth = inject(AuthService);
  private router = inject(Router);
  private readonly destroy = inject(DestroyRef);
  message = signal('');

  readonly hasPhoto = signal(false);
  readonly photoRevision = signal(0);
  readonly savingPhoto = signal(false);
  readonly photoError = signal('');
  readonly photoStatus = signal('');

  profile = signal<MusicianProfile | null>(null);
  instruments = signal<string[]>([]);
  editing = signal(false);
  saving = signal(false);
  error = signal('');

  constructor() {
    this.load();
  }

  load() {
    this.error.set('');
    this.auth.profile().subscribe({
      next: profile => {
        this.hasPhoto.set(!!profile.hasPhoto);
        this.profile.set(profile);
      },
      error: () => this.error.set('Could not load your profile.'),
    });
  }

  save(bio: string) {
    this.saving.set(true);
    this.error.set('');
    this.auth.saveProfile({ bio, instruments: this.instruments() }).subscribe({
      next: profile => {
        this.profile.set(profile);
        this.editing.set(false);
        this.saving.set(false);
      },
      error: () => {
        this.saving.set(false);
        this.error.set('Could not save your profile. Please try again.');
      },
    });
  }

  uploadPhoto(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (file) this.updatePhoto(file);
  }

  removePhoto() {
    this.updatePhoto();
  }

  private updatePhoto(file?: File) {
    if (this.savingPhoto()) return;
    this.savingPhoto.set(true);
    this.photoError.set('');
    this.photoStatus.set(file ? 'Uploading profile picture…' : 'Removing profile picture…');
    const request = file ? this.auth.savePhoto(file) : this.auth.removePhoto();
    request.pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: () => {
        this.hasPhoto.set(!!file);
        this.photoRevision.update(revision => revision + 1);
        this.savingPhoto.set(false);
        this.photoStatus.set(file ? 'Profile picture saved.' : 'Profile picture removed.');
      },
      error: (error: HttpErrorResponse) => {
        this.savingPhoto.set(false);
        this.photoStatus.set('');
        this.photoError.set(error.status === 413 ? 'Choose an image no larger than 8 MB.' :
          error.status === 400 ? (error.error?.message ?? 'Choose a JPEG, PNG or WebP.') :
          'Could not update your picture. Please try again.');
      },
    });
  }

  async copy(input: HTMLInputElement) {
    try {
      await navigator.clipboard.writeText(input.value);
      this.message.set('Account ID copied.');
    } catch {
      input.focus();
      input.select();
      this.message.set('Copy the selected ID manually.');
    }
  }

  logout() {
    this.auth.logout();
    void this.router.navigateByUrl('/login');
  }
}
