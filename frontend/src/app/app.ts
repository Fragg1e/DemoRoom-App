import { Player } from './player';
import { DOCUMENT } from '@angular/common';
import { afterRenderEffect, Component, computed, effect, ElementRef, inject, linkedSignal, signal, viewChild } from '@angular/core';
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
  private readonly pageContent = viewChild<ElementRef<HTMLElement>>('pageContent');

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
    afterRenderEffect(() => {
      const navigation = this.router.lastSuccessfulNavigation();
      const previous = navigation?.previousNavigation?.finalUrl;
      if (previous && navigation?.finalUrl?.toString().split(/[?#]/)[0] !== previous.toString().split(/[?#]/)[0]) {
        this.pageContent()?.nativeElement.focus();
      }
    });
  }

  protected toggleDarkMode(): void {
    this.darkMode.update((enabled) => !enabled);
  }

  protected logOut(): void {
    void this.auth.logout().then(() => this.router.navigateByUrl('/login'));
  }
}
