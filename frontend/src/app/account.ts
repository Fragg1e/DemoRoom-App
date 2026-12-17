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
          <header>
            <span aria-hidden="true" class="avatar">{{ account.username.slice(0,1) }}</span>
            <div>
              <h2>{{ account.username }}</h2>
              <span class="muted">{{ account.email }}</span>
            </div>
          </header>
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
    header, footer { display: flex; align-items: center; gap: 1rem; flex-wrap: wrap }
    header { margin-bottom: 2rem }
    header div { flex: 1 1 10rem; min-width: 0 }
    .avatar { width: 3.5rem; height: 3.5rem; font-size: 1.5rem }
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
