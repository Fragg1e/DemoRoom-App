import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { of } from 'rxjs';
import { dominantCoverColors, Releases } from './releases';
import { Playback, Player } from './player';
import { AuthService } from './services/auth';

const url = '/api/bands/workspace/releases';
const demo = {
  _id: 'demo', title: 'Source title', currentVersionId: 'mix-2',
  versions: [{ _id: 'mix-2', versionNumber: 2, durationSeconds: 127.5 }, { _id: 'mix-1', versionNumber: 1 }],
};
type Release = NonNullable<Parameters<Releases['open']>[0]>;
const row: Release & { revision: number } = { _id: 'release', type: 'Single', revision: 3, title: '', artist: '', releaseDate: '', canEdit: true, tracks: [], crop: null };

describe('Release preview palette', () => {
  it('keeps predominantly black artwork black even with a small bright accent', () => {
    const pixels = Uint8ClampedArray.from([
      ...Array.from({ length: 19 }, () => [6, 6, 6, 255]).flat(), 240, 40, 30, 255,
    ]);
    expect(dominantCoverColors(pixels)).toEqual({ primary: 'rgb(6 6 6)', secondary: 'rgb(6 6 6)' });
  });

  it('keeps two substantial colors distinct and ignores fully transparent pixels', () => {
    const pixels = Uint8ClampedArray.from([
      200, 30, 40, 255, 202, 30, 42, 255, 30, 110, 220, 255, 0, 0, 0, 0,
    ]);
    expect(dominantCoverColors(pixels)).toEqual({ primary: 'rgb(201 30 41)', secondary: 'rgb(30 110 220)' });
  });
});

