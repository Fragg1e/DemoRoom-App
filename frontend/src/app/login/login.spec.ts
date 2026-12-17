import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../app.routes';
import { Register } from '../register/register';
import { provideRouter } from '@angular/router';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Login } from './login';

describe('Login', () => {
  let component: Login;
  let fixture: ComponentFixture<Login>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Login],
      providers: [
        provideRouter([]),
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(Login);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});

describe('Shared link sign-in', () => {
  const path = '/s/' + 'z'.repeat(43);
  beforeEach(() => TestBed.configureTestingModule({ providers: [
    provideRouter(routes), provideHttpClient(), provideHttpClientTesting(),
  ] }));

  it('keeps the return path out of login and registration URLs', async () => {
    const harness = await RouterTestingHarness.create(path);
    const router = TestBed.inject(Router);
    const http = TestBed.inject(HttpTestingController);
    expect(router.url).toBe('/login');
    harness.routeNativeElement!.querySelector('a')!.click();
    await harness.fixture.whenStable();
    expect(router.url).toBe('/register');
    (harness.routeDebugElement!.componentInstance as Register).submit();
    http.expectOne(r => /users\/register/.test(r.url)).flush({});
    await harness.fixture.whenStable();
    expect(router.url).toBe('/login');
    (harness.routeDebugElement!.componentInstance as Login).submit();
    http.expectOne(r => /users\/login/.test(r.url)).flush({token: 'jwt', user: {id: 'me'}});
    await harness.fixture.whenStable();
    expect(router.url).toBe(path);
  });

  it.each(['https://outside.test' + path, path + '?next=foo', path.slice(1), path + 'x'])(
    'drops invalid navigation state %s', async returnTo => {
      const harness = await RouterTestingHarness.create();
      const router = TestBed.inject(Router);
      await router.navigateByUrl('/login', {state: {returnTo}});
      (harness.routeDebugElement!.componentInstance as Login).submit();
      TestBed.inject(HttpTestingController).expectOne(r => /users\/login/.test(r.url)).flush({token: 'jwt', user: {id: 'me'}});
      await harness.fixture.whenStable();
      expect(router.url).toBe('/');
    });
});
