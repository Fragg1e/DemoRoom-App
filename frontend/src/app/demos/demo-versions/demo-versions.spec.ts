import { provideRouter } from '@angular/router';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DemoVersions } from './demo-versions';

describe('DemoVersions', () => {
  let component: DemoVersions;
  let fixture: ComponentFixture<DemoVersions>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DemoVersions],
      providers: [
        provideRouter([]),
        provideHttpClientTesting(),
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(DemoVersions);
    fixture.componentRef.setInput('demoId', 'abc');
    component = fixture.componentInstance;
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne('/api/demos/abc/versions').flush([
      { _id: 'take-1', versionNumber: 1, changeNote: 'Initial' },
    ]);
    await fixture.whenStable();
    http.verify();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('only requests audio on demand and releases it on navigation', () => {
    const http = TestBed.inject(HttpTestingController);
    const createObjectURL = vi.fn(() => 'blob:http://localhost/recording');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL }));
    try {
      const url = '/api/demos/abc/versions/1/audio';
      http.expectNone(url);
      fixture.nativeElement.querySelector('button').click();
      const recording = http.expectOne(url);
      expect(recording.request.responseType).toBe('blob');
      recording.flush(new Blob(['mp3'], { type: 'audio/mpeg' }));
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('audio').getAttribute('src')).toBe('blob:http://localhost/recording');
      fixture.destroy();
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/recording');
      http.verify();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('loads a version’s comments only on the first expansion', () => {
    const http = TestBed.inject(HttpTestingController);
    const url = '/api/demos/abc/versions/1/comments';
    const panel = fixture.nativeElement.querySelector('details') as HTMLDetailsElement;
    http.expectNone(url);
    panel.open = true;
    panel.dispatchEvent(new Event('toggle'));
    fixture.detectChanges();
    http.expectOne(url).flush([]);
    panel.open = false;
    panel.dispatchEvent(new Event('toggle'));
    panel.open = true;
    panel.dispatchEvent(new Event('toggle'));
    fixture.detectChanges();
    http.verify();
  });
});
