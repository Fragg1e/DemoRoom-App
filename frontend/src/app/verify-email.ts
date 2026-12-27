import { DOCUMENT } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { afterNextRender, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AuthService } from './services/auth';

@Component({
  imports: [RouterLink],
  template: `
    <main class="auth">
      <section>
        <h1>Verify your email</h1>
        @if (verified()) {
          <p role="status">Email verified. You can now log in to DemoRoom.</p>
          <p>If you were opening a listening link, return to that tab and log in there.</p>
        } @else if (declined()) {
          <p role="status">The pending signup was canceled.</p>
        } @else if (hasCode) {
          <p>Enter your DemoRoom password to confirm this email address. Use this link only if you requested verification.</p>
          <form (submit)="$event.preventDefault(); verify(password)">
            <label>Password
              <input #password required type="password" maxlength="256" autocomplete="current-password" />
            </label>
            <button type="submit" [disabled]="busy()">Verify email</button>
          </form>
          <details>
            <summary>I did not request this signup</summary>
            <p>You can cancel a brand-new signup made with your email address while it is awaiting verification.</p>
            <button type="button" class="secondary" [disabled]="busy()" (click)="decline()">Cancel pending signup</button>
          </details>
          @if (error()) { <p role="alert">{{ error() }}</p> }
        } @else {
          <p>This link is missing a verification code. You can request a new email from the log-in page.</p>
        }
        <a routerLink="/login">Go to login</a>
      </section>
    </main>
  `,
  styles: `
    details { margin-block: .5rem }
    summary { min-height: 2.75rem; align-content: center; cursor: pointer }
    a { display: inline-flex; min-height: 2.75rem; align-items: center }
  `,
})
export class VerifyEmail {
  private readonly auth = inject(AuthService);
  private readonly destroy = inject(DestroyRef);
  private readonly code = inject(ActivatedRoute).snapshot.fragment ?? '';
  protected readonly hasCode = /^[A-Za-z0-9_-]{43}$/.test(this.code);
  protected readonly verified = signal(false);
  protected readonly declined = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  constructor() {
    const window = inject(DOCUMENT).defaultView;
    afterNextRender(() => {
      if (window?.location.hash) window.history.replaceState(window.history.state, '', window.location.pathname);
    });
  }

  protected verify(password: HTMLInputElement) {
    if (this.busy() || !this.hasCode) return;
    this.busy.set(true);
    this.error.set('');
    this.auth.verifyEmail(this.code, password.value).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: () => {
        password.value = '';
        this.verified.set(true);
        this.busy.set(false);
      },
      error: (error: HttpErrorResponse) => {
        this.busy.set(false);
        this.error.set(error.status === 400 ? (error.error?.message ?? 'Check your link and password.') :
          'Could not verify your email. Try again shortly.');
      },
    });
  }

  protected decline() {
    if (this.busy() || !this.hasCode) return;
    this.busy.set(true);
    this.error.set('');
    this.auth.declineSignup(this.code).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: () => {
        this.declined.set(true);
        this.busy.set(false);
      },
      error: (error: HttpErrorResponse) => {
        this.busy.set(false);
        this.error.set(error.status === 400 ? (error.error?.message ?? 'This signup is no longer pending.') :
          'Could not cancel this signup. Try again shortly.');
      },
    });
  }
}
