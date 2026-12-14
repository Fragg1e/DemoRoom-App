import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { DemoDetail } from './demo-detail';
import { AuthService } from '../../services/auth';
import { routes } from '../../app.routes';
import { vi } from 'vitest';

describe('DemoDetail', () => {
  const demosUrl = 'http://localhost:3000/api/demos';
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
    http.expectOne('http://localhost:3000/api/users/login').flush({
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

  it('disposes of a loaded player as soon as the route changes demos', async () => {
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
    http.expectOne(`${versionsUrl}/1/comments`).flush([]);
    const button = harness.routeNativeElement?.querySelector<HTMLButtonElement>(
      'button[aria-label="Load recording for version 1"]',
    );
    expect(button).toBeTruthy();
    button?.click();
    http.expectOne(`${versionsUrl}/1/audio`).flush(new Blob(['sample'], { type: 'audio/mpeg' }));
    harness.detectChanges();
    expect(harness.routeNativeElement?.querySelector('audio')).toBeTruthy();

    expect(await harness.navigateByUrl('/demos/def', DemoDetail)).toBe(component);

    expect(component.demo()).toBeNull();
    expect(harness.routeNativeElement?.textContent).toContain('Loading demo');
    expect(harness.routeNativeElement?.querySelector('audio')).toBeNull();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:first-take');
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
});
