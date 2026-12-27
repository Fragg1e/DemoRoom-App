import { Playback, Player } from '../../player';
import { provideRouter } from '@angular/router';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { DemoVersions } from './demo-versions';
import { AuthService } from '../../services/auth';
import type { Version } from '../../models/version';

describe('DemoVersions', () => {
  const versionsUrl = '/api/demos/abc/versions';
  const audioUrl = (version: number) => `${versionsUrl}/${version}/audio`;
  const versions: Version[] = [
    { _id: 'take1', versionNumber: 1, audioPath: 'take1.mp3', changeNote: 'First take' },
    { _id: 'take2', versionNumber: 2, audioPath: 'take2.mp3', changeNote: 'Second take' },
  ];
  const recording = new Blob(['sample'], { type: 'audio/mpeg' });
  let fixture: ComponentFixture<DemoVersions>;
  let shell: import('@angular/core/testing').ComponentFixture<Player>;
  function audio() {
    shell.detectChanges();
    return shell.nativeElement.querySelector('audio') as HTMLAudioElement | null;
  }
  let http: HttpTestingController;
  let auth: AuthService;
  let root: HTMLElement;
  const createObjectURL = vi.fn();
  const revokeObjectURL = vi.fn();

  function loadButton(version: number): HTMLButtonElement {
    const button = root.querySelector<HTMLButtonElement>(`button[aria-label="Load recording for version ${version}"]`);
    expect(button).toBeTruthy();
    return button!;
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DemoVersions],
      providers: [provideRouter([]), provideHttpClientTesting()],
    }).compileComponents();

    createObjectURL.mockReset().mockReturnValueOnce('blob:mix2').mockReturnValue('blob:mix1');
    revokeObjectURL.mockReset();
    vi.stubGlobal('URL', class extends URL {
      static override createObjectURL = createObjectURL;
      static override revokeObjectURL = revokeObjectURL;
    });

    http = TestBed.inject(HttpTestingController);
    auth = TestBed.inject(AuthService);
    shell = TestBed.createComponent(Player);
    shell.detectChanges();
    auth.login('member@example.com', 'password').subscribe();
    http.expectOne('/api/users/login').flush({
      token: 'token',
      user: { id: 'member', username: 'Member', email: 'member@example.com' },
    });
    fixture = TestBed.createComponent(DemoVersions);
    fixture.componentRef.setInput('demoId', 'abc');
    root = fixture.nativeElement;
    fixture.detectChanges();
    http.expectOne(versionsUrl).flush(versions);
    fixture.detectChanges();
    http.expectNone(r => r.url.endsWith('/comments'));
    await fixture.whenStable();
  });

  afterEach(() => {
    fixture.destroy();
    http.verify();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('starts playback after the player binds the replacement recording', () => {
    const sources: string[] = [];
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
      sources.push(this.src);
      return Promise.resolve();
    });
    const playback = TestBed.inject(Playback);
    playback.select('/api/demos/abc', { title: 'First mix', versionNumber: 2 }, false, recording);
    playback.play();
    const player = audio();

    playback.select('/api/demos/abc', { title: 'Second mix', versionNumber: 1 }, false, recording);
    playback.play();
    expect(audio()).toBe(player);
    expect(sources).toEqual(['blob:mix2', 'blob:mix1']);
  });

  it('confirms a restore against the displayed latest mix and leaves playback alone', () => {
    loadButton(2).click();
    http.expectOne(audioUrl(2)).flush(recording);
    fixture.detectChanges();
    const player = audio();
    const restore = root.querySelectorAll<HTMLButtonElement>('button[aria-label^="Restore version"]');
    expect(restore.length).toBe(1);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
    restore[0].click();
    http.expectNone(versionsUrl + '/1/restore');
    restore[0].click();
    restore[0].click();
    expect(confirm).toHaveBeenCalledTimes(2);
    const request = http.expectOne({ method: 'POST', url: versionsUrl + '/1/restore' });
    expect(request.request.body).toEqual({ currentVersionId: 'take2' });
    request.flush({ ...versions[0], _id: 'take3', versionNumber: 3, changeNote: 'Restored from version 1' });
    fixture.detectChanges();
    http.expectNone(versionsUrl + '/3/comments');
    expect(root.querySelector('.latest-version')?.textContent).toContain('Restored from version 1');
    expect(audio()).toBe(player);
    expect(revokeObjectURL).not.toHaveBeenCalled();
  });

  it('keeps history intact on a stale restore', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    root.querySelector<HTMLButtonElement>('button[aria-label^="Restore version"]')!.click();
    http.expectOne(versionsUrl + '/1/restore').flush({}, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('Reload');
    expect(fixture.componentInstance.versions()).toEqual(versions);
  });

  it('cancels the pending switch when the listener reselects the active mix', () => {
    const [a, b] = root.querySelectorAll<HTMLButtonElement>('fieldset button');
    a.click();
    http.expectOne(audioUrl(2)).flush(recording);
    fixture.detectChanges();
    b.click();
    const pending = http.expectOne(audioUrl(1));
    a.click();
    fixture.detectChanges();
    expect(pending.cancelled).toBe(true);
    expect(b.disabled).toBe(false);
    expect(a.getAttribute('aria-pressed')).toBe('true');
    expect(revokeObjectURL).not.toHaveBeenCalled();
  });

  it('switches A/B versions at the latest playback position', () => {
    const playback = TestBed.inject(Playback);
    const option = (name: string) => Array.from(root.querySelectorAll('button'))
      .find(button => button.textContent.trim() === 'Switch to ' + name)!;
    option('A').click();
    http.expectOne(audioUrl(2)).flush(recording);
    fixture.detectChanges();
    playback.position.set(13.5);
    option('B').click();
    const target = http.expectOne(audioUrl(1));
    expect(playback.track()?.mix.versionNumber).toBe(2);
    playback.position.set(15.25);
    target.flush(recording);
    expect(playback.track()?.mix.versionNumber).toBe(1);
    expect(playback.seekRequest()).toEqual({ url: 'blob:mix1', seconds: 15.25 });
  });

  it('opens the historical listener thread without a composer or reaction controls', () => {
    const details = root.querySelector<HTMLDetailsElement>('article:last-child details:last-child')!;
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
    fixture.detectChanges();
    http.expectOne(versionsUrl + '/1/listener-comments').flush([{ id: 'one', authorName: 'Sam', text: 'Love it' }]);
    fixture.detectChanges();
    expect(details.textContent).toContain('Love it');
    expect(details.querySelector('button:not(dialog button), textarea')).toBeNull();
  });

  function expandBand(details: HTMLDetailsElement) {
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
    fixture.detectChanges();
  }

  it('keeps the draft through a slow or failed comment load and a collapsed thread', () => {
    const details = root.querySelector<HTMLDetailsElement>('article details')!;
    const url = versionsUrl + '/2/comments';
    expandBand(details);
    const input = details.querySelector('textarea')!;
    input.value = 'Watch the fade';
    const post = details.querySelector('button')!;
    expect(post.disabled).toBe(true);
    http.expectOne(url).flush({}, { status: 503, statusText: 'Offline' });
    fixture.detectChanges();
    expect(details.querySelector('[role=alert]')).toBeTruthy();
    details.querySelector('button')!.click();
    http.expectOne(url).flush([]);
    fixture.detectChanges();
    details.open = false;
    expandBand(details);
    http.expectNone(url);
    expect(input.value).toBe('Watch the fade');
    expect(post.disabled).toBe(false);
    post.click();
    http.expectOne({ method: 'POST', url }).flush({ _id: 'added', text: input.value });
    fixture.detectChanges();
    expect(details.textContent).toContain('Watch the fade');
  });

  it('opens the exact comment author and preserves the player and focus on return', () => {
    loadButton(2).click();
    http.expectOne(audioUrl(2)).flush(recording);
    fixture.detectChanges();
    const player = audio()!;
    const details = root.querySelector<HTMLDetailsElement>('article:last-child details')!;
    expandBand(details);
    http.expectOne(versionsUrl + '/1/comments').flush([]);
    fixture.detectChanges();
    const commentList = root.querySelectorAll('app-comment-list')[1];
    commentList.querySelector('textarea')!.value = 'First note';
    commentList.querySelector('button')!.click();
    const thread = versionsUrl + '/1/comments';
    http.expectOne(thread).flush({
      _id: 'one', author: { id: 'author-one', username: 'Sam Lee', hasPhoto: false }, text: 'First note',
    });
    fixture.detectChanges();
    const link = commentList.querySelector('a')!;
    expect(link).toBeTruthy();
    const modal = commentList.querySelector('dialog')!;
    // jsdom has no dialog methods. The browser pilot exercises the native modal.
    modal.showModal = () => { modal.open = true; };
    modal.close = () => {
      modal.open = false;
      modal.dispatchEvent(new Event('close'));
    };
    link.focus();
    link.click();
    http.expectOne(thread + '/authors/author-one').flush({
      id: 'author-one', username: 'Sam Lee', hasPhoto: false, bio: 'Musician biography',
    });
    fixture.detectChanges();
    const dialog = commentList.querySelector('dialog[open]')!;
    expect(dialog.textContent).toContain('Musician biography');
    expect(audio()).toBe(player);
    dialog.querySelector('button')!.click();
    fixture.detectChanges();
    expect(commentList.querySelector('dialog[open]')).toBeNull();
    expect(document.activeElement).toBe(link);
    expect(audio()).toBe(player);
  });

  it('makes a tagged demo available for download until the dialog closes', async () => {
    const dialog = root.querySelector('dialog')!;
    dialog.showModal = vi.fn();
    dialog.close = vi.fn();
    root.querySelector<HTMLButtonElement>('[aria-label="Export to Music for version 2"]')!.click();
    fixture.detectChanges();
    dialog.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    await Promise.resolve();
    http.expectOne(versionsUrl + '/2/download').flush(recording);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(dialog.querySelector('a')?.download).toBe('Recording - v2.mp3');
    });
    dialog.querySelector('button')!.click();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mix2');
  });

  it('offers guided export for a specific mix and cancels pending downloads on close', async () => {
    const dialog = root.querySelector('dialog')!;
    dialog.showModal = vi.fn();
    dialog.close = vi.fn();
    root.querySelector<HTMLButtonElement>('[aria-label="Export to Music for version 1"]')!.click();
    fixture.detectChanges();
    expect(dialog.textContent).toContain('Apple Music');
    expect(dialog.textContent).toContain('Spotify');
    dialog.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    await Promise.resolve();
    const pending = http.expectOne(versionsUrl + '/1/download');
    dialog.querySelector('button')!.click();
    expect(pending.cancelled).toBe(true);
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it('requests a fresh original each time and handles lost membership', async () => {
    const button = root.querySelector<HTMLButtonElement>('button[aria-label="Download MP3 for version 2"]')!;
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    button.click();
    button.click();
    fixture.detectChanges();
    expect(button.disabled).toBe(true);
    http.expectOne(versionsUrl + '/2/download').flush(recording);
    expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('demo-v2.mp3');
    click.mockRestore();
    await vi.waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:mix2'));
    fixture.detectChanges();
    button.click();
    http.expectOne(versionsUrl + '/2/download').flush(null, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(root.textContent).toContain('Only current band members');
    expect(createObjectURL).toHaveBeenCalledTimes(1);
  });

  it('only loads recording audio when requested', () => {
    http.expectNone(request => request.url.endsWith('/audio'));
    expect(audio()).toBeNull();
    loadButton(2).click();
    fixture.detectChanges();
    expect(loadButton(2).disabled).toBe(true);
    http.expectOne({ method: 'GET', url: audioUrl(2) }).flush(recording);
    fixture.detectChanges();
    const player = audio();
    expect(player?.getAttribute('src')).toBe('blob:mix2');
    expect(shell.nativeElement.querySelector('[aria-label="Play"]')).toBeTruthy();
    expect(createObjectURL).toHaveBeenCalledWith(recording);
  });

  it('keeps the recording when leaving the route', () => {
    loadButton(2).click();
    http.expectOne(audioUrl(2)).flush(recording);
    fixture.destroy();
    expect(revokeObjectURL).not.toHaveBeenCalled();
  });

  it('releases playback when posting a band comment confirms loss of access', () => {
    loadButton(2).click();
    http.expectOne(audioUrl(2)).flush(recording);
    fixture.detectChanges();
    expandBand(root.querySelector<HTMLDetailsElement>('article details')!);
    http.expectOne(versionsUrl + '/2/comments').flush([]);
    fixture.detectChanges();
    const thread = root.querySelector('app-comment-list')!;
    thread.querySelector('textarea')!.value = 'Test';
    Array.from(thread.querySelectorAll('button')).find(button => button.textContent.includes('Posting') ||
      button.textContent.includes('Post comment'))!.click();
    http.expectOne(versionsUrl + '/2/comments').flush({}, { status: 403, statusText: 'Forbidden' });
    expect(audio()).toBeNull();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mix2');
  });

  it('cancels the superseded load when choosing another version', () => {
    loadButton(1).click();
    const first = http.expectOne(audioUrl(1));
    loadButton(2).click();
    const latest = http.expectOne(audioUrl(2));
    expect(first.cancelled).toBe(true);
    latest.flush(recording);
    fixture.detectChanges();
    expect(loadButton(1).disabled).toBe(false);
    audio();
    expect(shell.nativeElement.querySelector('aside').getAttribute('aria-label')).toContain('version 2');
  });

  it('re-enables the load button after a failed request', () => {
    loadButton(2).click();
    http.expectOne(audioUrl(2)).flush(null, { status: 500, statusText: 'Server error' });
    fixture.detectChanges();
    expect(loadButton(2).disabled).toBe(false);
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('Could not load recording');
    loadButton(2).click();
    http.expectOne(audioUrl(2)).flush(recording);
  });

  it('keeps a loaded player mounted when another recording loads', () => {
    loadButton(2).click();
    http.expectOne(audioUrl(2)).flush(recording);
    fixture.detectChanges();
    const player = audio();

    loadButton(1).click();
    http.expectOne(audioUrl(1)).flush(recording);
    fixture.detectChanges();
    expect(audio()).toBe(player);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mix2');
    expect(player?.src).toBe('blob:mix1');
  });

  it('waits for history before publishing and retains the selected file on retry', () => {
    fixture.componentRef.setInput('demoId', 'next');
    fixture.detectChanges();
    const url = '/api/demos/next/versions';
    const file = root.querySelector<HTMLInputElement>('input[type=file]')!;
    const note = root.querySelector<HTMLTextAreaElement>('.upload-panel textarea')!;
    Object.defineProperty(file, 'files', { value: [new File(['test'], 'mix.mp3')] });
    note.value = 'New mix';
    fixture.componentInstance.uploadVersion(file, note);
    http.expectNone({ method: 'POST', url });
    http.expectOne(url).flush({}, { status: 503, statusText: 'Unavailable' });
    fixture.detectChanges();
    const submit = root.querySelector<HTMLButtonElement>('.upload-panel button')!;
    expect(submit.disabled).toBe(true);
    root.querySelector<HTMLButtonElement>('.versions-list button')!.click();
    fixture.detectChanges();
    http.expectOne(url).flush(versions);
    fixture.detectChanges();
    expect(note.value).toBe('New mix');
    submit.click();
    http.expectOne({ method: 'POST', url }).flush({ _id: 'take3', versionNumber: 3 });
    expect(fixture.componentInstance.versions().length).toBe(3);
  });

  it('keeps a loaded player mounted when a new version is uploaded', () => {
    loadButton(2).click();
    http.expectOne(audioUrl(2)).flush(recording);
    fixture.detectChanges();
    const player = audio();

    const audioInput = root.querySelector<HTMLInputElement>('input[type="file"]')!;
    const noteInput = root.querySelector<HTMLTextAreaElement>('textarea[maxlength="2000"]')!;
    Object.defineProperty(audioInput, 'files', { value: [new File(['new take'], 'take3.mp3')] });
    noteInput.value = 'Third take';
    fixture.componentInstance.uploadVersion(audioInput, noteInput);
    http.expectOne({ method: 'POST', url: versionsUrl }).flush({
      _id: 'take3', versionNumber: 3, audioPath: 'take3.mp3', changeNote: 'Third take',
    });
    fixture.detectChanges();
    http.expectNone(`${versionsUrl}/3/comments`);
    expect(audio()).toBe(player);
    expect(revokeObjectURL).not.toHaveBeenCalled();
    http.expectNone(audioUrl(3));
  });

  it('revokes loaded URLs and cancels pending requests on sign-out', () => {
    loadButton(2).click();
    http.expectOne(audioUrl(2)).flush(recording);
    loadButton(1).click();
    const pending = http.expectOne(audioUrl(1));

    auth.logout();
    fixture.detectChanges();

    expect(pending.cancelled).toBe(true);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mix2');
    expect(audio()).toBeNull();
  });

  it('keeps loaded audio and cancels pending requests when the demo input changes', () => {
    loadButton(2).click();
    http.expectOne(audioUrl(2)).flush(recording);
    loadButton(1).click();
    const pending = http.expectOne(audioUrl(1));

    fixture.componentRef.setInput('demoId', 'different');
    fixture.detectChanges();
    http.expectOne('/api/demos/different/versions').flush([]);
    fixture.detectChanges();

    expect(pending.cancelled).toBe(true);
    expect(revokeObjectURL).not.toHaveBeenCalled();
    expect(audio()?.src).toBe('blob:mix2');
  });
});
