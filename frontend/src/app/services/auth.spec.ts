import { TestBed } from '@angular/core/testing';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { NavigationEnd, provideRouter, Router } from '@angular/router';
import { filter, firstValueFrom } from 'rxjs';
import { Playback } from '../player';
import { AuthService } from './auth';

@Component({ template: '' })
class TestPage {}

describe('AuthService', () => {
  it('stores the signed-in user and clears the session on logout', () => {
    TestBed.configureTestingModule({ providers: [provideHttpClientTesting()] });
    const service = TestBed.inject(AuthService);
    const http = TestBed.inject(HttpTestingController);

    const user = { id: 'abc', username: 'Alex', email: 'alex@example.com' };
    const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 60 }));
    const token = 'header.' + payload + '.signature';
    service.login(user.email, 'example password').subscribe();
    http.expectOne({ method: 'POST', url: '/api/users/login' }).flush({ user, token });
    expect(service.token()).toBe(token);
    expect(service.currentUser()).toEqual(user);
    service.logout();
    expect(service.isAuthenticated()).toBe(false);
    expect(service.currentUser()).toBeNull();
    http.verify();
  });

  it('clears idle playback and preserves the listening link when the session expires', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    try {
      vi.setSystemTime(new Date('2026-12-22T12:00:00Z'));
      TestBed.configureTestingModule({
        providers: [provideHttpClientTesting(), provideRouter([
          { path: 's/:token', component: TestPage },
          { path: 'login', component: TestPage },
        ])],
      });
      const auth = TestBed.inject(AuthService);
      const http = TestBed.inject(HttpTestingController);
      const playback = TestBed.inject(Playback);
      const router = TestBed.inject(Router);
      const user = { id: 'abc', username: 'Alex', email: 'alex@example.com' };
      const sharedPath = '/s/' + 'a'.repeat(43);

      auth.login(user.email, 'example password').subscribe();
      const payload = btoa(JSON.stringify({ exp: Date.now() / 1000 + 2 }));
      http.expectOne({ method: 'POST', url: '/api/users/login' })
        .flush({ user, token: 'header.' + payload + '.signature' });
      await router.navigateByUrl(sharedPath);
      playback.select('/api/shared/sample', { title: 'Sample', versionNumber: 1 }, true, new Blob(['sample']));
      TestBed.tick();
      vi.advanceTimersByTime(1999);
      expect(playback.track()).not.toBeNull();

      const loginNavigation = firstValueFrom(router.events.pipe(filter(event => event instanceof NavigationEnd)));
      vi.advanceTimersByTime(1);
      await loginNavigation;
      TestBed.tick();
      expect(auth.currentUser()).toBeNull();
      expect(auth.token()).toBeNull();
      expect(playback.track()).toBeNull();
      expect(router.url).toBe('/login');
      expect(router.lastSuccessfulNavigation()?.extras.state).toEqual({ returnTo: sharedPath });
      http.verify();
    } finally {
      vi.useRealTimers();
    }
  });
});
