import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { authInterceptor } from './api-credentials';
import { AuthService } from './auth';

describe('authInterceptor', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { token: () => 'test-token', session: () => 1 } },
      ],
    });
  });

  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('adds the bearer token to API requests', () => {
    const url = '/api/bands';
    TestBed.inject(HttpClient).get(url).subscribe();
    const req = TestBed.inject(HttpTestingController).expectOne(url);
    expect(req.request.headers.get('Authorization')).toBe('Bearer test-token');
    req.flush([]);
  });

  it.each(['/assets/example.json', 'https://example.test/api/bands', '//example.test/api/bands', '/api/users/login', '/api-docs'])('leaves %s unauthenticated', (url) => {
    TestBed.inject(HttpClient).get(url).subscribe();
    const req = TestBed.inject(HttpTestingController).expectOne(url);
    expect(req.request.headers.has('Authorization')).toBe(false);
    req.flush({});
  });
});
