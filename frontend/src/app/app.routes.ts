import { Listen } from './shared/listen';
import { Routes } from '@angular/router';
import { DemoList } from './demos/demo-list/demo-list';
import { DemoDetail } from './demos/demo-detail/demo-detail';
import { DemoCreate } from './demos/demo-create/demo-create';
import { Login } from './login/login';
import { Register } from './register/register';

import { authGuard } from './guards/auth.guard';

export const routes: Routes = [
  { path: 's/:token', component: Listen, canActivate: [authGuard] },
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
  { path: 'demos/new', component: DemoCreate, canActivate: [authGuard] },
  { path: 'demos/:id', component: DemoDetail, canActivate: [authGuard] },
];
