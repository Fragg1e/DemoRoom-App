import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { DemoList } from './demo-list';
import { routes } from '../../app.routes';
import { AuthService } from '../../services/auth';

const api = 'http://localhost:3000/api/';
const band = { _id: 'a', name: 'Quartet', ownerId: 'me' };
const personal = { _id: 'p', name: 'My demos', personal: true };
const demos = [
  { _id: '1', title: 'Bass mix', bandId: 'a', updatedAt: '2026-03-01', shared: true, currentVersionNumber: 2 },
  { _id: '2', title: 'Solo', bandId: 'p', updatedAt: '2026-04-01' },
];

describe('Workspace', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;
  const request = (path: string) => http.expectOne(api + path);
  const page = () => harness.routeNativeElement!;
  const click = (label: string) => Array.from(page().querySelectorAll('button'))
    .find(button => button.textContent.includes(label))!.click();

  beforeEach(async () => {
    TestBed.configureTestingModule({providers: [provideRouter(routes), provideHttpClientTesting()]});
    http = TestBed.inject(HttpTestingController);
    TestBed.inject(AuthService).login('a@b.c', 'password').subscribe();
    request('users/login').flush({ token: 'token', user: { id: 'me', email: 'a@b.c', username: 'Alice' } });
    harness = await RouterTestingHarness.create();
  });
  afterEach(() => http.verify());

  function directory() {
    request('bands').flush([personal, band, {_id: 'b', name: 'Trio', ownerId: 'other'}]);
    request('bands/favourite').flush({favouriteBandId: 'a'});
    request('bands/invitations').flush([{_id: 'c', name: 'Duo'}]);
    harness.detectChanges();
  }

  it('searches all demos case insensitively and sorts newest first', async () => {
    const component = await harness.navigateByUrl('/all', DemoList);
    request('demos').flush(demos);
    harness.detectChanges();
    expect(component.visibleDemos().map(d => d.title)).toEqual(['Solo', 'Bass mix']);
    const input = page().querySelector('input')!;
    input.value = 'bAsS';
    input.dispatchEvent(new Event('input'));
    expect(component.visibleDemos().map(d => d.title)).toEqual(['Bass mix']);
  });

  it.each([['a','Bass mix'], ['gone','Solo']])('opens home for favourite %s', async (id, title) => {
    const component = await harness.navigateByUrl('/', DemoList);
    request('bands/favourite').flush({favouriteBandId: id});
    request('bands').flush([band]);
    if (id === 'gone') request('bands/personal').flush(personal);
    request('demos').flush(demos);
    expect(component.visibleDemos().map(d => d.title)).toEqual([title]);
  });

  it('clears the previous band and cancels stale requests', async () => {
    const component = await harness.navigateByUrl('/bands/a', DemoList);
    request('bands').flush([band]);
    request('demos').flush(demos);
    expect(component.visibleDemos()).toHaveLength(1);
    await harness.navigateByUrl('/bands/b');
    expect(component.visibleDemos()).toEqual([]);
    const late = request('bands');
    await harness.navigateByUrl('/library');
    expect(late.cancelled).toBe(true);
    request('bands/personal').flush(personal);
    request('demos').flush(demos);
  });

  it('displays the current identity and selectable account ID', async () => {
    await harness.navigateByUrl('/account');
    expect(page().textContent).toContain('Alice');
    expect(page().textContent).toContain('a@b.c');
    expect(page().querySelector('input')!.value).toBe('me');
  });

  it('excludes personal, toggles favourites and refreshes after accepting', async () => {
    await harness.navigateByUrl('/bands');
    directory();
    expect(page().textContent).not.toContain('My demos');
    page().querySelector<HTMLButtonElement>('[aria-pressed=true]')!.click();
    const put = request('bands/favourite');
    expect(put.request.body).toEqual({favouriteBandId: null});
    put.flush({favouriteBandId: null});
    harness.detectChanges();
    expect(page().querySelector('[aria-pressed=true]')).toBeNull();
    click('Accept');
    request('bands/c/accept').flush(null);
    directory();
  });

  it('only lets owners manage members and asks before removal', async () => {
    await harness.navigateByUrl('/bands');
    directory();
    expect(page().textContent?.match(/Leave band/g)).toHaveLength(1);
    click('Manage members');
    request('bands/a/members').flush({members: [{_id: 'me', username: 'Alice'}, {_id:'x',username:'Bob'}], invitations: []});
    harness.detectChanges();
    expect(page().textContent?.match(/Remove/g)).toHaveLength(1);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    click('Remove');
    expect(confirm).toHaveBeenCalled();
    confirm.mockRestore();
  });
});
