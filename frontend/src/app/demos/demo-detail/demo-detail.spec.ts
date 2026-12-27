import { Player } from '../../player';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { DemoDetail } from './demo-detail';
import { AuthService } from '../../services/auth';
import { routes } from '../../app.routes';
import { vi } from 'vitest';

describe('DemoDetail', () => {
  const demosUrl = '/api/demos';
  const firstDemo = { _id: 'abc', title: 'First take', description: 'Live', userId: 'member' };
  let component: DemoDetail;
  let harness: RouterTestingHarness;
  let http: HttpTestingController;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), provideHttpClientTesting()],
    });

    http = TestBed.inject(HttpTestingController);
    TestBed.inject(AuthService).login('member@example.com', 'password').subscribe();
    http.expectOne('/api/users/login').flush({
      token: 'token',
      user: { id: 'member', username: 'Member', email: 'member@example.com' },
    });

    harness = await RouterTestingHarness.create();
    component = await harness.navigateByUrl('/demos/abc', DemoDetail);
    http.expectOne(`${demosUrl}/abc`).flush(firstDemo);
    harness.detectChanges();
  });

  afterEach(() => {
    http.verify();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('should create', () => {
    http.expectOne(`${demosUrl}/abc/versions`).flush([]);
    expect(component).toBeTruthy();
  });

  it('loads the published mix from the library play action using the current version ID', async () => {
    http.expectOne(`${demosUrl}/abc/versions`).flush([]);
    await harness.navigateByUrl('/demos/def?action=play', DemoDetail);
    http.expectOne(`${demosUrl}/def`).flush({ ...firstDemo, _id: 'def', currentVersionId: 'published' });
    harness.detectChanges();
    const url = `${demosUrl}/def/versions`;
    http.expectOne(url).flush([
      { _id: 'published', versionNumber: 1 },
      { _id: 'later', versionNumber: 2 },
    ]);
    http.expectOne(url + '/1/audio').flush(new Blob(['fixture']));
  });

  it('keeps the demo without sending a request when cancelled', () => {
    http.expectOne(`${demosUrl}/abc/versions`).flush([]);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    component.deleteDemo();
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('First take'));
    expect(component.demo()?.title).toBe('First take');
    expect(component.saving()).toBe(false);
  });

  it('deletes the demo after confirmation', () => {
    http.expectOne(`${demosUrl}/abc/versions`).flush([]);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.spyOn(component.router, 'navigate').mockResolvedValue(true);
    component.deleteDemo();
    http.expectOne({ method: 'DELETE', url: `${demosUrl}/abc` })
      .flush(null, { status: 204, statusText: 'No Content' });
    expect(component.demo()).toBeNull();
    expect(component.router.navigate).toHaveBeenCalledWith(['/']);
  });

  it('keeps a loaded player across demo routes and visibility changes', async () => {
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', class extends URL {
      static override createObjectURL = vi.fn().mockReturnValue('blob:first-take');
      static override revokeObjectURL = revokeObjectURL;
    });

    const versionsUrl = `${demosUrl}/abc/versions`;
    http.expectOne(versionsUrl).flush([
      { _id: 'take1', versionNumber: 1, audioPath: 'take1.mp3', changeNote: 'First take' },
    ]);
    harness.detectChanges();
    http.expectNone(`${versionsUrl}/1/comments`);
    const button = harness.routeNativeElement?.querySelector<HTMLButtonElement>(
      'button[aria-label="Load recording for version 1"]',
    );
    expect(button).toBeTruthy();
    button?.click();
    http.expectOne(`${versionsUrl}/1/audio`).flush(new Blob(['sample'], { type: 'audio/mpeg' }));
    harness.detectChanges();
    const shell = TestBed.createComponent(Player);
    shell.detectChanges();
    const player = shell.nativeElement.querySelector('audio');
    player.currentTime = 14;
    document.dispatchEvent(new Event('visibilitychange'));
    http.expectOne(`${demosUrl}/abc`).flush({ _id: 'abc' });

    expect(await harness.navigateByUrl('/demos/def', DemoDetail)).toBe(component);

    expect(component.demo()).toBeNull();
    expect(harness.routeNativeElement?.textContent).toContain('Loading demo');
    expect(harness.routeNativeElement?.querySelector('audio')).toBeNull();
    shell.detectChanges();
    expect(shell.nativeElement.querySelector('audio')).toBe(player);
    expect(player.currentTime).toBe(14);
    expect(revokeObjectURL).not.toHaveBeenCalled();
    http.expectOne(`${demosUrl}/def`).flush({ _id: 'def', title: 'Second demo', description: 'Different take' });
    harness.detectChanges();
    http.expectOne(`${demosUrl}/def/versions`).flush([]);
    expect(harness.routeNativeElement?.querySelector('h1')?.textContent).toBe('Second demo');
  });

  it('cancels a superseded demo read', async () => {
    http.expectOne(`${demosUrl}/abc/versions`).flush([]);
    await harness.navigateByUrl('/demos/def', DemoDetail);
    const superseded = http.expectOne(`${demosUrl}/def`);

    await harness.navigateByUrl('/demos/ghi', DemoDetail);
    expect(superseded.cancelled).toBe(true);
    http.expectOne(`${demosUrl}/ghi`).flush({ _id: 'ghi', title: 'Third demo', description: 'New take' });
    harness.detectChanges();
    http.expectOne(`${demosUrl}/ghi/versions`).flush([]);
  });

  it.each(['edit', 'delete'])('clears a pending %s when switching demos', async (operation) => {
    http.expectOne(`${demosUrl}/abc/versions`).flush([]);
    if (operation === 'edit') {
      component.editForm.controls.title.setValue('Edited take');
      component.saveDemo();
    } else {
      vi.spyOn(window, 'confirm').mockReturnValue(true);
      component.deleteDemo();
    }
    const pending = http.expectOne(`${demosUrl}/abc`);

    await harness.navigateByUrl('/demos/def', DemoDetail);
    expect(pending.cancelled).toBe(true);
    expect(component.saving()).toBe(false);
    expect(component.saveMessage()).toBeNull();
    http.expectOne(`${demosUrl}/def`).flush({ _id: 'def', title: 'Second demo', description: 'Different take' });
    harness.detectChanges();
    http.expectOne(`${demosUrl}/def/versions`).flush([]);
  });
  describe('owner sharing', () => {
    const url = `${demosUrl}/abc/share`;
    const path = '/s/' + 'a'.repeat(43);
    const host = () => harness.routeNativeElement!;
    function button(label: string) {
      harness.detectChanges();
      return Array.from(host().querySelectorAll('button')).find(b => b.textContent.trim() === label);
    }

    beforeEach(() => {
      http.expectOne(`${demosUrl}/abc/versions`).flush([]);
      button('Share')!.click();
      harness.detectChanges();
    });

    function openActive() {
      http.expectOne({ method: 'GET', url }).flush({ path });
      return http.expectOne(url + '/listeners');
    }

    it('keeps listen-only links opt-in, separate and revocable for personal demos', () => {
      http.expectOne(url).flush({ path: null, listenPath: null });
      vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
      button('Create listen-only link')!.click();
      http.expectNone(url + '/listen');
      button('Create listen-only link')!.click();
      const listenPath = '/listen/' + 'b'.repeat(43);
      http.expectOne({ method: 'PUT', url: url + '/listen' }).flush({ path: listenPath });
      expect(button('Enable sharing')).toBeTruthy();
      expect(host().querySelector<HTMLInputElement>('[aria-label="Listen-only link"]')!.value).toBe(location.origin + listenPath);
      button('Disable listen-only link')!.click();
      http.expectOne({ method: 'DELETE', url: url + '/listen' }).flush(null, { status: 204, statusText: 'No Content' });
      expect(button('Create listen-only link')).toBeTruthy();
    });

    it('enables once, copies twice and keeps the link through a new upload', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal('navigator', { clipboard: { writeText } });
      http.expectOne({ method: 'GET', url }).flush({ path: null });
      button('Enable sharing')!.click();
      http.expectOne({ method: 'PUT', url }).flush({ path });
      http.expectOne(url + '/listeners').flush([]);
      button('Copy link')!.click();
      await Promise.resolve();
      const file = host().querySelector<HTMLInputElement>('input[type=file]')!;
      Object.defineProperty(file, 'files', { value: [new File(['sample'], 'mix.mp3')] });
      host().querySelector<HTMLTextAreaElement>('.upload-panel textarea')!.value = 'New mix';
      button('Upload version')!.click();
      http.expectOne({ method: 'POST', url: demosUrl + '/abc/versions' })
        .flush({ _id: 'take2', versionNumber: 2 });
      button('Copy link')!.click();
      http.expectNone(demosUrl + '/abc/versions/2/comments');
      expect(host().textContent).toContain('Version 2');
      expect(writeText).toHaveBeenCalledTimes(2);
      expect(writeText).toHaveBeenLastCalledWith(location.origin + path);
    });

    it('selects the URL when clipboard access fails and clears it only on successful revoke', async () => {
      vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error()) } });
      openActive().flush([]);
      button('Copy link')!.click();
      await Promise.resolve();
      const link = host().querySelector<HTMLInputElement>('input[readonly]')!;
      expect(link.value).toBe(location.origin + path);
      expect(link.selectionEnd).toBe(link.value.length);
      expect(link.selectionStart).toBe(0);
      vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
      button('Stop sharing')!.click();
      http.expectNone(url);
      button('Stop sharing')!.click();
      http.expectOne({ method: 'DELETE', url }).flush(null, { status: 500, statusText: 'Error' });
      harness.detectChanges();
      expect(host().contains(link)).toBe(true);
      button('Stop sharing')!.click();
      http.expectOne({ method: 'DELETE', url }).flush(null);
      harness.detectChanges();
      expect(host().textContent).toContain('Private');
      expect(host().contains(link)).toBe(false);
    });

    it('refreshes requests, approves by ID and removes an approved listener', () => {
      const user = { id: 'account-17', username: 'River' };
      openActive().flush([]);
      button('Refresh')!.click();
      openActive().flush([{ ...user, status: 'pending' }]);
      button('Approve')!.click();
      expect(host().textContent).toContain(user.username);
      expect(host().textContent).toContain(user.id);
      expect(button('Approve')?.disabled).toBe(true);
      const listener = url + '/listeners/' + user.id;
      http.expectOne({ method: 'PUT', url: listener }).flush(null);
      http.expectOne(url + '/listeners').flush([{ ...user, status: 'approved' }]);
      expect(button('Approve')).toBeUndefined();
      expect(host().textContent).toContain('Approved');
      button('Remove')!.click();
      http.expectOne({ method: 'DELETE', url: listener }).flush(null);
      http.expectOne(url + '/listeners').flush([]);
      harness.detectChanges();
      expect(host().textContent).not.toContain(user.id);
    });

    it('clears stale actions when the list fails after approval and allows a refresh', () => {
      const user = { id: 'guest', username: 'River' };
      openActive().flush([{ ...user, status: 'pending' }]);
      button('Approve')!.click();
      http.expectOne(url + '/listeners/guest').flush(null);
      http.expectOne(url + '/listeners').flush(null, { status: 500, statusText: 'Error' });
      expect(button('Approve')).toBeUndefined();
      expect(host().querySelector('[role=alert]')?.textContent).toContain('Refresh');
      button('Refresh')!.click();
      openActive().flush([{ ...user, status: 'approved' }]);
      expect(button('Remove')).toBeDefined();
      expect(host().querySelector('[role=alert]')).toBeNull();
    });

    it('cancels listener reads on navigation and hides sharing from non-creators', async () => {
      const pending = openActive();
      await harness.navigateByUrl('/demos/def', DemoDetail);
      expect(pending.cancelled).toBe(true);
      http.expectOne(demosUrl + '/def').flush({ ...firstDemo, _id: 'def', userId: 'other' });
      expect(button('Share')).toBeUndefined();
      http.expectOne(demosUrl + '/def/versions').flush([]);
      expect(host().querySelector('input[readonly]')).toBeNull();
    });
  });
});
