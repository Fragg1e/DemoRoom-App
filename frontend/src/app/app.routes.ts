import { Routes } from '@angular/router';
import { DemoList } from './demos/demo-list/demo-list';
import { Login } from './login/login';
import { Register } from './register/register';

import { authGuard } from './guards/auth.guard';

export const routes: Routes = [
  { path: 'listen/:token', loadComponent: () => import('./shared/listen').then(m => m.Listen), data: { listenOnly: true } },
  { path: 'sets/:token', loadComponent: () => import('./shared-listening-set').then(m => m.SharedListeningSet), canActivate: [authGuard] },
  { path: 'sets', loadComponent: () => import('./listening-sets').then(m => m.ListeningSets), canActivate: [authGuard] },
  { path: 'review', loadComponent: () => import('./review-inbox').then(m => m.ReviewInbox), canActivate: [authGuard] },
  { path: 's/:token', loadComponent: () => import('./shared/listen').then(m => m.Listen), canActivate: [authGuard] },
  { path: 'join/:token', loadComponent: () => import('./join-band').then(m => m.JoinBand), canActivate: [authGuard] },
  { path: '', component: DemoList, canActivate: [authGuard] },
  { path: 'library', component: DemoList, canActivate: [authGuard] },
  { path: 'all', component: DemoList, canActivate: [authGuard] },
  { path: 'bands', loadComponent: () => import('./bands').then(m => m.Bands), canActivate: [authGuard] },
  { path: 'bands/:id/lineup', loadComponent: () => import('./lineup').then(m => m.Lineup), canActivate: [authGuard] },
  { path: 'bands/:id/lineup/:accountId', loadComponent: () => import('./lineup').then(m => m.Lineup), canActivate: [authGuard] },
  { path: 'bands/:id/releases', loadComponent: () => import('./releases').then(m => m.Releases), canActivate: [authGuard] },
  { path: 'bands/:id', component: DemoList, canActivate: [authGuard] },
  { path: 'account', loadComponent: () => import('./account').then(m => m.AccountPage), canActivate: [authGuard] },
  { path: 'login', component: Login },
  { path: 'register', component: Register },
  { path: 'demos/new', loadComponent: () => import('./demos/demo-create/demo-create').then(m => m.DemoCreate), canActivate: [authGuard] },
  { path: 'demos/:id', loadComponent: () => import('./demos/demo-detail/demo-detail').then(m => m.DemoDetail), canActivate: [authGuard] },
];
