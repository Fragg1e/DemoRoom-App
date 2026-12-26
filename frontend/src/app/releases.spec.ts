import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { Releases } from './releases';

const url = '/api/bands/workspace/releases';
const demo = {
  _id: 'demo', title: 'Source title', currentVersionId: 'mix-2',
  versions: [{ _id: 'mix-2', versionNumber: 2, durationSeconds: 127.5 }, { _id: 'mix-1', versionNumber: 1 }],
};
type Release = NonNullable<Parameters<Releases['open']>[0]>;
const row: Release & { revision: number } = { _id: 'release', type: 'Single', revision: 3, title: '', artist: '', releaseDate: '', canEdit: true, tracks: [], crop: null };

describe('Releases editor', () => {
  function editor(release = row) {
    const fixture = TestBed.createComponent(Releases);
    const http = TestBed.inject(HttpTestingController);
    http.expectOne(url + '?mixes=selected').flush({ personal: false, name: 'Band', demos: [demo], releases: [release] });
    fixture.componentInstance.open(release);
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
    root.querySelector<HTMLButtonElement>('.actions button')!.click();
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
    http.expectOne(url + '?mixes=selected').flush({ personal: false, name: 'Band', demos: [demo], releases: [] });
    fixture.componentInstance.open(release);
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
    expect(mockup().getAttribute('data-service')).toBe('spotify');
    expect(mockup().getAttribute('data-size')).toBe('phone');
    button('Apple Music')!.click();
    button('Desktop')!.click();
    fixture.detectChanges();
    expect(mockup().getAttribute('data-service')).toBe('apple');
    expect(mockup().getAttribute('data-size')).toBe('desktop');
    button('Spotify')!.click();
    fixture.detectChanges();
    expect(mockup().getAttribute('data-size')).toBe('desktop');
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
    expect([...mockup().querySelectorAll('ol li .stream-track-title')].map(track => track.textContent.trim())).toEqual([
      'Second', 'First', 'Untitled track',
    ]);
    expect(mockup().querySelector('.stream-duration')?.textContent?.trim()).toBe('2:07');
  });
});
