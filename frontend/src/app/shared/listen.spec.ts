import { Player } from '../player';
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
  const api = '/api/shared/' + token;
  const mix = { title: 'Moonrise', versionNumber: 1, createdAt: '2026-01-01' };
  const denied = { status: 403, statusText: 'Forbidden' };
  const missing = { status: 404, statusText: 'Not Found' };
  let shell: import('@angular/core/testing').ComponentFixture<Player>;
  function audio() {
    shell.detectChanges();
    return shell.nativeElement.querySelector('audio') as HTMLAudioElement | null;
  }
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
    shell = TestBed.createComponent(Player);
    shell.detectChanges();
    auth.login('user', 'password').subscribe();
    http.expectOne(r => /users\/login/.test(r.url)).flush({ token: 'jwt', user: { id: 'my-account' } });
    harness = await RouterTestingHarness.create('/s/' + token);
    host = harness.routeNativeElement!;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    http.verify();
  });

  function play() {
    http.expectOne(api).flush(mix);
    const request = http.expectOne(api + '/audio/1');
    expect(request.request.headers.get('Authorization')).toBe('Bearer jwt');
    request.flush(new Blob());
    harness.detectChanges();
    http.expectOne(r => r.url.endsWith('/reaction')).flush({counts: {}, mine: null});
    http.expectOne(r => r.url.endsWith('/comments')).flush([]);
    expect(host.querySelector('a[download]')).toBeNull();
    expect(host.textContent).not.toMatch(/download/i);
    expect(audio()?.controls).toBe(false);
    expect(shell.nativeElement.querySelector('[aria-label="Play"]')).toBeTruthy();
    return audio()!;
  }

  it('plays a listen-only link signed out without feedback and clears the player on revocation', async () => {
    http.expectOne(api).flush({}, missing);
    auth.logout();
    await harness.navigateByUrl('/listen/' + token);
    expect(harness.routeNativeElement!.querySelector('a[href^="demoroom:"]')?.getAttribute('href'))
      .toBe('demoroom://open?url=' + encodeURIComponent(window.location.origin + '/listen/' + token));
    const url = '/api/shared/listen/' + token;
    http.expectOne(url).flush(mix);
    const bytes = http.expectOne(url + '/audio/1');
    expect(bytes.request.headers.has('Authorization')).toBe(false);
    bytes.flush(new Blob());
    harness.detectChanges();
    expect(audio()).toBeTruthy();
    expect(harness.routeNativeElement!.querySelector('app-feedback')).toBeNull();
    window.dispatchEvent(new Event('focus'));
    http.expectOne(url).flush({}, missing);
    harness.detectChanges();
    expect(audio()).toBeNull();
    expect(harness.routeNativeElement!.textContent).toContain('Demo unavailable');
  });

  it('offers the Windows handoff on the sign-in screen for private demos', async () => {
    http.expectOne(api).flush({}, missing);
    auth.logout();
    const path = '/s/' + 'b'.repeat(43);
    await harness.navigateByUrl(path, Login);
    expect(harness.routeNativeElement!.querySelector('a[href^="demoroom:"]')?.getAttribute('href'))
      .toBe('demoroom://open?url=' + encodeURIComponent(window.location.origin + path));
    http.expectNone('/api/shared/' + 'b'.repeat(43));
  });

  it('keeps the active mix when opening another link and returning', async () => {
    const player = play();
    player.currentTime = 12;
    await harness.navigateByUrl('/s/' + 'b'.repeat(43));
    http.expectOne(r => /shared\/b+$/.test(r.url)).flush({ ...mix, title: 'Second' });
    harness.detectChanges();
    document.dispatchEvent(new Event('visibilitychange'));
    http.expectOne(r => /shared\/b+$/.test(r.url)).flush({ ...mix, title: 'Second' });
    http.expectOne(api).flush(mix);
    http.expectNone(r => r.url.includes('/audio/'));
    expect(revoke).not.toHaveBeenCalled();
    await harness.navigateByUrl('/s/' + token);
    http.expectOne(api).flush({ ...mix, versionNumber: 2 });
    harness.detectChanges();
    http.expectOne(r => r.url.endsWith('/reaction')).flush({counts: {}, mine: null});
    http.expectOne(api + '/versions/1/comments').flush([]);
    expect(audio()).toBe(player);
    expect(player.currentTime).toBe(12);
    expect(host.textContent).toContain('Play new version');
  });

  it('stops on a denied background check without requesting more audio', async () => {
    play();
    await harness.navigateByUrl('/s/' + 'b'.repeat(43));
    http.expectOne(r => /shared\/b+$/.test(r.url)).flush({}, missing);
    window.dispatchEvent(new Event('focus'));
    http.expectOne(r => /shared\/b+$/.test(r.url)).flush({}, missing);
    http.expectOne(api).flush({}, denied);
    expect(audio()).toBeNull();
    expect(revoke).toHaveBeenCalledWith('blob:first');
  });

  it('releases the recording when stopped and stays stopped on focus', () => {
    play();
    const draft = host.querySelector('textarea')!;
    draft.value = 'Leave the intro';
    draft.dispatchEvent(new Event('input'));
    shell.nativeElement.querySelector('[aria-label="Stop"]').click();
    expect(audio()).toBeNull();
    expect(revoke).toHaveBeenCalledWith('blob:first');
    window.dispatchEvent(new Event('focus'));
    http.expectOne(api).flush(mix);
    harness.detectChanges();
    expect(host.textContent).toContain('Load recording');
    expect(host.querySelector('textarea')?.value).toBe('Leave the intro');
  });

  it('retries the chosen shared audio while preserving the previous track until success', async () => {
    const player = play();
    const other = 'b'.repeat(43);
    const second = api.replace(token, other);
    await harness.navigateByUrl('/s/' + other);
    http.expectOne(second).flush({ ...mix, title: 'Second' });
    harness.detectChanges();
    host.querySelector('button')!.click();
    http.expectOne(second + '/audio/1').error(new ProgressEvent('error'));
    harness.detectChanges();
    host.querySelector<HTMLButtonElement>('[role=alert] button')!.click();
    http.expectOne(second).flush({ ...mix, title: 'Second' });
    expect(audio()).toBe(player);
    expect(player.src).toBe('blob:first');
    http.expectOne(second + '/audio/1').flush(new Blob());
    expect(audio()?.src).toBe('blob:next');
    http.expectOne(second + '/reaction').flush({counts: {}, mine: null});
    http.expectOne(second + '/versions/1/comments').flush([]);
    expect(revoke).toHaveBeenCalledWith('blob:first');
  });

  it('only requests access on click and checks pending access on focus', () => {
    http.expectOne(api).flush({ pending: false }, denied);
    harness.detectChanges();
    expect(audio()).toBeNull();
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
    expect(audio()).toBeNull();
  });

  it('keeps the player and source until the listener accepts a new version', () => {
    const start = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    const player = play();
    expect(player.src).toBe('blob:first');
    expect(host.textContent).toContain(mix.title);
    window.dispatchEvent(new Event('pageshow'));
    http.expectOne(api).flush({ ...mix, versionNumber: 2 });
    harness.detectChanges();
    expect(host.textContent).toContain('Play new version');
    expect(audio()).toBe(player);
    expect(player.src).toBe('blob:first');
    host.querySelector('button')!.click();
    http.expectOne(api + '/audio/2').flush(new Blob());
    harness.detectChanges();
    http.expectOne(r => r.url.endsWith('/comments')).flush([]);
    expect(revoke).toHaveBeenCalledWith('blob:first');
    expect(audio()!.src).toBe('blob:next');
    expect(start).toHaveBeenCalledOnce();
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
    expect(audio()).toBeNull();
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
    expect(audio()).toBeNull();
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
    expect(audio()).toBeTruthy();
  });

  it('clears a revoked recording when returning from another mobile app without a focus event', () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    play();
    document.dispatchEvent(new Event('visibilitychange'));
    http.expectNone(api);
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    http.expectOne(api).flush({ pending: false }, denied);
    harness.detectChanges();
    expect(audio()).toBeNull();
    expect(host.textContent).not.toContain(mix.title);
    expect(revoke).toHaveBeenCalledWith('blob:first');
  });

  it('removes loaded metadata and audio on denied refresh', () => {
    play();
    window.dispatchEvent(new Event('focus'));
    http.expectOne(api).flush({pending: false}, denied);
    harness.detectChanges();
    expect(audio()).toBeNull();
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
    expect(audio()).toBeNull();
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
