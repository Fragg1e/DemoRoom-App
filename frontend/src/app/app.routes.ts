import { Routes } from '@angular/router';
import { DemoList } from './demos/demo-list/demo-list';
import { Login } from './login/login';
import { Register } from './register/register';

import { authGuard } from './guards/auth.guard';

export const routes: Routes = [
  { path: 'listen/:token', title: 'Listen | DemoRoom', loadComponent: () => import('./shared/listen').then(m => m.Listen), data: { listenOnly: true } },
  { path: 'sets/:token', title: 'Listening set | DemoRoom', loadComponent: () => import('./shared-listening-set').then(m => m.SharedListeningSet), canActivate: [authGuard] },
  { path: 'sets', title: 'Listening sets | DemoRoom', loadComponent: () => import('./listening-sets').then(m => m.ListeningSets), canActivate: [authGuard] },
  { path: 'review', title: 'Reviews | DemoRoom', loadComponent: () => import('./review-inbox').then(m => m.ReviewInbox), canActivate: [authGuard] },
  { path: 's/:token', title: 'Shared demo | DemoRoom', loadComponent: () => import('./shared/listen').then(m => m.Listen), canActivate: [authGuard] },
  { path: 'join/:token', title: 'Join a band | DemoRoom', loadComponent: () => import('./join-band').then(m => m.JoinBand), canActivate: [authGuard] },
  { path: '', title: 'Home | DemoRoom', component: DemoList, canActivate: [authGuard] },
  { path: 'library', title: 'My demos | DemoRoom', component: DemoList, canActivate: [authGuard] },
  { path: 'all', title: 'All demos | DemoRoom', component: DemoList, canActivate: [authGuard] },
  { path: 'bands', title: 'Bands | DemoRoom', loadComponent: () => import('./bands').then(m => m.Bands), canActivate: [authGuard] },
  { path: 'bands/:id/lineup', title: 'Band lineup | DemoRoom', loadComponent: () => import('./lineup').then(m => m.Lineup), canActivate: [authGuard] },
  { path: 'bands/:id/lineup/:accountId', title: 'Musician profile | DemoRoom', loadComponent: () => import('./lineup').then(m => m.Lineup), canActivate: [authGuard] },
  { path: 'bands/:id/releases', title: 'Releases | DemoRoom', loadComponent: () => import('./releases').then(m => m.Releases), canActivate: [authGuard] },
  { path: 'bands/:id', title: 'Band demos | DemoRoom', component: DemoList, canActivate: [authGuard] },
  { path: 'account', title: 'Account | DemoRoom', loadComponent: () => import('./account').then(m => m.AccountPage), canActivate: [authGuard] },
  { path: 'login', title: 'Log in | DemoRoom', component: Login },
  { path: 'register', title: 'Create an account | DemoRoom', component: Register },
  { path: 'recover', title: 'Recover your account | DemoRoom', loadComponent: () => import('./recover').then(m => m.Recover) },
  { path: 'verify-email', title: 'Verify your email | DemoRoom', loadComponent: () => import('./verify-email').then(m => m.VerifyEmail) },
  { path: 'support', title: 'Help and reporting | DemoRoom', loadComponent: () => import('./support').then(m => m.Support) },
  { path: 'privacy', title: 'Privacy notice | DemoRoom', loadComponent: () => import('./legal').then(m => m.LegalPage) },
  { path: 'copyright', title: 'Copyright reports | DemoRoom', loadComponent: () => import('./legal').then(m => m.LegalPage), data: { copyright: true } },
  { path: 'demos/new', title: 'New demo | DemoRoom', loadComponent: () => import('./demos/demo-create/demo-create').then(m => m.DemoCreate), canActivate: [authGuard] },
  { path: 'demos/:id', title: 'Demo details | DemoRoom', loadComponent: () => import('./demos/demo-detail/demo-detail').then(m => m.DemoDetail), canActivate: [authGuard] },
];
