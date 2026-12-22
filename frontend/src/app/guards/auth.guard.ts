import { Location } from '@angular/common';
import { inject } from '@angular/core';
import { RedirectCommand, Router, type CanActivateFn } from '@angular/router';
import { AuthService } from '../services/auth';
import { shareState } from './share-state';

export function readShareState() {
  const state = inject(Location).getState() as {returnTo?: unknown} | null;
  return shareState(state?.returnTo);
}

export const authGuard: CanActivateFn = (_, state) => {
  if (inject(AuthService).isAuthenticated()) return true;
  return new RedirectCommand(inject(Router).parseUrl('/login'), {state: shareState(state.url)});
};
