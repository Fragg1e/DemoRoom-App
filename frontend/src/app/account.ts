import { Component, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from './services/auth';

@Component({
  imports: [RouterLink],
  template: `
    @if (auth.currentUser(); as account) {
      <main class="account-page">
        <h1>Account</h1>
        <section class="card">
          <h2>{{ account.username }}</h2>
          <p>{{ account.email }}</p>
          <label>Account ID
            <input #identifier readonly [value]="account.id" (focus)="identifier.select()" />
          </label>
          <button (click)="copy(identifier)">Copy account ID</button>
          <p role="status">{{ message() }}</p>
          <p><a routerLink="/bands">Manage bands</a></p>
          <button (click)="logout()">Log out</button>
        </section>
      </main>
    }
  `,
  styles: '.card { overflow-wrap: anywhere }',
})
export class AccountPage {
  auth = inject(AuthService);
  private router = inject(Router);
  message = signal('');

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
