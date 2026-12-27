import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { DOCUMENT } from '@angular/common';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { readShareState } from '../guards/auth.guard';
import { AuthService } from '../services/auth';
import { Router, RouterLink } from '@angular/router';
import { desktopDemoLink } from '../shared/desktop-link';

@Component({
  selector: 'app-login',
  imports: [FormsModule, RouterLink, MatFormFieldModule, MatInputModule],
  templateUrl: './login.html',
  styles: `
    .remember-me { display: flex; align-items: center; gap: .55rem; width: fit-content;
      min-height: 2rem; margin-bottom: .65rem; cursor: pointer }
    .remember-me input { width: 1rem; height: 1rem; margin: 0; accent-color: var(--link) }
  `,
})
export class Login {
  protected readonly auth = inject(AuthService);
  private router = inject(Router);
  private readonly destroy = inject(DestroyRef);

  readonly shareState = readShareState();
  protected readonly desktopLink = desktopDemoLink(inject(DOCUMENT).location.origin, this.shareState.returnTo);
  email = '';
  password = '';
  rememberMe = false;
  protected readonly pending = signal<'login' | 'resend' | null>(null);
  protected readonly errorMessage = signal('');
  protected readonly verificationNeeded = signal(false);
  protected readonly verificationNotice = signal('');

  submit() {
    if (this.pending()) return;
    this.errorMessage.set('');
    this.verificationNotice.set('');
    this.verificationNeeded.set(false);
    this.pending.set('login');

    this.auth.login(this.email, this.password, this.rememberMe).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: () => {
        this.pending.set(null);
        this.password = '';
        void this.router.navigateByUrl(this.shareState.returnTo ?? '/');
      },
      error: (error) => {
        this.pending.set(null);
        if (error.status === 403 && error.error?.code === 'EMAIL_VERIFICATION_REQUIRED') {
          this.verificationNeeded.set(true);
          this.errorMessage.set('Verify your email address and then log in.');
          return;
        }
        this.errorMessage.set(error.status === 401
          ? 'Invalid email or password.'
          : error.status === 429 || error.status === 503
            ? 'Log in is temporarily limited. Try again shortly.'
            : 'Could not log in. Please try again.');
      },
    });
  }

  resendVerification() {
    if (this.pending()) return;
    this.pending.set('resend');
    this.errorMessage.set('');
    this.verificationNotice.set('');
    this.auth.resendVerification(this.email, this.password).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: () => {
        this.pending.set(null);
        this.verificationNotice.set('Check your inbox for a DemoRoom verification link.');
      },
      error: error => {
        this.pending.set(null);
        this.errorMessage.set(error.status === 409
          ? 'Wait two minutes before requesting another verification email.'
          : error.status === 401 ? 'Check your email and password.' : 'Could not send verification email. Try again shortly.');
      },
    });
  }
}
