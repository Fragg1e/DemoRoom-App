import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from './app.routes';
import { Playback, Player } from './player';
import { AuthService } from './services/auth';

describe('Listening set playback', () => {
  const token = 's'.repeat(43);
  const api = '/api/listening-sets/shared/' + token;
  const tracks = [
    { id: 'one', title: 'First', versionNumber: 1 },
    { id: 'two', title: 'Second', versionNumber: 4 },
  ];
  const first = api + '/tracks/one/audio/1';
  const second = api + '/tracks/two/audio/4';
  let http: HttpTestingController;
  let harness: RouterTestingHarness;
  let shell: ComponentFixture<Player>;
  let playback: Playback;

  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: [provideRouter(routes), provideHttpClientTesting()] });
    vi.stubGlobal('URL', class extends URL {
      static override createObjectURL = vi.fn().mockReturnValueOnce('blob:first').mockReturnValue('blob:next');
      static override revokeObjectURL = vi.fn();
    });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
    http = TestBed.inject(HttpTestingController);
    TestBed.inject(AuthService).login('a', 'b').subscribe();
    http.expectOne('/api/users/login').flush({ token: 'jwt', user: { id: 'listener' } });
    shell = TestBed.createComponent(Player);
    playback = TestBed.inject(Playback);
    shell.detectChanges();
    harness = await RouterTestingHarness.create('/sets/' + token);
    http.expectOne(api).flush({ title: 'Set', tracks });
    harness.detectChanges();
  });

  afterEach(() => {
    shell.destroy();
    http.verify();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function playAll() {
    const buttons = harness.routeNativeElement!.querySelectorAll('button');
    Array.from(buttons).find(button => button.textContent.trim() === 'Play all')!.click();
    http.expectOne(first).flush(new Blob());
    shell.detectChanges();
  }

  function finish() {
    shell.detectChanges();
    const audio = shell.nativeElement.querySelector('audio') as HTMLAudioElement;
    Object.defineProperty(audio, 'currentSrc', { configurable: true, value: audio.src });
    audio.dispatchEvent(new Event('ended'));
  }

  it('fetches one track at a time, continues across navigation and ends without looping', async () => {
    playAll();
    http.expectNone(second);
    await harness.navigateByUrl('/sets/' + 'b'.repeat(43));
    http.expectOne(r => r.url.endsWith('b'.repeat(43))).flush({ title: 'Other', tracks });
    finish();
    http.expectOne(second).flush(new Blob());
    expect(playback.track()?.mix.title).toBe('Second');
    finish();
    http.expectNone(first);
  });

  it('reports a native media error only for the current source', () => {
    playAll();
    const audio = shell.nativeElement.querySelector('audio') as HTMLAudioElement;
    Object.defineProperty(audio, 'currentSrc', { configurable: true, value: audio.src });
    Object.defineProperty(audio, 'error', { value: { code: 4 } });
    audio.dispatchEvent(new Event('error'));
    shell.detectChanges();
    expect(shell.nativeElement.querySelector('[role=alert]').textContent).toContain('Tap Stop');
    playback.playSet(api, [tracks[1]]);
    http.expectOne(second).flush(new Blob());
    shell.detectChanges();
    expect(shell.nativeElement.querySelector('[role=alert]')).toBeNull();
  });

  it('cancels the next track on Stop', () => {
    playAll();
    finish();
    const next = http.expectOne(second);
    playback.stop();
    expect(next.cancelled).toBe(true);
    expect(playback.track()).toBeNull();
  });

  it('cancels even the first load on sign-out', () => {
    harness.routeNativeElement!.querySelector<HTMLButtonElement>('[aria-label="Play First"]')!.click();
    const pending = http.expectOne(first);
    TestBed.inject(AuthService).logout();
    harness.detectChanges();
    expect(pending.cancelled).toBe(true);
    expect(playback.track()).toBeNull();
  });

  it('uses the newly published version when focus refreshes the queue', () => {
    playAll();
    window.dispatchEvent(new Event('focus'));
    http.expectOne(api + '/tracks/one').flush(tracks[0]);
    http.expectOne(api).flush({ title: 'Set', tracks: [tracks[0], { ...tracks[1], versionNumber: 5 }] });
    finish();
    http.expectOne(api + '/tracks/two/audio/5').flush(new Blob());
    expect(playback.track()?.mix.versionNumber).toBe(5);
  });

  it('refreshes both the pending recording and the rest of the queue on mobile resume', () => {
    harness.routeNativeElement!.querySelector('button')!.click();
    const pending = http.expectOne(first);
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    http.expectNone(api);
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    http.expectOne(api).flush({ title: 'Set', tracks: [{ ...tracks[0], versionNumber: 2 }, tracks[1]] });
    expect(pending.cancelled).toBe(true);
    const replacement = http.expectOne(api + '/tracks/one/audio/2');
    window.dispatchEvent(new Event('focus'));
    http.expectOne(api).flush({ title: 'Set', tracks: [{ ...tracks[0], versionNumber: 2 }, { ...tracks[1], versionNumber: 5 }] });
    replacement.flush(new Blob());
    finish();
    http.expectOne(api + '/tracks/two/audio/5').flush(new Blob());
    expect(playback.track()?.mix.versionNumber).toBe(5);
  });

  it('cancels a pending selection if refresh removes that track', () => {
    harness.routeNativeElement!.querySelector<HTMLButtonElement>('[aria-label="Play Second"]')!.click();
    const pending = http.expectOne(second);
    window.dispatchEvent(new Event('focus'));
    http.expectOne(api).flush({ title: 'Set', tracks: tracks.slice(0, 1) });
    expect(pending.cancelled).toBe(true);
    expect(playback.track()).toBeNull();
  });

  it('does not continue the queue after manual selection', () => {
    playAll();
    harness.routeNativeElement!.querySelector<HTMLButtonElement>('[aria-label="Play First"]')!.click();
    http.expectOne(first).flush(new Blob());
    finish();
    http.expectNone(second);
  });

  it('resumes a set only for a newer available version after a publication race', () => {
    harness.routeNativeElement!.querySelector('button')!.click();
    http.expectOne(first).flush(null, { status: 404, statusText: 'Not Found' });
    harness.detectChanges();
    const updated = [{ ...tracks[0], versionNumber: 2 }, tracks[1]];
    http.expectOne(api).flush({ title: 'Set', tracks: updated });
    http.expectOne(api + '/tracks/one/audio/2').flush(new Blob());
    finish();
    http.expectOne(second).flush(null, { status: 404, statusText: 'Not Found' });
    harness.detectChanges();
    http.expectOne(api).flush({ title: 'Set', tracks: updated });
    http.expectNone(second);
  });

  it('refreshes permissions after the next track becomes unavailable', () => {
    playAll();
    finish();
    http.expectOne(second).flush(null, { status: 404, statusText: 'Not Found' });
    harness.detectChanges();
    http.expectOne(api).flush(null, { status: 404, statusText: 'Not Found' });
    harness.detectChanges();
    expect(playback.track()).toBeNull();
    expect(harness.routeNativeElement!.textContent).not.toContain('Second');
  });
});
