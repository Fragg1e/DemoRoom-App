import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NavigationEnd, provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { filter, firstValueFrom } from 'rxjs';
import { authGuard } from '../guards/auth.guard';
import { AuthService } from '../services/auth';
import { Register } from './register';

@Component({ template: '' })
class Landing {}

describe('Register', () => {
  const credentials = { email: 'alex@example.test', password: 'a sample password' };
  const account = { username: 'Alex', ...credentials };
  const user = { id: 'account-id', username: account.username, email: account.email };
  const sharedPath = '/s/' + 'a'.repeat(43);

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClientTesting(), provideRouter([
        { path: 'register', component: Register },
        { path: '', component: Landing, canActivate: [authGuard] },
        { path: 's/:token', component: Landing, canActivate: [authGuard] },
      ])],
    });
  });

  afterEach(() => TestBed.inject(HttpTestingController).verify());

  async function submit(returnTo?: string) {
    const harness = await RouterTestingHarness.create();
    const router = TestBed.inject(Router);
    await router.navigate(['/register'], { state: { returnTo } });
    const component = harness.routeDebugElement!.componentInstance as Register;
    Object.assign(component, account);
    component.submit();
    const http = TestBed.inject(HttpTestingController);
    const registration = http.expectOne({ method: 'POST', url: '/api/users/register' });
    expect(registration.request.body).toEqual(account);
    return { component, http, registration, router };
  }

  it.each([undefined, sharedPath])('signs in and opens the destination for %s', async returnTo => {
    const { component, http, registration, router } = await submit(returnTo);
    registration.flush(user, { status: 201, statusText: 'Created' });
    const login = http.expectOne({ method: 'POST', url: '/api/users/login' });
    expect(login.request.body).toEqual(credentials);
    expect(component.submitting()).toBe(true);

    const navigation = firstValueFrom(router.events.pipe(filter(event => event instanceof NavigationEnd)));
    login.flush({ token: 'test-token', user });
    await navigation;
    expect(TestBed.inject(AuthService).currentUser()).toEqual(user);
    expect(router.url).toBe(returnTo ?? '/');
  });

  it('does not attempt sign-in after the server rejects registration', async () => {
    const { component, http, registration } = await submit();
    registration.flush({}, { status: 409, statusText: 'Conflict' });
    http.expectNone('/api/users/login');
    expect(component.errorMessage()).toContain('already uses that email');
  });

  it('keeps sign-in pending while email verification is required', async () => {
    const { component, http, registration, router } = await submit(sharedPath);
    registration.flush({ verificationRequired: true }, { status: 202, statusText: 'Accepted' });
    http.expectNone('/api/users/login');
    expect(component.password).toBe('');
    expect(TestBed.inject(AuthService).currentUser()).toBeNull();
    expect(router.url).toBe('/register');
  });

  it('explains how to continue if sign-in fails after account creation', async () => {
    const { component, http, registration, router } = await submit(sharedPath);
    registration.flush(user, { status: 201, statusText: 'Created' });
    http.expectOne('/api/users/login').flush({}, { status: 503, statusText: 'Unavailable' });
    expect(component.errorMessage()).toBe('Your account was created. Log in to continue.');
    expect(component.shareState.returnTo).toBe(sharedPath);
    expect(router.url).toBe('/register');
  });
});
