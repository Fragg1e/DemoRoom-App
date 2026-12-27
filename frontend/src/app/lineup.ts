import { ActionMenu } from './shared/action-menu';
import { BandInviteLink } from './shared/band-invite-link';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, map, of, startWith, Subject, switchMap } from 'rxjs';
import { InstrumentPicker } from './instrument-picker';
import { BandService, Musician, Roster } from './services/band';
import { AuthService } from './services/auth';

@Component({
  imports: [ActionMenu, BandInviteLink, InstrumentPicker, RouterLink],
  templateUrl: './lineup.html',
  styles: `
    main { max-width: 48rem; margin: auto; overflow-wrap: anywhere }
    .card { display: grid; gap: .55rem; margin: .85rem 0 }
    fieldset { min-width: 0 }
    .member-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: .5rem }
    .member { grid-template-columns: 3rem 1fr auto; align-items: center; gap: 1rem;
      color: inherit; text-decoration: none }
    .member:hover, .member:focus-visible { border-color: var(--link) }
    strong { display: block; font-size: 1.15rem }
    small, .arrow { color: var(--link) }
    .arrow { font-size: 1.5rem }
    .actions { display: flex; flex-wrap: wrap; gap: .6rem; margin-top: .75rem }
    p { white-space: pre-wrap }
  `
})
export class Lineup {
  private api = inject(BandService);
  protected auth = inject(AuthService);
  private destroy = inject(DestroyRef);
  private reload = new Subject<void>();
  id = '';
  accountId: string | null = null;
  roster = signal<Roster | null>(null);
  musician = signal<Musician | null>(null);
  editing = signal(false);
  suggestions = signal<string[]>([]);
  selected = signal<string[]>([]);
  saving = signal(false);
  error = signal('');

  removing = signal(false);

  remove(roster: Roster, member: Roster['members'][number]) {
    const id = this.id;
    if (this.removing() || this.auth.currentUser()?.id !== roster.ownerId || member._id === roster.ownerId ||
      !window.confirm('Remove ' + member.username + ' from ' + roster.name + '?')) return;
    this.removing.set(true);
    this.api.remove(id, 'members', member._id).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: () => {
        this.removing.set(false);
        if (id === this.id) this.reload.next();
      },
      error: () => {
        this.removing.set(false);
        if (id === this.id) this.error.set('Could not remove this member.');
      },
    });
  }

  constructor() {
    inject(ActivatedRoute).paramMap.pipe(
      switchMap(params => {
        this.id = params.get('id')!;
        this.accountId = params.get('accountId');
        this.editing.set(false);
        this.error.set('');
        this.roster.set(null);
        this.musician.set(null);
        return this.reload.pipe(startWith(null), switchMap(() => this.accountId
          ? this.api.musician(this.id, this.accountId).pipe(map(musician => ({ musician })))
          : this.api.members(this.id).pipe(map(roster => ({ roster })))
        ), catchError(() => of(null)));
      }), takeUntilDestroyed()
    ).subscribe(result => {
      if (!result) {
        this.roster.set(null);
        this.error.set('This lineup or musician is unavailable.');
      } else if ('musician' in result) this.musician.set(result.musician);
      else this.roster.set(result.roster);
    });
  }

  edit(roster: Roster) {
    this.selected.set(roster.mine.instruments);
    this.editing.set(true);
    this.auth.profile().pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: profile => this.suggestions.set(profile.instruments), error: () => this.suggestions.set([])
    });
  }

  save(shareProfile: boolean, shareMembership: boolean) {
    if (this.saving() || !this.selected().length) return;
    this.saving.set(true);
    this.error.set('');
    const id = this.id;
    this.api.updateMembership(id, { instruments: this.selected(), shareProfile, shareMembership })
      .pipe(takeUntilDestroyed(this.destroy)).subscribe({
        next: () => {
          this.saving.set(false);
          if (this.id !== id) return;
          this.editing.set(false);
          this.reload.next();
        },
        error: () => {
          this.saving.set(false);
          if (this.id === id) this.error.set('Could not save your instruments. Please try again.');
        }
      });
  }
}
