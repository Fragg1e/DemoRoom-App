import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { of } from 'rxjs';
import { Listen } from './listen';
import { type ListeningState } from './sharing-service';

describe('Listen', () => {
  const token = 'a'.repeat(43);
  const url = '/api/shared/' + token;
  const first: ListeningState = {
    state: 'approved', title: 'Rough mix',
    version: { id: 'one', number: 1, date: '2026-12-01' },
    comments: [],
    reactions: { mine: 'heart', counts: { heart: 1, fire: 0, applause: 0, mindblown: 0 } },
  };
  let fixture: ComponentFixture<Listen>;
  let http: HttpTestingController;
  const button = (label: string): HTMLButtonElement => {
    const buttons: HTMLButtonElement[] = Array.from(fixture.nativeElement.querySelectorAll('button'));
    return buttons.find(item => item.textContent?.trim() === label)!;
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClientTesting(),
        { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ token })) } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(Listen);
  });

  afterEach(() => http.verify());

  it('only shows access request and pending states before approval', async () => {
    http.expectOne(url).flush({ state: 'request' });
    await fixture.whenStable();
    fixture.detectChanges();
    button('Request access').click();
    http.expectOne({ url: url + '/request', method: 'POST' }).flush(null);
    await Promise.resolve();
    http.expectOne(url).flush({ state: 'pending' });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Access pending');
    expect(fixture.nativeElement.querySelector('audio, textarea')).toBeNull();
  });

  it('preserves the draft and playing source until the listener switches versions', async () => {
    http.expectOne(url).flush(first);
    await fixture.whenStable();
    fixture.detectChanges();
    button('Load recording').click();
    http.expectOne(url + '/audio/one').flush(new Blob(['first'], { type: 'audio/mpeg' }));
    await fixture.whenStable();
    fixture.detectChanges();
    const src = fixture.nativeElement.querySelector('audio').src;
    const draft: HTMLTextAreaElement = fixture.nativeElement.querySelector('textarea');
    draft.value = 'The drums sound great';
    draft.dispatchEvent(new Event('input'));
    window.dispatchEvent(new Event('focus'));
    http.expectOne(url).flush({ ...first, version: { id: 'two', number: 2, date: '2026-12-02' } });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('audio').src).toBe(src);
    expect(button('Post comment').disabled).toBe(true);
    button('Play new version').click();
    http.expectOne(url + '/audio/two').flush(new Blob(['second'], { type: 'audio/mpeg' }));
    await fixture.whenStable();
    fixture.detectChanges();
    expect(draft.value).toBe('The drums sound great');
    expect(fixture.nativeElement.querySelector('audio').src).not.toBe(src);
    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit'));
    const post = http.expectOne({ url: url + '/comments', method: 'POST' });
    expect(post.request.body).toEqual({ versionId: 'two', text: draft.value });
    post.flush([]);
    await fixture.whenStable();
  });
});
