import { AuthService } from '../services/auth';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Feedback } from './feedback';

describe('Listener feedback', () => {
  let fixture: ComponentFixture<Feedback>;
  let http: HttpTestingController;
  let host: HTMLElement;
  const api = '/shared/demo';
  const reaction = api + '/reaction';
  const thread = api + '/versions/1/comments';
  const counts = { like: 2, fire: 0, applause: 0, mindBlown: 0 };
  const button = (label: string) => Array.from(host.querySelectorAll('button')).find(b => b.textContent.includes(label))!;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClientTesting(), { provide: AuthService, useValue: { currentUser: () => ({ id: 'my-id' }) } }] });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(Feedback);
    host = fixture.nativeElement;
    fixture.componentRef.setInput('api', api);
    fixture.componentRef.setInput('version', 1);
    fixture.detectChanges();
    http.expectOne(thread).flush([]);
    http.expectOne(reaction).flush({ counts, mine: null });
    fixture.detectChanges();
  });
  afterEach(() => http.verify());

  it('renders duplicate names as distinct author links and shows a fallback for unresolved authors', () => {
    fixture.componentInstance.load();
    http.expectOne(thread).flush([
      { id: 'one', author: { id: 'author-one', username: 'Sam Lee', hasPhoto: true }, text: 'First note' },
      { id: 'two', author: { id: 'author-two', username: 'Sam Lee', hasPhoto: false }, text: 'Second note' },
      { id: 'three', author: null, text: 'Old note' },
    ]);
    fixture.detectChanges();
    http.expectOne(thread + '/authors/author-one/photo').flush(new Blob(['example'], { type: 'image/jpeg' }));
    fixture.detectChanges();
    const [first, second, third] = Array.from(host.querySelectorAll('article'));
    const photo = first.querySelector('a img')!;
    expect(photo).toBeTruthy();
    photo.dispatchEvent(new Event('error'));
    fixture.detectChanges();
    expect(first.querySelector('a')?.textContent).toContain('SL');
    expect(second.querySelector('a')?.textContent).toContain('SL');
    expect(third.querySelector('a')).toBeNull();
    expect(third.textContent).toContain('Unavailable author');
    expect(host.querySelector('#audience')?.textContent).toContain('profile picture');
  });

  it.each([200, 404])('rechecks shared access on a missing photo and handles link status %s', status => {
    fixture.componentInstance.load();
    http.expectOne(thread).flush([
      { id: 'one', author: { id: 'author-one', username: 'Sam Lee', hasPhoto: true }, text: 'First note' },
    ]);
    fixture.detectChanges();
    http.expectOne(thread + '/authors/author-one/photo').flush(null, { status: 404, statusText: 'Not Found' });
    const check = http.expectOne(api);
    if (status === 404) check.flush(null, { status: 404, statusText: 'Not Found' });
    else check.flush({ title: 'Current mix', versionNumber: 1 });
    fixture.detectChanges();
    expect(host.querySelector('article')?.textContent.includes('SL') ?? false).toBe(status === 200);
    expect(!!host.querySelector('textarea')).toBe(status === 200);
  });

  it('uses server totals and preserves the selected reaction on failure', () => {
    const like = button('Like');
    like.click();
    fixture.detectChanges();
    expect(like.disabled).toBe(true);
    const put = http.expectOne({ method: 'PUT', url: reaction });
    expect(put.request.body).toEqual({ kind: 'like' });
    put.flush({ counts: { ...counts, like: 4 }, mine: 'like' });
    fixture.detectChanges();
    expect(like.getAttribute('aria-pressed')).toBe('true');
    expect(like.textContent).toContain('4');
    like.click();
    http.expectOne({ method: 'DELETE', url: reaction }).error(new ProgressEvent('error'));
    fixture.detectChanges();
    expect(like.getAttribute('aria-pressed')).toBe('true');
  });

  it('captures and jumps to a mix timestamp, including the start of the mix', () => {
    fixture.componentRef.setInput('currentTime', 0.9);
    fixture.detectChanges();
    button('Attach current time').click();
    const area = host.querySelector('textarea')!;
    area.value = 'Intro';
    area.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button('Post comment').click();
    const post = http.expectOne({ method: 'POST', url: thread });
    expect(post.request.body).toEqual({ text: 'Intro', atSeconds: 0 });
    post.flush({ id: 'intro', text: 'Intro', atSeconds: 0 });
    fixture.detectChanges();
    const jumps: number[] = [];
    fixture.componentInstance.jump.subscribe(seconds => jumps.push(seconds));
    host.querySelector<HTMLButtonElement>('[aria-label="Jump to 0:00"]')!.click();
    expect(jumps).toEqual([0]);
  });

  it('requires explicit reuse after publication', () => {
    const area = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Listener comment"]')!;
    area.value = 'Great chorus';
    area.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button('Post').click();
    http.expectOne(thread).flush({}, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(area.value).toBe('Great chorus');
    expect(button('Post').disabled).toBe(true);
    fixture.componentRef.setInput('version', 2);
    fixture.detectChanges();
    http.expectOne(api + '/versions/2/comments').flush([]);
    fixture.detectChanges();
    expect(button('Post').disabled).toBe(true);
    button('Reuse').click();
    fixture.detectChanges();
    button('Post').click();
    expect(http.expectOne(api + '/versions/2/comments').request.body).toEqual({ text: 'Great chorus' });
  });

  it('removes private UI on denial', () => {
    button('Fire').click();
    http.expectOne(reaction).flush({}, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(host.querySelector('textarea')).toBeNull();
    expect(host.querySelector('[aria-pressed]')).toBeNull();
  });
  it('uses the comment menu to reply and preserves the draft across a mix change', () => {
    fixture.componentInstance.load();
    http.expectOne(thread).flush([
      { id: 'one', author: { id: 'author-one', username: 'Sam Lee', hasPhoto: false }, text: 'First note' },
    ]);
    fixture.detectChanges();
    const menu = host.querySelector<HTMLButtonElement>('article [aria-haspopup="menu"]');
    expect(menu).toBeTruthy();
    menu!.click();
    fixture.detectChanges();
    button('Reply').click();
    fixture.detectChanges();
    expect(host.textContent).toContain('Replying to Sam Lee');
    const area = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Listener comment"]')!;
    area.value = 'Reply draft';
    area.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button('Post').click();
    const post = http.expectOne(thread);
    expect(post.request.body).toEqual({ text: 'Reply draft', parentId: 'one' });
    post.flush({}, { status: 409, statusText: 'Conflict' });
    fixture.componentRef.setInput('version', 2);
    fixture.detectChanges();
    http.expectOne(api + '/versions/2/comments').flush([]);
    fixture.detectChanges();
    expect(area.value).toBe('Reply draft');
    expect(button('Post').disabled).toBe(true);
    button('Reuse').click();
    fixture.detectChanges();
    button('Post').click();
    const next = http.expectOne(api + '/versions/2/comments');
    expect(next.request.body).toEqual({ text: 'Reply draft' });
    next.flush({ id: 'two', text: 'Reply draft' });
  });

  it('uses distinct profile links for duplicate names and restores dialog focus and filter', () => {
    fixture.componentInstance.load();
    http.expectOne(thread).flush([{
      id: 'one', text: 'Note', reactions: [{ emoji: '🔥', count: 2, mine: true }, { emoji: '❤️', count: 1, mine: false }],
    }]);
    fixture.detectChanges();
    const summary = host.querySelector<HTMLButtonElement>('article [aria-haspopup="dialog"]');
    expect(summary).toBeTruthy();
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
      configurable: true,
      value(this: HTMLDialogElement) { this.setAttribute('open', ''); },
    });
    try {
      summary!.focus();
      summary!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
      const list = http.expectOne(thread + '/one/reactions');
      expect(list.request.method).toBe('GET');
      list.flush([
        { author: { id: 'a', username: 'Sam Lee', hasPhoto: false }, emojis: ['🔥', '❤️'] },
        { author: { id: 'b', username: 'Sam Lee', hasPhoto: true }, emojis: ['🔥'] },
      ]);
      fixture.detectChanges();
      const dialog = host.querySelector<HTMLDialogElement>('dialog[open]')!;
      http.expectOne(thread + '/authors/b/photo').flush(new Blob(['example'], { type: 'image/jpeg' }));
      fixture.detectChanges();
      const links = Array.from(dialog.querySelectorAll('a'));
      expect(links).toHaveLength(2);
      expect(links[1].querySelector('img')).toBeTruthy();
      // Keyboard activation of an anchor generates a click with detail zero.
      links[1].focus();
      links[1].dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0, cancelable: true }));
      http.expectOne(thread + '/authors/b').flush({ id: 'b', username: 'Sam Lee', hasPhoto: false });
      fixture.detectChanges();
      const secondProfile = links[1].parentElement!.querySelector('dialog')!;
      secondProfile.removeAttribute('open');
      secondProfile.dispatchEvent(new Event('close'));
      fixture.detectChanges();
      expect(document.activeElement).toBe(links[1]);
      dialog.querySelector<HTMLButtonElement>('button[aria-label="Filter by ❤️"]')!.click();
      fixture.detectChanges();
      expect(dialog.querySelectorAll('a')).toHaveLength(1);
      const link = dialog.querySelector('a')!;
      expect(link.textContent).toContain('Sam Lee');
      link.querySelector('app-photo-avatar')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      http.expectOne(thread + '/authors/a').flush({ id: 'a', username: 'Sam Lee', hasPhoto: false });
      fixture.detectChanges();
      const profile = link.parentElement!.querySelector('dialog')!;
      profile.removeAttribute('open');
      profile.dispatchEvent(new Event('close'));
      fixture.detectChanges();
      expect(dialog.querySelectorAll('a')).toHaveLength(1);
      expect(document.activeElement).toBe(link);
      dialog.removeAttribute('open');
      dialog.dispatchEvent(new Event('close'));
      fixture.detectChanges();
      expect(document.activeElement).toBe(summary);
    } finally {
      Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
    }
  });
  it('shows management actions only for the author and retains replies on deletion', () => {
    fixture.componentInstance.load();
    http.expectOne(thread).flush([
      { id: 'one', author: { id: 'my-id', username: 'Sam Lee', hasPhoto: false }, text: 'Original' },
      { id: 'two', parentId: 'one', author: { id: 'guest', username: 'Sam Lee', hasPhoto: false }, text: 'A reply' },
    ]);
    fixture.detectChanges();
    const [post, reply] = host.querySelectorAll('article');
    expect(reply.querySelector('[role=menuitem]:is([aria-label=Edit], [aria-label=Delete])')).toBeNull();
    expect(Array.from(reply.querySelectorAll('[role=menuitem]')).map(item => item.textContent?.trim())).not.toContain('Edit');
    const trigger = post.querySelector<HTMLButtonElement>('[aria-haspopup=menu]')!;
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true }));
    fixture.detectChanges();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const action = (name: string) => Array.from(post.querySelectorAll<HTMLButtonElement>('[role=menuitem]'))
      .find(item => item.textContent?.trim() === name)!;
    action('Edit').click();
    fixture.detectChanges();
    const editor = post.querySelector('textarea')!;
    expect(editor.value).toBe('Original');
    editor.value = 'Changed';
    editor.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button('Save').click();
    const patch = http.expectOne({ method: 'PATCH', url: thread + '/one' });
    expect(patch.request.body).toEqual({ text: 'Changed' });
    patch.flush({ id: 'one', author: { id: 'my-id', username: 'Sam Lee', hasPhoto: false }, text: 'Changed',
      editedAt: '2026-12-22T00:00:00Z' });
    fixture.detectChanges();
    expect(post.textContent).toContain('Edited');
    const confirm = host.querySelector<HTMLDialogElement>('dialog[aria-label="Delete comment"]')!;
    confirm.showModal = () => confirm.setAttribute('open', '');
    confirm.close = () => { confirm.removeAttribute('open'); confirm.dispatchEvent(new Event('close')); };
    trigger.click();
    action('Delete').click();
    fixture.detectChanges();
    const confirmButton = Array.from(confirm.querySelectorAll('button')).find(item => item.textContent === 'Delete comment')!;
    confirmButton.click();
    http.expectOne({ method: 'DELETE', url: thread + '/one' }).flush(null);
    fixture.detectChanges();
    expect(post.textContent?.trim()).toBe('Deleted comment');
    const [tombstone] = fixture.componentInstance.notes()!;
    expect(tombstone.author).toBeNull();
    expect(tombstone).not.toHaveProperty('editedAt');
    expect(tombstone).not.toHaveProperty('reactions');
    expect(reply.textContent).toContain('A reply');
  });

  it('uses the menu to add and remove a comment reaction and clears comments on lost access', () => {
    fixture.componentInstance.load();
    http.expectOne(thread).flush([{ id: 'one', text: 'Note' }]);
    fixture.detectChanges();
    const trigger = host.querySelector<HTMLButtonElement>('article [aria-haspopup=menu]')!;
    trigger.click();
    button('React with 🔥 Fire').click();
    const url = thread + '/one/reactions';
    const put = http.expectOne({ method: 'PUT', url });
    expect(put.request.body).toEqual({ emoji: '🔥' });
    put.flush([{ emoji: '🔥', count: 1, mine: true }]);
    fixture.detectChanges();
    expect(host.querySelector('.reaction-count.chosen')?.textContent).toContain('🔥 1');
    trigger.click();
    button('Remove 🔥 Fire').click();
    const remove = http.expectOne({ method: 'DELETE', url });
    expect(remove.request.body).toEqual({ emoji: '🔥' });
    remove.flush({}, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(host.querySelector('article')).toBeNull();
    expect(host.querySelector('textarea')).toBeNull();
  });
});
