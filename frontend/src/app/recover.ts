import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { readShareState } from './guards/auth.guard';
import { AuthService } from './services/auth';

@Component({
  imports: [RouterLink],
  template: `
    <main class="auth">
      <section>
        <h1>Recover your account</h1>
        @if (completed()) {
          <p role="status">Password reset. Log in with your new password and generate a new recovery code.</p>
        } @else {
          <p>Use a recovery code you saved from your account settings.</p>
          <form (submit)="$event.preventDefault(); submit(email.value, code, password)">
            <label>Email <input #email required type="email" autocomplete="username" /></label>
            <label>Saved recovery code <input #code required minlength="43" maxlength="43" spellcheck="false"
              autocapitalize="off" autocomplete="one-time-code" /></label>
            <label>New password <input #password required type="password" minlength="12" maxlength="256"
              aria-describedby="recovery-password-hint" autocomplete="new-password" /></label>
            <p id="recovery-password-hint">Use at least 12 characters. Resetting your password ends all sessions and disconnects Windows sync.</p>
            <button type="submit" [disabled]="busy()">Reset password</button>
          </form>
          @if (error()) { <p role="alert">{{ error() }}</p> }
          <p><a routerLink="/support">Get help with a lost recovery code</a></p>
        }
        <a routerLink="/login" [state]="shareState">Back to login</a>
      </section>
    </main>
  `,
})
export class Recover {
  private readonly auth = inject(AuthService);
  private readonly destroy = inject(DestroyRef);
  protected readonly shareState = readShareState();
  protected readonly busy = signal(false);
  protected readonly completed = signal(false);
  protected readonly error = signal('');

  protected submit(email: string, code: HTMLInputElement, password: HTMLInputElement) {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.auth.recover(email, code.value, password.value).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: () => {
        this.auth.logout();
        code.value = '';
        password.value = '';
        this.completed.set(true);
        this.busy.set(false);
      },
      error: (error: HttpErrorResponse) => {
        this.busy.set(false);
        this.error.set(error.status === 400 ? (error.error?.message ?? 'Check your recovery details.') :
          'Could not reset your password. Try again shortly.');
      },
    });
  }
}
