import { TestBed } from '@angular/core/testing';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { Playback } from '../player';
import { AuthService } from './auth';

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

  it('clears idle playback when the session expires without further requests', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    try {
      vi.setSystemTime(new Date('2026-12-22T12:00:00Z'));
      TestBed.configureTestingModule({ providers: [provideHttpClientTesting(), provideRouter([])] });
      const auth = TestBed.inject(AuthService);
      const http = TestBed.inject(HttpTestingController);
      const playback = TestBed.inject(Playback);
      const user = { id: 'abc', username: 'Alex', email: 'alex@example.com' };

      auth.login(user.email, 'example password').subscribe();
      const payload = btoa(JSON.stringify({ exp: Date.now() / 1000 + 2 }));
      http.expectOne({ method: 'POST', url: '/api/users/login' })
        .flush({ user, token: 'header.' + payload + '.signature' });
      playback.select('/api/shared/sample', { title: 'Sample', versionNumber: 1 }, true, new Blob(['sample']));
      TestBed.tick();
      vi.advanceTimersByTime(1999);
      expect(playback.track()).not.toBeNull();

      vi.advanceTimersByTime(1);
      TestBed.tick();
      expect(auth.currentUser()).toBeNull();
      expect(auth.token()).toBeNull();
      expect(playback.track()).toBeNull();
      http.verify();
    } finally {
      vi.useRealTimers();
    }
  });
});
