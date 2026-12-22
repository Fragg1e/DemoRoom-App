import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { switchMap } from 'rxjs';
import { readShareState } from '../guards/auth.guard';
import { AuthService } from '../services/auth';

@Component({
  selector: 'app-register',
  imports: [FormsModule, RouterLink, MatFormFieldModule, MatInputModule],
  template: `
    <main class="auth">
      <section>
        <h1>Create an account</h1>

        <form #registerForm="ngForm" (ngSubmit)="submit()">
          <mat-form-field appearance="outline">
            <mat-label>Username</mat-label>
            <input
              matInput
              id="register-username"
              name="username"
              autocomplete="nickname"
              [(ngModel)]="username"
              required
              maxlength="100"
            />
          </mat-form-field>

          <mat-form-field appearance="outline">
            <mat-label>Email</mat-label>
            <input
              matInput
              id="register-email"
              name="email"
              type="email"
              autocomplete="username"
              [(ngModel)]="email"
              required
              email
            />
          </mat-form-field>

          <mat-form-field appearance="outline">
            <mat-label>Password</mat-label>
            <input
              matInput
              id="register-password"
              name="password"
              type="password"
              autocomplete="new-password"
              aria-describedby="password-hint"
              [(ngModel)]="password"
              required
              minlength="12"
              maxlength="256"
            />
          </mat-form-field>
          <p id="password-hint">Use at least 12 characters. Several unrelated words work well.</p>

          <button
            type="submit"
            [disabled]="registerForm.invalid || !username.trim() || submitting()"
          >
            {{ submitting() ? 'Creating account…' : 'Create account' }}
          </button>

          @if (errorMessage()) {
            <p role="alert">{{ errorMessage() }}</p>
          }
        </form>

        <a routerLink="/login" [state]="shareState" class="login-link">Back to login</a>
      </section>
    </main>
  `,
})
export class Register {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  username = '';
  readonly shareState = readShareState();
  email = '';
  password = '';
  readonly submitting = signal(false);
  readonly errorMessage = signal('');

  submit(): void {
    if (this.submitting()) {
      return;
    }

    this.submitting.set(true);
    this.errorMessage.set('');

    const email = this.email.trim();
    const password = this.password;
    let accountCreated = false;
    this.auth.register(this.username.trim(), email, password).pipe(
      switchMap(() => {
        accountCreated = true;
        return this.auth.login(email, password);
      }),
    ).subscribe({
      next: () => {
        this.submitting.set(false);
        void this.router.navigateByUrl(this.shareState.returnTo ?? '/');
      },
      error: (error) => {
        this.submitting.set(false);

        if (accountCreated) {
          this.errorMessage.set('Your account was created. Log in to continue.');
        } else if (error.status === 409) {
          this.errorMessage.set('An account already uses that email. Try logging in.');
        } else if (error.status === 400) {
          const passwordIssue = error.error?.errors?.find?.(
            (issue: { path?: string[] }) => issue.path?.join('.') === 'body.password',
          );
          this.errorMessage.set(passwordIssue?.message ?? 'Check your username, email, and password and try again.');
        } else {
          this.errorMessage.set('Could not create your account. Please try again.');
        }
      },
    });
  }
}