describe('Releases editor', () => {
  function editor(release = row, bands: { _id: string; name: string }[] = []) {
    const fixture = TestBed.createComponent(Releases);
    const http = TestBed.inject(HttpTestingController);
    http.expectOne(url + '?mixes=selected').flush({ personal: false, name: 'Band', demos: [demo], releases: [release] });
    fixture.componentInstance.open(release);
    http.expectOne('/api/bands').flush(bands);
    fixture.detectChanges();
    return { fixture, http };
  }

  beforeEach(() => TestBed.configureTestingModule({
    providers: [
      provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: 'workspace' })) } },
    ],
  }));

  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    vi.unstubAllGlobals();
  });

  it('shows the band dropdown on open and assigns the release to the selected band on save', async () => {
    const { fixture, http } = editor(row, [
      { _id: 'workspace', name: 'Band' },
      { _id: 'destination', name: 'Other band' },
    ]);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    await fixture.whenStable();
    const host: HTMLElement = fixture.nativeElement;
    const dropdown = host.querySelector<HTMLSelectElement>('select[name=releaseWorkspace]')!;
    expect(dropdown.value).toBe('workspace');
    expect(Array.from(dropdown.options, option => option.textContent?.trim())).toEqual(['Band', 'Other band']);

    dropdown.value = 'destination';
    dropdown.dispatchEvent(new Event('change'));
    http.expectOne('/api/bands/destination/releases?mixes=selected').flush({ demos: [] });
    host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    const save = http.expectOne({ method: 'PUT', url: url + '/release' });
    expect(save.request.body.destinationBandId).toBe('destination');
    save.flush(row);
    expect(navigate).toHaveBeenCalledWith(
      ['/bands', 'destination', 'releases'], { queryParams: { release: row._id } },
    );
  });

  it('displays the saved revision of a release cover and keeps a fallback if it is unavailable', () => {
    const fixture = TestBed.createComponent(Releases);
    const http = TestBed.inject(HttpTestingController);
    const create = vi.fn(() => 'blob:saved-cover');
    const revoke = vi.fn();
    vi.stubGlobal('URL', class extends URL {
      static override createObjectURL = create;
      static override revokeObjectURL = revoke;
    });
    http.expectOne(url + '?mixes=selected').flush({
      name: 'Band', demos: [], releases: [
        { ...row, type: 'Album', title: 'Featured', automaticCover: true },
        { ...row, _id: 'missing', crop: { x: .5, y: .5, zoom: 1 } },
      ],
    });
    fixture.detectChanges();
    http.expectOne(url + '/release/cover?revision=3').flush(new Blob(['image'], { type: 'image/jpeg' }));
    http.expectOne(url + '/missing/cover?revision=3').flush(null, { status: 404, statusText: 'Missing' });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.release-row img')?.getAttribute('src')).toBe('blob:saved-cover');
    expect(fixture.nativeElement.querySelector('.release-row:nth-child(2) .disc')).toBeTruthy();
    fixture.destroy();
    expect(revoke).toHaveBeenCalledWith('blob:saved-cover');
  });

  it('loads older mix options once on demand and keeps the selected mix', () => {
    const {fixture, http} = editor({...row, tracks: [{title:'Track', demoId: demo._id, versionId:'mix-2'}]});
    const component = fixture.componentInstance;
    const source = {...demo, partial:true, versions: demo.versions.slice(0,1)};
    component.catalogue.update(c => c && {...c, demos:[source]});
    fixture.detectChanges();
    http.expectNone('/api/demos/demo/versions');
    component.loadMixes(source);
    component.loadMixes(source);
    http.expectOne('/api/demos/demo/versions').flush([...demo.versions].reverse());
    expect(source.versions).toEqual(demo.versions);
    expect(component.draft()?.tracks[0].versionId).toBe('mix-2');
  });

  it('requests the saved mix and matching cover revision, then stops on permission loss', async () => {
    const { fixture, http } = editor({
      ...row, type: 'EP', title: 'Night', crop: { x: .5, y: .5, zoom: 1 },
      tracks: [{ title: 'One', demoId: demo._id, versionId: 'mix-1' }],
    });
    const root: HTMLElement = fixture.nativeElement;
    http.expectOne(url + '/release/cover/source').flush(null, { status: 404, statusText: 'Missing' });
    fixture.componentInstance.draft()!.tracks[0].versionId = 'mix-2';
    const dialog = root.querySelector('dialog')!;
    dialog.showModal = vi.fn();
    const exportButton = [...root.querySelectorAll<HTMLButtonElement>('.preview-entry button')]
      .find(button => button.textContent.trim() === 'Export to Music')!;
    exportButton.click();
    fixture.detectChanges();
    expect(dialog.textContent).toContain('Prepare ZIP');
    dialog.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    http.expectOne(url + '/release/cover?revision=3').flush(new ArrayBuffer(8));
    const request = await vi.waitFor(() => http.expectOne('/api/demos/demo/versions/1/download'));
    request.flush(null, { status: 403, statusText: 'Forbidden' });
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(dialog.textContent).toContain('Export failed');
    });
    expect(dialog.querySelector('a[download]')).toBeNull();
  });

  it('moves a working title with the keyboard-accessible controls and saves the selected mix', async () => {
    const { fixture, http } = editor({
      ...row, tracks: [{ title: 'Release title', demoId: demo._id, versionId: 'mix-1' }, { title: 'Working title' }],
    });
    const form: HTMLElement = fixture.nativeElement;
    await fixture.whenStable();
    const move = form.querySelector<HTMLButtonElement>('[aria-label="Move track 2 up"]')!;
    expect(move.disabled).toBe(false);
    move.click();
    fixture.detectChanges();
    await fixture.whenStable();
    const tracks = [...form.querySelectorAll<HTMLInputElement>('.track-title')];
    expect(tracks.map(track => track.value)).toEqual(['Working title', 'Release title']);
    fixture.componentInstance.save(fixture.componentInstance.draft()!);
    const request = http.expectOne(url + '/release');
    expect(request.request.body.revision).toBe(3);
    expect(request.request.body.tracks).toEqual([
      { title: 'Working title' }, { title: 'Release title', demoId: 'demo', versionId: 'mix-1' },
    ]);
    request.flush(row);
  });

  it('keeps unsaved changes on conflict until the user reloads the latest draft', () => {
    const { fixture, http } = editor({ ...row, tracks: [{ title: 'Unsaved title' }] });
    const component = fixture.componentInstance;
    const form: HTMLElement = fixture.nativeElement;
    component.save(component.draft()!);
    http.expectOne(url + '/release').flush({}, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(component.draft()?.tracks[0].title).toBe('Unsaved title');
    const reload = [...form.querySelectorAll('button')].find(button => button.textContent.includes('Discard edits and load latest'))!;
    reload.click();
    http.expectOne(url + '?mixes=selected').flush({
      personal: false, name: 'Band', demos: [demo],
      releases: [{ ...row, revision: 4, tracks: [{ title: 'Saved by another editor' }] }],
    });
    expect(component.draft()?.tracks[0].title).toBe('Saved by another editor');
  });

  it('labels a mix that is no longer available and allows removal', async () => {
    const { fixture } = editor({ ...row, tracks: [{ title: 'Survives', demoId: 'missing', versionId: 'missing' }] });
    const form: HTMLElement = fixture.nativeElement;
    expect(form.textContent).toContain('Source demo unavailable');
    form.querySelector<HTMLButtonElement>('[aria-label="Remove track 1"]')!.click();
    fixture.detectChanges();
    expect(form.textContent).not.toContain('Source demo unavailable');
    expect(form.querySelector('.track-title')).toBeNull();
  });

  it('previews an accepted upload without posting it and submits the crop with the source file', () => {
    const { fixture, http } = editor();
    const component = fixture.componentInstance;
    const upload = new File(['image'], 'cover.png', { type: 'image/png' });
    vi.stubGlobal('URL', class extends URL {
      static override createObjectURL = vi.fn(() => 'blob:cover');
      static override revokeObjectURL = vi.fn();
    });
    const form: HTMLElement = fixture.nativeElement;
    const input = form.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(input, 'files', { value: [upload] });
    input.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(form.querySelector('.crop-frame img')?.getAttribute('src')).toBe('blob:cover');
    http.expectNone(url + '/release');
    component.save(component.draft()!);
    const request = http.expectOne(url + '/release');
    expect(request.request.body.get('artwork')).toEqual(upload);
    expect(JSON.parse(request.request.body.get('draft')).crop).toEqual({ x: .5, y: .5, zoom: 1 });
    request.flush(row);
  });
});

