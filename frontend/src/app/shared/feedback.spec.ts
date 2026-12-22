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
    TestBed.configureTestingModule({ providers: [provideHttpClientTesting()] });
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

  it('requires explicit reuse after publication', () => {
    const area = host.querySelector('textarea')!;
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
});
