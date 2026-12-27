import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { map, of, switchMap } from 'rxjs';
import { readShareState } from '../guards/auth.guard';
import { AuthService } from '../services/auth';

@Component({
  selector: 'app-register',
  imports: [FormsModule, RouterLink, MatFormFieldModule, MatInputModule],
  template: `
    <main class="auth">
      <section>
        <h1>Create an account</h1>
        <p>Read the <a routerLink="/privacy">privacy notice</a> for information about your account data.</p>

        @if (verificationRequired()) {
          <p role="status">Check your inbox for a DemoRoom verification link. If you already have an account or need another link, go to the log-in page.</p>
        } @else {
        <form #registerForm="ngForm" (ngSubmit)="errorMessage.set(''); registerForm.valid && submit()">
          <mat-form-field appearance="outline">
            <mat-label>Username</mat-label>
            <input
              matInput
              id="register-username"
              name="username"
              autocomplete="nickname"
              [(ngModel)]="username"
              required
              [pattern]="usernamePattern"
              maxlength="100"
            />
            <mat-error>Enter a username.</mat-error>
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
              #emailField="ngModel"
              required
              email
            />
            <mat-error>{{ emailField.hasError('required') ? 'Enter your email address.' : 'Enter a valid email address.' }}</mat-error>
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
            <mat-error>Enter a password between 12 and 256 characters.</mat-error>
          </mat-form-field>
          <p id="password-hint">Use at least 12 characters. Several unrelated words work well.</p>

          <button
            type="submit"
            [disabled]="submitting()"
          >
            {{ submitting() ? 'Creating account…' : 'Create account' }}
          </button>

          @if (errorMessage()) {
            <p role="alert">{{ errorMessage() }}</p>
          } @else if (registerForm.submitted && registerForm.invalid) {
            <p role="alert">Check the highlighted fields to continue.</p>
          }
        </form>
        }

        <a routerLink="/login" [state]="shareState" class="login-link">Back to login</a>
      </section>
    </main>
  `,
})
export class Register {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  username = '';
  protected readonly usernamePattern = /\S/;
  readonly shareState = readShareState();
  email = '';
  password = '';
  readonly submitting = signal(false);
  readonly errorMessage = signal('');
  protected readonly verificationRequired = signal(false);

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
      switchMap(result => {
        accountCreated = true;
        return result && 'verificationRequired' in result ? of(true) :
          this.auth.login(email, password).pipe(map(() => false));
      }),
    ).subscribe({
      next: verificationRequired => {
        this.submitting.set(false);
        this.password = '';
        if (verificationRequired) {
          this.verificationRequired.set(true);
          return;
        }
        void this.router.navigateByUrl(this.shareState.returnTo ?? '/');
      },
      error: (error) => {
        this.submitting.set(false);

        if (accountCreated) {
          this.errorMessage.set('Your account was created. Log in to continue.');
        } else if (error.status === 409) {
          this.errorMessage.set('An account already uses that email. Try logging in.');
        } else if (error.status === 403) {
          this.errorMessage.set('Account registration is closed.');
        } else if (error.status === 429 || error.status === 503) {
          this.errorMessage.set('Account registration is temporarily limited. Try again shortly.');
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
