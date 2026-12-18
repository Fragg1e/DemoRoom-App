import { Location } from '@angular/common';
import { routes } from './app.routes';
import { TestBed } from '@angular/core/testing';
import { AuthService } from './services/auth';
import { Router, provideRouter } from '@angular/router';
import { App } from './app';

describe('App', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideRouter([])],
    }).compileComponents();
  });

  afterEach(() => {
    delete document.documentElement.dataset['theme'];
  });

  it.each(['.toolbar-actions a', '.login-link'])('preserves the demo through registration via %s', async selector => {
    const router = TestBed.inject(Router);
    router.resetConfig(routes);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const returnTo = '/s/' + 'a'.repeat(43);
    await router.navigateByUrl('/register', { state: { returnTo } });
    await fixture.whenStable();
    fixture.nativeElement.querySelector(selector).click();
    await fixture.whenStable();
    expect(router.url).toBe('/login');
    expect(TestBed.inject(Location).getState()).toMatchObject({ returnTo });
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('accents only Room and names the home link DemoRoom', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const compiled = fixture.nativeElement as HTMLElement;
    const home = compiled.querySelector('.home-link');
    expect(home?.textContent).toBe('DemoRoom');
    expect(home?.getAttribute('aria-label')).toBe('DemoRoom');
    expect(home?.querySelector('.wordmark-accent')?.textContent).toBe('Room');
  });

  it('identifies only the selected navigation link', async () => {
    TestBed.overrideProvider(AuthService, { useValue: { token: () => 'jwt', currentUser: () => ({ username: 'Alice' }) } });
    const router = TestBed.inject(Router);
    router.resetConfig([{ path: 'bands', children: [] }]);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await router.navigateByUrl('/bands');
    await fixture.whenStable();
    const links = fixture.nativeElement.querySelectorAll('nav [aria-current="page"]');
    expect(links.length).toBe(1);
    expect(links[0].textContent).toContain('Bands');
  });

  it('starts in dark mode and switches between themes', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const toggle = fixture.nativeElement.querySelector('input[type="checkbox"]') as HTMLInputElement;

    expect(toggle.checked).toBe(true);
    expect(document.documentElement.dataset['theme']).toBe('dark');

    toggle.click();
    await fixture.whenStable();
    expect(document.documentElement.dataset['theme']).toBe('light');

    toggle.click();
    await fixture.whenStable();
    expect(document.documentElement.dataset['theme']).toBe('dark');
  });
});
