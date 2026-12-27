import { HttpClient } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';

@Component({
  imports: [RouterLink],
  template: `
    <main>
      <h1>Help and reporting</h1>
      <p><a routerLink="/copyright">Copyright notices and counter-notices</a></p>
      <p><a routerLink="/privacy">Privacy notice and requests</a></p>
      @if (email(); as address) {
        <p>Contact the team that operates this DemoRoom server at <a [href]="'mailto:' + address">{{ address }}</a>.</p>
        <section>
          <h2>Report a recording or other content</h2>
          <p>Include the title, version, what happened, and enough information for the operator to identify the content. Ask for a private channel if you need to share a recording or private listening link.</p>
        </section>
        <section>
          <h2>Get help with access or privacy</h2>
          <p>Use this contact for account recovery, account data or deletion requests, security issues, and accessibility barriers. For an accessibility issue, describe what you were trying to do and how the page or app behaved. Keep passwords and sign-in codes out of your report.</p>
        </section>
      } @else if (loading()) {
        <p role="status">Loading support contact…</p>
      } @else {
        <p role="status">{{ failed() ? 'Could not load the support contact.' : 'This server has no published support email.' }}</p>
        @if (failed()) {
          <button type="button" class="secondary" (click)="load()">Try again</button>
        }
      }
    </main>
  `,
})
export class Support {
  private readonly http = inject(HttpClient);
  protected readonly email = signal<string | null>(null);
  protected readonly loading = signal(true);
  protected readonly failed = signal(false);

  constructor() {
    this.load();
  }

  protected load() {
    this.loading.set(true);
    this.failed.set(false);
    this.http.get<{ email: string | null }>('/api/support').subscribe({
      next: ({ email }) => {
        this.email.set(email);
        this.loading.set(false);
      },
      error: () => {
        this.failed.set(true);
        this.loading.set(false);
      },
    });
  }
}
