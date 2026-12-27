import { HttpErrorResponse } from '@angular/common/http';
import { DatePipe } from '@angular/common';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { InstrumentPicker } from './instrument-picker';
import { PhotoAvatar } from './shared/photo-avatar';
import { MusicianProfile, AuthService } from './services/auth';

@Component({
  imports: [RouterLink, InstrumentPicker, PhotoAvatar, DatePipe],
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
          <section class="profile">
            <h2>Sign-in and security</h2>
            <details>
              <summary>Change password</summary>
              <form (submit)="$event.preventDefault(); changePassword(currentPassword, newPassword)">
                <label>Current password
                  <input #currentPassword required type="password" autocomplete="current-password" maxlength="256" />
                </label>
                <label>New password
                  <input #newPassword required type="password" autocomplete="new-password" minlength="12" maxlength="256"
                    aria-describedby="new-password-hint" />
                </label>
                <p id="new-password-hint">Use at least 12 characters. Changing your password ends all sessions, disconnects Windows sync, and invalidates your saved recovery code.</p>
                <button type="submit" [disabled]="securityBusy()">Change password and sign out</button>
              </form>
            </details>
            <details>
              <summary>Sign out everywhere</summary>
              <p>This ends your web, Android and Windows sessions and disconnects Windows sync. Files already downloaded stay on those devices.</p>
              <button type="button" class="secondary" [disabled]="securityBusy()" (click)="endSessions()">End all sessions</button>
            </details>
            <details>
              <summary>Saved recovery code</summary>
              <form (submit)="$event.preventDefault(); issueCode(recoveryPassword)">
                <p>Save a one-time code somewhere safe so you can regain access if you forget your password. Generating a code replaces the previous one.</p>
                <label>Current password
                  <input #recoveryPassword required type="password" maxlength="256" autocomplete="current-password" />
                </label>
                <button type="submit" [disabled]="securityBusy()">Generate recovery code</button>
              </form>
              @if (recoveryCode(); as code) {
                <p role="status">Recovery code ready. Save it before leaving this page.</p>
                <label>One-time recovery code
                  <input [value]="code" readonly />
                </label>
              }
            </details>
            @if (securityError()) { <p role="alert">{{ securityError() }}</p> }
            <h2>Account records</h2>
            <p>Download a JSON file with your profile, memberships, authored comments, demo reactions, and demo and release listings.</p>
            <button type="button" class="secondary" [disabled]="exporting()" (click)="exportRecords()">Download account records</button>
            @if (exportError()) { <p role="alert">{{ exportError() }}</p> }
            <details #deletionPanel (toggle)="deletionPanel.open && loadDeletion()">
              <summary>Account deletion</summary>
              @if (requestedAt(); as requested) {
                <p role="status">Request pending since {{ requested | date:'medium' }}.</p>
                <button type="button" class="secondary" [disabled]="deletionBusy()" (click)="cancelDeletion()">Cancel deletion request</button>
              } @else if (requestedAt() === null) {
                <p>The operator will review this request and any recordings or bands you manage. You can cancel the request while it is pending.</p>
                <form (submit)="$event.preventDefault(); requestDeletion(deletionPassword)">
                  <label>Password for deletion request
                    <input #deletionPassword required type="password" maxlength="256" autocomplete="current-password" />
                  </label>
                  <button type="submit" class="secondary" [disabled]="deletionBusy()">Request account deletion</button>
                </form>
              } @else if (deletionBusy()) {
                <p role="status">Loading deletion request…</p>
              } @else {
                <button type="button" class="secondary" (click)="loadDeletion()">Retry loading deletion request</button>
              }
              @if (deletionError()) { <p role="alert">{{ deletionError() }}</p> }
            </details>
            <p><a routerLink="/support">Help with account access, data or deletion</a></p>
          </section>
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
  protected readonly securityBusy = signal(false);
  protected readonly securityError = signal('');
  protected readonly exporting = signal(false);
  protected readonly exportError = signal('');
  protected readonly recoveryCode = signal('');
  protected readonly requestedAt = signal<string | null | undefined>(undefined);
  protected readonly deletionBusy = signal(false);
  protected readonly deletionError = signal('');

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

  protected changePassword(current: HTMLInputElement, next: HTMLInputElement) {
    if (this.securityBusy()) return;
    this.securityBusy.set(true);
    this.securityError.set('');
    this.auth.changePassword(current.value, next.value).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: () => this.logout(),
      error: (error: HttpErrorResponse) => {
        this.securityBusy.set(false);
        this.securityError.set(error.status === 400 ? (error.error?.message ?? 'Check your passwords.') :
          'Could not change your password. Try again shortly.');
      },
    });
  }

  protected endSessions() {
    if (this.securityBusy()) return;
    this.securityBusy.set(true);
    this.securityError.set('');
    this.auth.endSessions().pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: () => this.logout(),
      error: () => {
        this.securityBusy.set(false);
        this.securityError.set('Could not end sessions. Try again shortly.');
      },
    });
  }

  protected issueCode(current: HTMLInputElement) {
    if (this.securityBusy()) return;
    this.securityBusy.set(true);
    this.securityError.set('');
    this.recoveryCode.set('');
    const secret = current.value;
    current.value = '';
    this.auth.issueRecoveryCode(secret).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: ({ code }) => {
        this.recoveryCode.set(code);
        this.securityBusy.set(false);
      },
      error: (error: HttpErrorResponse) => {
        this.securityBusy.set(false);
        this.securityError.set(error.status === 400 ? (error.error?.message ?? 'Check your password.') :
          'Could not generate a recovery code. Try again shortly.');
      },
    });
  }

  protected exportRecords() {
    if (this.exporting()) return;
    this.exporting.set(true);
    this.exportError.set('');
    this.auth.exportAccount().pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: blob => {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'demoroom-account.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 0);
        this.exporting.set(false);
      },
      error: () => {
        this.exporting.set(false);
        this.exportError.set('Could not download account records. Contact your DemoRoom operator if this keeps happening.');
      },
    });
  }

  protected loadDeletion() {
    if (this.deletionBusy()) return;
    this.deletionBusy.set(true);
    this.deletionError.set('');
    this.auth.deletionStatus().pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: ({ requestedAt }) => {
        this.requestedAt.set(requestedAt);
        this.deletionBusy.set(false);
      },
      error: () => this.failDeletion('Could not load your deletion request.'),
    });
  }

  protected requestDeletion(password: HTMLInputElement) {
    if (this.deletionBusy()) return;
    this.deletionBusy.set(true);
    this.deletionError.set('');
    const secret = password.value;
    password.value = '';
    this.auth.requestDeletion(secret).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: ({ requestedAt }) => {
        this.requestedAt.set(requestedAt);
        this.deletionBusy.set(false);
      },
      error: (error: HttpErrorResponse) => this.failDeletion(error.status === 400
        ? (error.error?.message ?? 'Check your password.')
        : 'Could not submit your deletion request.'),
    });
  }

  protected cancelDeletion() {
    if (this.deletionBusy()) return;
    this.deletionBusy.set(true);
    this.deletionError.set('');
    this.auth.cancelDeletion().pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: () => {
        this.requestedAt.set(null);
        this.deletionBusy.set(false);
      },
      error: () => this.failDeletion('Could not cancel your deletion request.'),
    });
  }

  private failDeletion(message: string) {
    this.deletionBusy.set(false);
    this.deletionError.set(message);
  }

  logout() {
    void this.auth.logout().then(() => this.router.navigateByUrl('/login'));
  }
}
