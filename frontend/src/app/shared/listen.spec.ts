import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Login } from '../login/login';
import { routes } from '../app.routes';
import { AuthService } from '../services/auth';
import { authInterceptor } from '../services/api-credentials';

describe('Shared demo', () => {
  const token = 'a'.repeat(43);
  const api = 'http://localhost:3000/api/shared/' + token;
  const mix = { title: 'Moonrise', versionNumber: 1, createdAt: '2026-01-01' };
  const denied = { status: 403, statusText: 'Forbidden' };
  const missing = { status: 404, statusText: 'Not Found' };
  let http: HttpTestingController;
  let harness: RouterTestingHarness;
  let host: HTMLElement;
  let auth: AuthService;
  let revoke: (url: string) => void;

  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: [
      provideRouter(routes), provideHttpClient(withInterceptors([authInterceptor])), provideHttpClientTesting(),
    ] });
    revoke = vi.fn();
    vi.stubGlobal('URL', class extends URL {
      static override createObjectURL = vi.fn<() => string>().mockReturnValueOnce('blob:first').mockReturnValue('blob:next');
      static override revokeObjectURL(url: string) { revoke(url); }
    });
    http = TestBed.inject(HttpTestingController);
    auth = TestBed.inject(AuthService);
    auth.login('user', 'password').subscribe();
    http.expectOne(r => /users\/login/.test(r.url)).flush({ token: 'jwt', user: { id: 'my-account' } });
    harness = await RouterTestingHarness.create('/s/' + token);
    host = harness.routeNativeElement!;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    http.verify();
  });

  function play() {
    http.expectOne(api).flush(mix);
    const audio = http.expectOne(api + '/audio/1');
    expect(audio.request.headers.get('Authorization')).toBe('Bearer jwt');
    audio.flush(new Blob());
    harness.detectChanges();
    http.expectOne(r => r.url.endsWith('/reaction')).flush({counts: {}, mine: null});
    http.expectOne(r => r.url.endsWith('/comments')).flush([]);
    expect(host.querySelector('a[download]')).toBeNull();
    expect(host.textContent).not.toMatch(/download/i);
    expect(host.querySelector('audio')?.getAttribute('controlslist')).toBe('nodownload');
    return host.querySelector('audio')!;
  }

  it('only requests access on click and checks pending access on focus', () => {
    http.expectOne(api).flush({ pending: false }, denied);
    harness.detectChanges();
    expect(host.querySelector('audio')).toBeNull();
    expect(host.textContent).toContain('my-account');
    expect(host.textContent).toContain('Request access');
    http.expectNone(api + '/request');
    host.querySelector('button')!.click();
    http.expectOne({ method: 'POST', url: api + '/request' }).flush(null, {status: 202, statusText: 'Accepted'});
    harness.detectChanges();
    expect(host.textContent).toContain('Pending');
    window.dispatchEvent(new Event('focus'));
    http.expectOne(api).flush({ pending: true }, denied);
    harness.detectChanges();
    expect(host.textContent).toContain('Pending');
    expect(host.querySelector('audio')).toBeNull();
  });

  it('keeps the player and source until the listener accepts a new version', () => {
    const player = play();
    expect(player.src).toBe('blob:first');
    expect(host.textContent).toContain(mix.title);
    window.dispatchEvent(new Event('pageshow'));
    http.expectOne(api).flush({ ...mix, versionNumber: 2 });
    harness.detectChanges();
    expect(host.textContent).toContain('Play new version');
    expect(host.querySelector('audio')).toBe(player);
    expect(player.src).toBe('blob:first');
    host.querySelector('button')!.click();
    http.expectOne(api + '/audio/2').flush(new Blob());
    harness.detectChanges();
    http.expectOne(r => r.url.endsWith('/comments')).flush([]);
    expect(revoke).toHaveBeenCalledWith('blob:first');
    expect(host.querySelector('audio')!.src).toBe('blob:next');
  });

  it('rechecks metadata after a publication race and clears revoked audio', () => {
    http.expectOne(api).flush(mix);
    http.expectOne(api + '/audio/1').flush(null, missing);
    http.expectOne(api).flush({ ...mix, versionNumber: 2 });
    http.expectOne(api + '/audio/2').flush(new Blob());
    harness.detectChanges();
    http.expectOne(r => r.url.endsWith('/reaction')).flush({counts: {}, mine: null});
    http.expectOne(r => r.url.endsWith('/comments')).flush([]);
    window.dispatchEvent(new Event('focus'));
    http.expectOne(api).flush({}, missing);
    harness.detectChanges();
    expect(revoke).toHaveBeenCalledWith('blob:first');
    expect(host.textContent).toContain('Demo unavailable');
    expect(host.textContent).not.toContain(mix.title);
    expect(host.querySelector('audio')).toBeNull();
  });

  it('cancels the previous link on reused routes and clears on logout', async () => {
    const previous = http.expectOne(api);
    await harness.navigateByUrl('/s/' + 'b'.repeat(43));
    expect(previous.cancelled).toBe(true);
    http.expectOne(r => /shared\/b+$/.test(r.url)).flush(mix);
    http.expectOne(r => /audio\/1/.test(r.url)).flush(new Blob());
    harness.detectChanges();
    http.expectOne(r => r.url.endsWith('/reaction')).flush({counts: {}, mine: null});
    http.expectOne(r => r.url.endsWith('/comments')).flush([]);
    auth.logout();
    harness.detectChanges();
    expect(revoke).toHaveBeenCalledWith('blob:first');
    expect(host.querySelector('audio')).toBeNull();
  });

  it('updates a still-loading mix on focus and ignores the earlier request', () => {
    http.expectOne(api).flush(mix);
    const old = http.expectOne(api + '/audio/1');
    window.dispatchEvent(new Event('focus'));
    http.expectOne(api).flush({ ...mix, versionNumber: 2 });
    expect(old.cancelled).toBe(true);
    http.expectOne(api + '/audio/2').flush(new Blob());
    harness.detectChanges();
    http.expectOne(r => r.url.endsWith('/reaction')).flush({counts: {}, mine: null});
    http.expectOne(r => r.url.endsWith('/comments')).flush([]);
    expect(host.textContent).toContain('Version 2');
  });

  it('recovers when an audio failure is followed by a newer version', () => {
    http.expectOne(api).flush(mix);
    http.expectOne(api + '/audio/1').error(new ProgressEvent('error'));
    harness.detectChanges();
    host.querySelector('button')!.click();
    http.expectOne(api).flush({ ...mix, versionNumber: 2 });
    http.expectOne(api + '/audio/2').flush(new Blob());
    harness.detectChanges();
    http.expectOne(r => r.url.endsWith('/reaction')).flush({counts: {}, mine: null});
    http.expectOne(r => r.url.endsWith('/comments')).flush([]);
    expect(host.querySelector('audio')).toBeTruthy();
  });

  it('removes loaded metadata and audio on denied refresh', () => {
    play();
    window.dispatchEvent(new Event('focus'));
    http.expectOne(api).flush({pending: false}, denied);
    harness.detectChanges();
    expect(host.querySelector('audio')).toBeNull();
    expect(host.textContent).not.toContain(mix.title);
    expect(revoke).toHaveBeenCalledWith('blob:first');
  });

  it('clears loaded audio immediately and checks pending state on an audio denial', () => {
    play();
    window.dispatchEvent(new Event('focus'));
    http.expectOne(api).flush({ ...mix, versionNumber: 2 });
    harness.detectChanges();
    host.querySelector('button')!.click();
    http.expectOne(api + '/audio/2').flush(new Blob(['{"pending":true}']), denied);
    harness.detectChanges();
    expect(revoke).toHaveBeenCalledWith('blob:first');
    expect(host.querySelector('audio')).toBeNull();
    expect(host.textContent).not.toContain(mix.title);
    http.expectOne(api).flush({pending: true}, denied);
    harness.detectChanges();
    expect(host.textContent).toContain('Pending');
    expect(host.textContent).not.toContain('Request access');
  });

  it('offers retry on failure and preserves the link when the session expires', async () => {
    http.expectOne(api).error(new ProgressEvent('error'));
    harness.detectChanges();
    expect(host.textContent).toContain('Retry');
    host.querySelector('button')!.click();
    http.expectOne(api).flush(null, {status: 401, statusText: 'Unauthorized'});
    await harness.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/login');
    (harness.routeDebugElement!.componentInstance as Login).submit();
    http.expectOne(r => r.url.endsWith('/users/login')).flush({ token: 'new', user: { id: 'my-account' } });
    await harness.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/s/' + token);
    http.expectOne(api).flush({}, missing);
  });
});
