import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { Releases } from './releases';

const url = 'http://localhost:3000/api/bands/workspace/releases';
const demo = {
  _id: 'demo', title: 'Source title', currentVersionId: 'mix-2',
  versions: [{ _id: 'mix-2', versionNumber: 2 }, { _id: 'mix-1', versionNumber: 1 }],
};
type Release = NonNullable<Parameters<Releases['open']>[0]>;
const row: Release & { revision: number } = { _id: 'release', type: 'Single', revision: 3, title: '', artist: '', releaseDate: '', canEdit: true, tracks: [], crop: null };

describe('Releases editor', () => {
  function editor(release = row) {
    const fixture = TestBed.createComponent(Releases);
    const http = TestBed.inject(HttpTestingController);
    http.expectOne(url).flush({ personal: false, name: 'Band', demos: [demo], releases: [release] });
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
    http.expectOne(url).flush({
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
