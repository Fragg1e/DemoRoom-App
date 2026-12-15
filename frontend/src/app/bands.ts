import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { forkJoin, Observable } from 'rxjs';
import { Band } from './models/band';
import { AuthService } from './services/auth';
import { BandService, Roster } from './services/band';

@Component({
  imports: [RouterLink],
  templateUrl: './bands.html',
  styles: `
    main, section { display: grid; gap: 1rem; overflow-wrap: anywhere }
    .row { display: flex; flex-wrap: wrap; align-items: center; gap: .75rem }
    .row > :first-child { flex: 1 1 12rem; margin: 0; min-width: 0 }
    form.row { align-items: baseline }
    button.secondary { background: transparent; color: var(--link); border-color: var(--border) }
    button.secondary:hover:not(:disabled) { color: var(--action-text) }
  `,
})
export class Bands {
  api = inject(BandService);
  user = inject(AuthService).currentUser;
  private destroyRef = inject(DestroyRef);
  bands = signal<Band[]>([]);
  invitations = signal<Pick<Band, '_id' | 'name'>[]>([]);
  favourite = signal<string | null>(null);
  managing = signal<string | null>(null);
  roster = signal<Roster | null>(null);
  pending = signal(false);
  error = signal('');
  loaded = signal(false);

  constructor() {
    this.refresh();
  }

  private run<T>(request: Observable<T>, done: (value: T) => void) {
    if (this.pending()) return;
    this.pending.set(true);
    this.error.set('');
    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: result => {
        this.pending.set(false);
        done(result);
      },
      error: err => {
        this.pending.set(false);
        this.error.set(err.error?.message || 'Could not complete the request. Please try again.');
      },
    });
  }

  refresh() {
    this.managing.set(null);
    this.roster.set(null);
    this.run(forkJoin([this.api.getBands(), this.api.invitations(), this.api.favourite()]),
      ([bands, invitations, favourite]) => {
        this.bands.set(bands.filter(b => !b.personal));
        this.invitations.set(invitations);
        this.favourite.set(favourite.favouriteBandId);
        this.loaded.set(true);
      });
  }

  change(action: Observable<unknown>, input?: HTMLInputElement) {
    this.run(action, () => {
      if (input) input.value = '';
      this.refresh();
    });
  }

  toggleFavourite(id: string) {
    this.run(this.api.setFavourite(this.favourite() === id ? null : id),
      result => this.favourite.set(result.favouriteBandId));
  }

  leave(band: Band) {
    if (window.confirm('Leave ' + band.name + '? You will lose access to its demos.')) {
      this.change(this.api.respond(band._id, 'leave'));
    }
  }

  manage(id: string) {
    this.roster.set(null);
    this.managing.set(id);
    this.run(this.api.members(id), result => this.roster.set(result));
  }

  updateMembers(id: string, action: Observable<void>) {
    this.run(action, () => this.manage(id));
  }

  remove(band: Band, member: Roster['members'][number]) {
    if (window.confirm('Remove ' + member.username + ' from ' + band.name + '?')) {
      this.updateMembers(band._id, this.api.remove(band._id, 'members', member._id));
    }
  }
}