describe('Streaming preview', () => {
  function preview(release = row) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
        { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: 'workspace' })) } },
      ],
    });
    const fixture = TestBed.createComponent(Releases);
    const http = TestBed.inject(HttpTestingController);
    http.expectOne(url + '?mixes=selected').flush({ personal: false, name: 'Band', demos: [demo], releases: [release] });
    fixture.componentInstance.open(release);
    http.expectOne('/api/bands').flush([]);
    fixture.detectChanges();
    const host: HTMLElement = fixture.nativeElement;
    const button = (label: string) => [...host.querySelectorAll('button')].find(item => item.textContent.trim() === label);
    const open = button('Preview');
    expect(open).toBeDefined();
    open!.click();
    fixture.detectChanges();
    return { fixture, host, button, http, mockup: () => host.querySelector('.stream-preview')! };
  }

  it('switches service and screen size independently', () => {
    const { fixture, button, mockup } = preview();
    expect(mockup().getAttribute('data-service')).toBe('apple');
    expect(mockup().getAttribute('data-size')).toBe('desktop');
    button('Spotify')!.click();
    button('Phone')!.click();
    fixture.detectChanges();
    expect(mockup().getAttribute('data-service')).toBe('spotify');
    expect(mockup().getAttribute('data-size')).toBe('phone');
    button('Apple Music')!.click();
    fixture.detectChanges();
    expect(mockup().getAttribute('data-size')).toBe('phone');
  });

  it('reflects unsaved edits live and keeps them when returning to the editor', async () => {
    const { fixture, host, button, mockup, http } = preview();
    await fixture.whenStable();
    const title = host.querySelector<HTMLInputElement>('input[name=title]')!;
    title.value = 'Updated without saving';
    title.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(mockup().querySelector('h3')?.textContent).toBe('Updated without saving');
    button('Back to editor')!.click();
    fixture.detectChanges();
    expect(host.querySelector<HTMLInputElement>('input[name=title]')?.value).toBe(title.value);
    expect(host.querySelector('.stream-preview')).toBeNull();
    http.verify();
  });

  it('shows placeholders for an incomplete release and absent cover art', () => {
    const { mockup } = preview();
    expect(mockup().textContent).toContain('Untitled');
    expect(mockup().textContent).toContain('Uncredited');
    expect(mockup().textContent).toContain('No date');
    expect(mockup().textContent).toContain('No tracks yet');
    expect(mockup().querySelectorAll('[aria-label="No cover art"]')).toHaveLength(1);
  });

  it('keeps the full title and renders tracks in their current draft order', () => {
    const title = 'Longtitle'.repeat(17);
    const { fixture, host, mockup } = preview({
      ...row, type: 'EP', title, artist: 'Sample artist', releaseDate: '2026-12-22',
      tracks: [{ title: 'First' }, { title: 'Second', demoId: 'demo', versionId: 'mix-2' }, { title: '' }],
    });
    expect(mockup().querySelector('h3')?.textContent).toBe(title);
    expect(mockup().textContent).toContain('Sample artist');
    expect(mockup().textContent).toContain('EP');
    expect(mockup().textContent).toContain('2026-12-22');
    host.querySelector<HTMLButtonElement>('[aria-label="Move track 2 up"]')!.click();
    fixture.detectChanges();
    expect([...mockup().querySelectorAll('tbody .stream-track-title')].map(track => track.textContent.trim())).toEqual([
      'Second', 'First', 'Untitled track',
    ]);
    expect(mockup().querySelector('td.stream-duration')?.textContent?.trim()).toBe('2:07');
  });

  function playablePreview() {
    const result = preview({
      ...row, type: 'Album', tracks: [
        { title: 'Pinned first', demoId: demo._id, versionId: 'mix-1' },
        { title: 'Working title' },
        { title: 'Second', demoId: demo._id, versionId: 'mix-2' },
      ],
    });
    TestBed.inject(AuthService).login('a', 'b').subscribe();
    result.http.expectOne('/api/users/login').flush({ token: 'jwt', user: { id: 'member' } });
    result.fixture.detectChanges();
    return { ...result, playback: TestBed.inject(Playback) };
  }

  it('plays the selected mixes in album order and skips entries without audio', () => {
    const { button, http, playback, mockup } = playablePreview();
    expect(mockup().textContent).toContain('No mix selected');
    button('Play all')!.click();
    http.expectOne('/api/demos/demo/versions/1/audio').flush(new Blob(['first']));
    expect(playback.track()?.mix.title).toBe('Pinned first');
    http.expectNone('/api/demos/demo/versions/2/audio');
    playback.ended(playback.track()!.url);
    http.expectOne('/api/demos/demo/versions/2/audio').flush(new Blob(['second']));
    expect(playback.track()?.mix.title).toBe('Second');
    playback.ended(playback.track()!.url);
    http.verify();
  });

  it('replaces a pending album load with the selected track and can retry a failed load', () => {
    const { fixture, button, http, playback, mockup } = playablePreview();
    button('Play all')!.click();
    const pending = http.expectOne('/api/demos/demo/versions/1/audio');
    const play = mockup().querySelector<HTMLButtonElement>('[aria-label="Play Second"]')!;
    play.click();
    expect(pending.cancelled).toBe(true);
    http.expectOne('/api/demos/demo/versions/2/audio').flush(null, { status: 404, statusText: 'Missing' });
    fixture.detectChanges();
    expect(mockup().querySelector('[role=alert]')?.textContent).toContain('Could not load “Second”');
    play.click();
    http.expectOne('/api/demos/demo/versions/2/audio').flush(new Blob(['second']));
    expect(playback.track()?.mix.title).toBe('Second');
    playback.ended(playback.track()!.url);
    http.verify();
  });

  it('skips both directions from the player and disables skipping past the album ends', () => {
    const { button, http, playback } = playablePreview();
    const player = TestBed.createComponent(Player);
    button('Play all')!.click();
    http.expectOne('/api/demos/demo/versions/1/audio').flush(new Blob(['first']));
    player.detectChanges();
    const previous = player.nativeElement.querySelector('[aria-label="Previous track"]') as HTMLButtonElement;
    const next = player.nativeElement.querySelector('[aria-label="Next track"]') as HTMLButtonElement;
    expect(previous.getAttribute('aria-disabled')).toBe('true');
    previous.click();
    http.expectNone('/api/demos/demo/versions/1/audio');
    next.click();
    const pending = http.expectOne('/api/demos/demo/versions/2/audio');
    next.click();
    http.expectNone('/api/demos/demo/versions/2/audio');
    pending.flush(new Blob(['second']));
    player.detectChanges();
    expect(next.getAttribute('aria-disabled')).toBe('true');
    expect(playback.track()?.mix.title).toBe('Second');
    previous.click();
    http.expectOne('/api/demos/demo/versions/1/audio').flush(new Blob(['first again']));
    expect(playback.track()?.mix.title).toBe('Pinned first');
    playback.ended(playback.track()!.url);
    http.expectOne('/api/demos/demo/versions/2/audio').flush(new Blob(['second again']));
    http.verify();
  });

  it('keeps the dock playing while switching or closing release previews', () => {
    const { fixture, button, http, mockup } = playablePreview();
    const dock = TestBed.createComponent(Player);
    button('Play all')!.click();
    http.expectOne('/api/demos/demo/versions/1/audio').flush(new Blob(['first']));
    dock.detectChanges();
    fixture.detectChanges();
    const audio = dock.nativeElement.querySelector('audio') as HTMLAudioElement;
    expect(dock.nativeElement.querySelector('strong')?.textContent).toBe('Pinned first');
    expect(mockup().querySelector('app-player')).toBeNull();
    const volume = dock.nativeElement.querySelector('.settings input[type=range]') as HTMLInputElement;
    volume.value = '.4';
    volume.dispatchEvent(new Event('input'));
    expect(audio.volume).toBe(.4);
    button('Spotify')!.click();
    fixture.detectChanges();
    dock.detectChanges();
    expect(mockup().querySelector('app-player')).toBeNull();
    button('Back to editor')!.click();
    fixture.detectChanges();
    dock.detectChanges();
    expect(dock.nativeElement.querySelector('strong')?.textContent).toBe('Pinned first');
    expect(dock.nativeElement.querySelector('audio')).toBe(audio);
    expect(volume.valueAsNumber).toBe(.4);
    http.verify();
  });

  it('opens the track editor from the player and keeps reordering and removal in the draft', () => {
    const { fixture, button, http } = playablePreview();
    vi.spyOn(TestBed.inject(Router), 'isActive').mockReturnValue(true);
    const player = TestBed.createComponent(Player);
    button('Play all')!.click();
    http.expectOne('/api/demos/demo/versions/1/audio').flush(new Blob(['first']));
    player.detectChanges();
    const contextAction = (text: string) => {
      const root = player.nativeElement as HTMLElement;
      root.querySelector('strong')!.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true, cancelable: true, button: 2,
      }));
      const item = [...root.querySelectorAll<HTMLButtonElement>('[role=menuitem]')]
        .find(action => action.textContent.trim() === text)!;
      expect(item.closest('[role=menu]')?.hasAttribute('hidden')).toBe(false);
      item.click();
      fixture.detectChanges();
    };
    contextAction('Edit track');
    expect(fixture.componentInstance.previewOpen()).toBe(false);
    expect(player.nativeElement.querySelectorAll('[role=menuitem]')).toHaveLength(1);
    const host = fixture.nativeElement as HTMLElement;
    host.querySelector<HTMLButtonElement>('[aria-label="Move track 1 down"]')!.click();
    fixture.detectChanges();
    const draft = fixture.componentInstance.draft()!;
    expect(draft.tracks.map(track => track.title)).toEqual(['Working title', 'Pinned first', 'Second']);
    host.querySelector<HTMLButtonElement>('[aria-label="Remove track 2"]')!.click();
    expect(draft.tracks.map(track => track.title)).toEqual(['Working title', 'Second']);
    http.expectNone({ method: 'PUT', url: url + '/release' });
    fixture.componentInstance.save(draft);
    const save = http.expectOne({ method: 'PUT', url: url + '/release' });
    expect(save.request.body.tracks.map((track: { title: string }) => track.title)).toEqual(['Working title', 'Second']);
    save.flush(draft);
    vi.restoreAllMocks();
    http.verify();
  });
});
