import { Playback } from '../../player';
import { DemoCreate } from '../demo-create/demo-create';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { DemoList } from './demo-list';
import { routes } from '../../app.routes';
import { AuthService } from '../../services/auth';

const api = '/api/';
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
  const demoPage = () => http.expectOne(r => r.url === api + 'demos' && r.params.get('pageSize') === '100');
  const page = () => harness.routeNativeElement!;
  const ordinaryButtons = () => Array.from(page().querySelectorAll<HTMLButtonElement>('button:not([role=menuitem])'));
  const click = (label: string) => ordinaryButtons().find(button => button.textContent.includes(label))!.click();

  beforeEach(async () => {
    TestBed.configureTestingModule({providers: [provideRouter(routes), provideHttpClientTesting()]});
    http = TestBed.inject(HttpTestingController);
    TestBed.inject(AuthService).login('a@b.c', 'password').subscribe();
    request('users/login').flush({ token: 'token', user: { id: 'me', email: 'a@b.c', username: 'Alice' } });
    harness = await RouterTestingHarness.create();
  });
  afterEach(() => http.verify());

  it('opens actions for the requested band with the correct owner and favourite state', async () => {
    await harness.navigateByUrl('/bands');
    directory();
    const [owned, joined] = Array.from(page().querySelectorAll<HTMLElement>('section[data-action-item]'));
    const open = (card: HTMLElement) => {
      card.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'F10', shiftKey: true }));
      harness.detectChanges();
      return Array.from(card.querySelectorAll('[role=menu]:not([hidden]) [role=menuitem]'))
        .map(item => item.textContent?.trim());
    };
    expect(open(owned)).toEqual(expect.arrayContaining(['Open band', 'Edit band', 'Manage members', 'Remove from favourites']));
    expect(open(joined)).toEqual(expect.arrayContaining(['Open band', 'Leave band', 'Favourite']));
    expect(joined.querySelector('[role=menu]')?.textContent).not.toContain('Edit band');
    expect(owned.querySelector('[role=menu]')?.hasAttribute('hidden')).toBe(true);
    expect(page().querySelector('h1')?.textContent).toBe('Bands');
    const favourite = Array.from(joined.querySelectorAll<HTMLButtonElement>('[role=menuitem]'))
      .find(button => button.textContent?.trim() === 'Favourite')!;
    favourite.click();
    request('bands/favourite').flush({ favouriteBandId: 'b' });
    harness.detectChanges();
    expect(open(joined)).toContain('Remove from favourites');
  });

  it('creates a blank release, reopens it and clears the editor on workspace change', async () => {
    await harness.navigateByUrl('/bands/a/releases');
    const url = 'bands/a/releases';
    request(url + '?mixes=selected').flush({ name: 'Quartet', releases: [] });
    harness.detectChanges();
    click('New release');
    request('bands').flush([{ _id: 'a', name: 'Quartet' }]);
    harness.detectChanges();
    click('Save draft');
    const draft = { _id: 'r', canEdit: true, type: 'Single', title: '', artist: '', releaseDate: '' };
    request(url).flush(draft);
    harness.detectChanges();
    click('Untitled');
    harness.detectChanges();
    await harness.fixture.whenStable();
    const title = page().querySelector<HTMLInputElement>('input[name=title]')!;
    title.value = 'Encore';
    title.dispatchEvent(new Event('input'));
    click('Save draft');
    const update = request(url + '/r');
    expect(update.request.body.title).toBe('Encore');
    update.flush({ ...draft, title: 'Encore' });
    harness.detectChanges();
    click('Encore');
    await harness.navigateByUrl('/bands/b/releases');
    request('bands/b/releases?mixes=selected').flush({ name: 'Other', releases: [{ ...draft, title: 'View only', canEdit: false }] });
    harness.detectChanges();
    expect(page().querySelector('form')).toBeNull();
    click('View only');
    harness.detectChanges();
    expect(page().textContent).not.toContain('Save draft');
  });
  function checkPendingInstrument(label: string) {
    const input = page().querySelector<HTMLInputElement>('[aria-label="Other instrument"]')!;
    const submit = Array.from(page().querySelectorAll('button')).find(b => b.textContent.trim() === label)!;
    input.value = 'Koto';
    input.dispatchEvent(new Event('input'));
    harness.detectChanges();
    expect(submit.disabled).toBe(true);
    expect(page().textContent).toContain('Add or clear the instrument');
    input.value = '';
    input.dispatchEvent(new Event('input'));
    harness.detectChanges();
    expect(submit.disabled).toBe(false);
  }

  function directory() {
    request('bands').flush([personal, band, {_id: 'b', name: 'Trio', ownerId: 'other'}]);
    request('bands/favourite').flush({favouriteBandId: 'a'});
    request('bands/invitations').flush([{_id: 'c', name: 'Duo'}]);
    harness.detectChanges();
  }

  it('distinguishes private demos and active link types', async () => {
    await harness.navigateByUrl('/all', DemoList);
    demoPage().flush([0, 1, 2, 3].map(i => ({
      ...demos[0], _id: String(i), shared: i !== 0, approvalLink: !!(i & 1), listenOnlyLink: !!(i & 2),
    })));
    harness.detectChanges();
    expect(Array.from(page().querySelectorAll('.sharing'), el => el.textContent?.trim()))
      .toEqual(['Private', 'Approval required', 'Listen only', 'Approval + listen only']);
  });

  it('shows the first page before the next arrives and searches across both', async () => {
    const component = await harness.navigateByUrl('/all', DemoList);
    demoPage().flush({ items: [demos[0]], before: 'cursor' });
    expect(component.visibleDemos()).toHaveLength(1);
    expect(component.fetchingMore()).toBe(false);
    http.expectNone(r => r.params.has('before'));
    component.search('solo');
    expect(component.fetchingMore()).toBe(true);
    const next = demoPage();
    expect(next.request.params.get('before')).toBe('cursor');
    next.flush({ items: [demos[1]], before: null });
    expect(component.visibleDemos().map(d => d.title)).toEqual(['Solo']);
    expect(component.fetchingMore()).toBe(false);
  });

  it('searches all demos case insensitively and sorts newest first', async () => {
    const component = await harness.navigateByUrl('/all', DemoList);
    demoPage().flush(demos);
    harness.detectChanges();
    expect(component.visibleDemos().map(d => d.title)).toEqual(['Solo', 'Bass mix']);
    const input = page().querySelector('input')!;
    const sort = page().querySelector('select')!;
    for (const order of ['oldest', 'title']) {
      sort.value = order;
      sort.dispatchEvent(new Event('change'));
      expect(component.visibleDemos().map(d => d.title)).toEqual(['Bass mix', 'Solo']);
    }
    input.value = 'bAsS';
    input.dispatchEvent(new Event('input'));
    expect(component.visibleDemos().map(d => d.title)).toEqual(['Bass mix']);
  });

  it.each([['a','Bass mix'], ['gone','Solo']])('opens home for favourite %s', async (id, title) => {
    const component = await harness.navigateByUrl('/', DemoList);
    request('bands/favourite').flush({favouriteBandId: id});
    request('bands').flush([band]);
    if (id === 'gone') request('bands/personal').flush(personal);
    demoPage().flush(demos);
    const releasesPath = 'bands/' + (id === 'gone' ? 'p' : id) + '/releases';
    const release = {
      _id: 'featured', type: 'Album', title: 'Recent album', artist: 'Quartet', revision: 1, crop: null, tracks: [],
    };
    request(releasesPath + '/latest').flush(release);
    harness.detectChanges();
    expect(component.visibleDemos().map(d => d.title)).toEqual([title]);
    const featuredLink = page().querySelector('.featured-release')!.getAttribute('href')!;
    expect(featuredLink).toContain('?release=featured');
    await harness.navigateByUrl(featuredLink);
    request(releasesPath + '?mixes=selected').flush({ name: 'Quartet', releases: [release] });
    harness.detectChanges();
    expect(page().querySelector('[aria-label="Release preview"]')?.textContent).toContain('Recent album');
  });

  it('clears the previous band and cancels stale requests', async () => {
    const component = await harness.navigateByUrl('/bands/a', DemoList);
    request('bands').flush([band]);
    request('bands/a/releases/summary').flush([{
      _id: 'ep', type: 'EP', title: 'After hours', artist: 'Quartet', revision: 1, crop: null,
    }]);
    demoPage().flush(demos);
    harness.detectChanges();
    expect(component.visibleDemos()).toHaveLength(1);
    expect(page().querySelector('.band-release')?.getAttribute('href')).toBe('/bands/a/releases?release=ep');
    await harness.navigateByUrl('/bands/b');
    expect(component.visibleDemos()).toEqual([]);
    const late = request('bands');
    await harness.navigateByUrl('/library');
    expect(late.cancelled).toBe(true);
    request('bands/personal').flush(personal);
    demoPage().flush(demos);
    request('bands/p/releases/latest').flush(null);
  });

  it('edits multiple instruments, retains failed drafts and cancels changes', async () => {
    await harness.navigateByUrl('/account');
    request('users/profile').flush({ bio: '', instruments: [] });
    const press = (label: string) => { harness.detectChanges(); click(label); harness.detectChanges(); };
    press('Edit profile');
    const bio = page().querySelector('textarea')!;
    bio.value = 'Jazz';
    bio.dispatchEvent(new Event('input'));
    press('Bass');
    press('Vocals');
    const custom = page().querySelector<HTMLInputElement>('input[maxlength="40"]')!;
    custom.value = 'Kora';
    custom.dispatchEvent(new Event('input'));
    press('Add instrument');
    press('Save profile');
    const put = request('users/profile');
    const saved = { bio: 'Jazz', instruments: ['Bass', 'Vocals', 'Kora'] };
    expect(put.request.body).toEqual(saved);
    put.flush(null, {status: 500, statusText: 'Error'});
    press('Save profile');
    const retry = request('users/profile');
    expect(retry.request.body).toEqual(saved);
    retry.flush(saved);
    press('Edit profile');
    press('Kora');
    press('Cancel');
    expect(page().textContent).toContain('Kora');
    press('Edit profile');
    for (const instrument of saved.instruments) press(instrument);
    const field = page().querySelector('textarea')!;
    field.value = '';
    field.dispatchEvent(new Event('input'));
    press('Save profile');
    const clear = request('users/profile');
    expect(clear.request.body).toEqual({bio: '', instruments: []});
    clear.flush(clear.request.body);
  });

  it('lets you clear pending text after the last preset fills the selection limit', async () => {
    await harness.navigateByUrl('/account');
    const instruments = Array.from({length: 19}, (_, i) => 'Keys ' + i);
    request('users/profile').flush({ bio: '', instruments });
    harness.detectChanges();
    click('Edit profile');
    harness.detectChanges();
    const custom = page().querySelector<HTMLInputElement>('input[maxlength="40"]')!;
    custom.value = 'Kora';
    custom.dispatchEvent(new Event('input'));
    click('Bass');
    harness.detectChanges();
    expect(custom.matches(':disabled')).toBe(false);
    custom.value = '';
    custom.dispatchEvent(new Event('input'));
    harness.detectChanges();
    click('Save profile');
    const save = request('users/profile');
    expect(save.request.body.instruments).toEqual([...instruments, 'Bass']);
    save.flush(save.request.body);
  });

  it('displays the current identity and selectable account ID', async () => {
    await harness.navigateByUrl('/account');
    request('users/profile').flush({ bio: '', instruments: [] });
    expect(page().textContent).toContain('Alice');
    expect(page().textContent).toContain('a@b.c');
    expect(page().querySelector<HTMLInputElement>('input[readonly]')!.value).toBe('me');
  });

  it('uploads and removes a profile picture with a comment visibility notice', async () => {
    await harness.navigateByUrl('/account');
    request('users/profile').flush({ bio: '', instruments: [] });
    harness.detectChanges();
    expect(page().textContent).toContain('People who can read your comments');
    const input = page().querySelector<HTMLInputElement>('input[type=file]')!;
    expect(input).toBeTruthy();
    Object.defineProperty(input, 'files', { value: [new File(['sample'], 'photo.png')] });
    input.dispatchEvent(new Event('change'));
    const upload = request('users/profile/photo');
    expect(upload.request.method).toBe('PUT');
    expect(upload.request.body.get('photo').name).toBe('photo.png');
    upload.flush(null, { status: 204, statusText: 'No Content' });
    harness.detectChanges();
    request('users/profile/photo').flush(new Blob(['photo'], { type: 'image/jpeg' }));
    harness.detectChanges();
    expect(page().querySelector('header img')).toBeTruthy();
    click('Remove picture');
    const remove = request('users/profile/photo');
    expect(remove.request.method).toBe('DELETE');
    remove.flush(null, { status: 204, statusText: 'No Content' });
    harness.detectChanges();
    expect(page().querySelector('header img')).toBeNull();
  });

  it('explains per-band profile sharing on Account', async () => {
    await harness.navigateByUrl('/account');
    request('users/profile').flush({ bio: '', instruments: [] });
    harness.detectChanges();
    expect(page().textContent).toContain('private by default');
    expect(page().textContent).toContain("each band's lineup");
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
    mockDialog();
    click('Accept');
    request('users/profile').flush({ instruments: ['Kora'] });
    harness.detectChanges();
    click('Join band');
    http.expectNone(api + 'bands/c/accept');
    click('Kora');
    harness.detectChanges();
    checkPendingInstrument('Join band');
    click('Join band');
    const join = request('bands/c/accept');
    harness.detectChanges();
    expect(page().querySelector('app-instrument-picker input:disabled')).toBeTruthy();
    expect(page().querySelector('app-instrument-picker button:enabled')).toBeNull();
    join.flush(null);
    directory();
  });

  it('links duplicate names by id and edits a missing part', async () => {
    await harness.navigateByUrl('/bands/a/lineup');
    const roster = { name: 'One', ownerId: 'me', mine: { instruments: [], shareMembership: false, shareProfile: false },
      members: ['me','x'].map(_id => ({ _id, username: 'Alice', instruments: [] })) };
    request('bands/a/members').flush(roster);
    harness.detectChanges();
    expect(page().textContent).toContain('Not specified');
    for (const id of ['me','x']) expect(page().querySelector('a[href="/bands/a/lineup/'+id+'"]')).toBeTruthy();
    click('Add instruments');
    request('users/profile').flush({ instruments: [] });
    harness.detectChanges();
    click('Bass');
    harness.detectChanges();
    checkPendingInstrument('Save');
    click('Save');
    const edit = request('bands/a/membership');
    harness.detectChanges();
    expect(page().querySelectorAll('input:disabled')).toHaveLength(3);
    expect(page().querySelector('fieldset button:enabled')).toBeNull();
    expect(edit.request.body).toEqual({ ...roster.mine, instruments: ['Bass'] });
    edit.flush(null);
    request('bands/a/members').flush(roster);
    await harness.navigateByUrl('/bands/a/lineup/x');
    request('bands/a/members/x').flush({ username: 'Alice', bands: [{ ...band, instruments: ['Kora'] }] });
    harness.detectChanges();
    expect(page().textContent).toContain('Kora');
    expect(page().querySelector('a[href="/bands/a/lineup"]')).toBeTruthy();
  });

  it('only lets owners manage members and asks before removal', async () => {
    await harness.navigateByUrl('/bands');
    directory();
    expect(ordinaryButtons().filter(button => button.textContent.trim() === 'Leave band')).toHaveLength(1);
    click('Manage members');
    request('bands/a/members').flush({members: [{_id: 'me', username: 'Alice'}, {_id:'x',username:'Bob'}], invitations: []});
    harness.detectChanges();
    expect(ordinaryButtons().filter(button => button.textContent.trim() === 'Remove')).toHaveLength(1);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    click('Remove');
    expect(confirm).toHaveBeenCalled();
    confirm.mockRestore();
  });
  it('shows an empty personal library with a direct upload link', async () => {
    await harness.navigateByUrl('/library');
    request('bands/personal').flush(personal);
    demoPage().flush([demos[0]]);
    request('bands/p/releases/latest').flush(null);
    harness.detectChanges();
    expect(page().querySelector('h1')!.textContent).toBe('My demos');
    expect(page().textContent).toContain('No demos yet');
    expect(page().querySelector('a[href="/demos/new"]')!.textContent).toContain('Upload demo');
  });

  it('links to band demos with version, date, sharing status and scoped upload', async () => {
    await harness.navigateByUrl('/bands');
    directory();
    const link = page().querySelector('a[href="/bands/a"]')!;
    expect(link.textContent).toBe('Quartet');
    await harness.navigateByUrl(link.getAttribute('href')!);
    request('bands').flush([band]);
    request('bands/a/releases/summary').flush([]);
    demoPage().flush(demos);
    harness.detectChanges();
    expect(page().textContent).not.toContain('Solo');
    const card = page().querySelector('a[href="/demos/1?band=a"]')!;
    expect(card.textContent).toContain('Version 2');
    expect(card.textContent).toContain('Shared');
    expect(card.querySelector('time')!.getAttribute('datetime')).toBe('2026-03-01');
    expect(page().querySelector('a[href="/demos/new?band=a"]')).toBeTruthy();
  });

  it('distinguishes personal uploads from identically named band destinations', async () => {
    await harness.navigateByUrl('/demos/new');
    request('bands').flush(['aaa111', 'bbb111'].map(_id => ({ ...band, _id, name: 'My demos' })));
    request('bands/personal').flush(personal);
    harness.detectChanges();
    const labels = Array.from(page().querySelectorAll('option'), o => o.textContent.trim());
    expect(labels.slice(1)).toEqual([
      'Personal · My demos',
      'Band · My demos (aaa111)',
      'Band · My demos (bbb111)',
    ]);
  });

  it('keeps the upload destination and back link in sync on route reuse', async () => {
    const form = await harness.navigateByUrl('/demos/new?band=a', DemoCreate);
    request('bands').flush([band, personal]);
    request('bands/personal').flush(personal);
    harness.detectChanges();
    const select = () => page().querySelector('select')!;
    expect(select().value).toBe('a');
    expect(select().options).toHaveLength(3);
    expect(page().querySelector('a[href="/bands/a"]')).toBeTruthy();
    await harness.navigateByUrl('/demos/new?band=gone');
    expect(select().value).toBe('');
    expect(page().textContent).toContain('Band unavailable');
    await harness.navigateByUrl('/demos/new');
    expect(select().value).toBe('p');
    expect(page().querySelector('a[href="/library"]')).toBeTruthy();
    select().value = 'a';
    select().dispatchEvent(new Event('change'));
    form.createForm.patchValue({ title: 'Mix', description: 'Take' });
    form.selectedFile = new File([], 'mix.mp3', { type: 'audio/mpeg' });
    form.onSubmit();
    const post = request('demos');
    expect(post.request.body.get('bandId')).toBe('a');
    post.flush(null, { status: 400, statusText: 'Bad request' });
  });

  it('selects the account ID for manual copy when clipboard access fails', async () => {
    await harness.navigateByUrl('/account');
    request('users/profile').flush({ bio: '', instruments: [] });
    const writeText = vi.fn().mockRejectedValue(new Error('Permission denied'));
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    try {
      click('Copy account ID');
      await harness.fixture.whenStable();
      harness.detectChanges();
      expect(writeText).toHaveBeenCalledWith('me');
      const input = page().querySelector<HTMLInputElement>('input[readonly]')!;
      expect(input.selectionStart).toBe(0);
      expect(input.selectionEnd).toBe(input.value.length);
      expect(page().textContent).toContain('Copy the selected ID manually');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('signs out from the account page', async () => {
    await harness.navigateByUrl('/account');
    request('users/profile').flush({ bio: '', instruments: [] });
    click('Log out');
    await harness.fixture.whenStable();
    expect(TestBed.inject(AuthService).currentUser()).toBeNull();
    expect(page().querySelector('input[type=password]')).toBeTruthy();
  });

  it.each([403, 200])('checks playback after leaving a band and respects HTTP %i', async status => {
    await harness.navigateByUrl('/bands');
    directory();
    const playback = TestBed.inject(Playback);
    const url = api + 'demos/1';
    playback.track.set({ api: url, shared: false, url: 'blob:first', bytes: new Blob(),
      mix: { title: 'Song', versionNumber: 1 } });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    click('Leave band');
    confirm.mockRestore();
    http.expectNone(url);
    request('bands/b/leave').flush(null);
    directory();
    http.expectOne(url).flush({}, { status, statusText: status === 403 ? 'Forbidden' : 'OK' });
    expect(!!playback.track()).toBe(status === 200);
  });

  function mockDialog() {
    // jsdom exposes the element but does not implement modal methods.
    const dialog = page().querySelector('dialog')!;
    dialog.showModal = () => { dialog.open = true; };
    dialog.close = () => { dialog.open = false; };
    return dialog;
  }

  it('allows creation from an empty list and restores focus on Escape', async () => {
    await harness.navigateByUrl('/bands');
    request('bands').flush([personal]);
    request('bands/favourite').flush({ favouriteBandId: null });
    request('bands/invitations').flush([]);
    harness.detectChanges();
    const dialog = mockDialog();
    click('Create band');
    request('users/profile').flush({ instruments: [] });
    expect(dialog.open).toBe(true);
    expect(document.activeElement).toBe(dialog.querySelector('input'));
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(dialog.open).toBe(false);
    expect(document.activeElement?.textContent).toContain('Create band');
  });

  it('offers editing only for owned bands and keeps drafts on failure', async () => {
    await harness.navigateByUrl('/bands');
    directory();
    expect(ordinaryButtons().filter(button => button.textContent.trim() === 'Edit band')).toHaveLength(1);
    mockDialog();
    const open = () => {
      click('Edit band');
      harness.detectChanges();
      const input = page().querySelector('dialog input') as HTMLInputElement;
      expect(input.value).toBe('Quartet');
      expect(document.activeElement).toBe(input);
      return input;
    };
    open().value = 'discard';
    click('Cancel');
    harness.detectChanges();
    expect(document.activeElement?.textContent).toContain('Edit band');
    const input = open();
    input.value = '   ';
    click('Save');
    http.expectNone(api + 'bands/a');
    input.value = ' Five ';
    click('Save');
    click('Save');
    const patch = request('bands/a');
    expect(patch.request.method).toBe('PATCH');
    expect(patch.request.body).toEqual({ name: 'Five' });
    patch.flush({ message: 'Unavailable' }, { status: 404, statusText: 'Missing' });
    harness.detectChanges();
    expect(input.value).toBe(' Five ');
    expect(page().querySelector('dialog')?.textContent).toContain('Unavailable');
    click('Save');
    request('bands/a').flush({ ...band, name: 'Five' });
    harness.detectChanges();
    expect(page().querySelector('h2 a')?.textContent).toContain('Five');
  });

  it('creates a band, selects a favourite, declines an invite and leaves a band', async () => {
    await harness.navigateByUrl('/bands');
    directory();
    mockDialog();
    expect(page().querySelector('dialog[open]')).toBeNull();
    click('Create band');
    request('users/profile').flush({ instruments: [] });
    harness.detectChanges();
    page().querySelector('input')!.value = '  New band ';
    click('Save');
    http.expectNone(api + 'bands');
    click('Bass');
    click('Vocals');
    harness.detectChanges();
    checkPendingInstrument('Save');
    click('Save');
    const create = request('bands');
    harness.detectChanges();
    expect(page().querySelector('app-instrument-picker input:disabled')).toBeTruthy();
    expect(page().querySelector('app-instrument-picker button:enabled')).toBeNull();
    expect(create.request.body).toEqual({ name: 'New band', instruments: ['Bass','Vocals'] });
    create.flush({ ...band, _id: 'new', name: 'New band' });
    harness.detectChanges();
    expect(page().textContent).toContain('New band');
    page().querySelector<HTMLButtonElement>('[aria-pressed=false]')!.click();
    const put = request('bands/favourite');
    expect(put.request.body).toEqual({ favouriteBandId: 'b' });
    put.flush({ favouriteBandId: 'b' });
    harness.detectChanges();
    click('Decline');
    request('bands/c/decline').flush(null);
    directory();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    click('Leave band');
    confirm.mockRestore();
    request('bands/b/leave').flush(null);
    directory();
  });

  it('creates a link through the invite icon, cancels an older invitation and removes a member', async () => {
    await harness.navigateByUrl('/bands');
    directory();
    const member = { _id: 'x', username: 'Bob' };
    const roster = (invitations: typeof member[]) => {
      request('bands/a/members').flush({ members: [member], invitations });
      harness.detectChanges();
    };
    page().querySelector<HTMLElement>('[aria-label="Invite by link"]')!.click();
    click('Create invite link');
    request('bands/a/invite-link').flush({ path: '/join/example' });
    harness.detectChanges();
    expect(page().querySelector<HTMLInputElement>('app-band-invite-link input')?.value).toContain('/join/example');
    click('Manage members');
    roster([{ _id: 'y', username: 'Charlie' }]);
    click('Cancel invitation');
    request('bands/a/invitations/y').flush(null);
    roster([]);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    click('Remove');
    confirm.mockRestore();
    request('bands/a/members/x').flush(null);
    roster([]);
  });
});
