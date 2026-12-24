import { ActionMenu } from './shared/action-menu';
import { InstrumentPicker } from './instrument-picker';
import { Playback } from './player';
import { Component, ElementRef, ViewChild, viewChild, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { forkJoin, Observable } from 'rxjs';
import { Band } from './models/band';
import { AuthService } from './services/auth';
import { BandService, Roster } from './services/band';

@Component({
  imports: [RouterLink, InstrumentPicker, ActionMenu],
  templateUrl: './bands.html',
  styleUrl: './bands.css',
})
export class Bands {
  private readonly playback = inject(Playback);
  api = inject(BandService);
  private auth = inject(AuthService);
  user = this.auth.currentUser;
  instruments = signal<string[]>([]);
  suggestions = signal<string[]>([]);
  picking = signal(false);
  picker = viewChild(InstrumentPicker);
  joining?: Pick<Band, '_id' | 'name'>;
  private destroyRef = inject(DestroyRef);
  bands = signal<Band[]>([]);
  invitations = signal<Pick<Band, '_id' | 'name'>[]>([]);
  favourite = signal<string | null>(null);
  managing = signal<string | null>(null);
  roster = signal<Roster | null>(null);
  inviteLink = signal<{ bandId: string; url: string } | null>(null);
  inviteStatus = signal('');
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

  @ViewChild('editor') editor!: ElementRef<HTMLDialogElement>;
  @ViewChild('name') name!: ElementRef<HTMLInputElement>;
  editing?: Band;
  private trigger?: HTMLButtonElement;

  openEditor(trigger: HTMLButtonElement, band?: Band, invite?: Pick<Band, '_id' | 'name'>) {
    this.trigger = trigger;
    this.editing = band;
    this.joining = invite;
    this.instruments.set([]);
    this.picking.set(!band);
    if (!band) this.auth.profile().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: profile => this.suggestions.set(profile.instruments), error: () => this.suggestions.set([])
    });
    this.error.set('');
    this.name.nativeElement.value = band?.name ?? '';
    this.editor.nativeElement.showModal();
    if (!invite) this.name.nativeElement.focus();
  }

  dismiss() {
    if (this.pending()) return;
    this.picking.set(false);
    this.editor.nativeElement.close();
    this.error.set('');
    this.trigger?.focus();
  }

  save(name: string) {
    if (!this.editing && (!this.instruments().length || this.picker()?.pending())) return;
    if (this.joining) {
      this.run(this.api.respond(this.joining._id, 'accept', this.instruments()), () => {
        this.dismiss();
        this.refresh();
      });
      return;
    }
    if (!name || name.length > 60 || this.pending()) return;
    const action = this.editing
      ? this.api.updateBand(this.editing._id, { name })
      : this.api.createBand(name, this.instruments());
    this.run(action, saved => {
      this.bands.update(bands => this.editing
        ? bands.map(b => b._id === saved._id ? saved : b)
        : [...bands, saved]);
      this.dismiss();
    });
  }

  change(action: Observable<unknown>) {
    this.run(action, () => this.refresh());
  }

  toggleFavourite(id: string) {
    this.run(this.api.setFavourite(this.favourite() === id ? null : id),
      result => this.favourite.set(result.favouriteBandId));
  }

  leave(band: Band) {
    if (window.confirm('Leave ' + band.name + '? You will lose access to the band library. Links you already shared will stay active until you stop sharing from Reviews.')) {
      this.run(this.api.respond(band._id, 'leave'), () => {
        this.playback.recheck();
        this.refresh();
      });
    }
  }

  manage(id: string) {
    this.roster.set(null);
    this.managing.set(id);
    this.run(this.api.members(id), result => this.roster.set(result));
  }

  createInviteLink(bandId: string) {
    this.run(this.api.createInviteLink(bandId), ({ path }) => {
      this.inviteLink.set({ bandId, url: new URL(path, window.location.origin).href });
      this.inviteStatus.set('Invite link created.');
    });
  }

  revokeInviteLink(bandId: string) {
    this.run(this.api.revokeInviteLink(bandId), () => {
      if (this.inviteLink()?.bandId === bandId) this.inviteLink.set(null);
      this.inviteStatus.set('Invite link revoked.');
    });
  }

  async copyInviteLink(input: HTMLInputElement) {
    try {
      await navigator.clipboard.writeText(input.value);
      this.inviteStatus.set('Invite link copied.');
    } catch {
      input.select();
      this.inviteStatus.set('Select and copy the invite link.');
    }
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
