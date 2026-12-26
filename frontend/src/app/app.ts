import { Player } from './player';
import { DOCUMENT } from '@angular/common';
import { Component, computed, effect, inject, linkedSignal, signal } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { shareState } from './guards/share-state';
import { AuthService } from './services/auth';

@Component({
  imports: [Player, RouterLink, RouterLinkActive, RouterOutlet],
  selector: 'app-root',
  styleUrl: './app.css',
  templateUrl: './app.html',
})
export class App {
  private readonly document = inject(DOCUMENT);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  protected readonly loginState = computed(() =>
    shareState(this.router.lastSuccessfulNavigation()?.extras.state?.['returnTo'])
  );
  protected readonly darkMode = signal(false);
  protected readonly currentUser = this.auth.currentUser;
  protected readonly menuOpen = linkedSignal({
    source: this.router.lastSuccessfulNavigation,
    computation: () => false,
  });

  constructor() {
    effect(() => {
      this.document.documentElement.dataset['theme'] =
        this.darkMode() ? 'dark' : 'light';
    });
  }

  protected toggleDarkMode(): void {
    this.darkMode.update((enabled) => !enabled);
  }

  protected logOut(): void {
    this.auth.logout();
    void this.router.navigateByUrl('/login');
  }
}
