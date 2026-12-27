import { Component, DestroyRef, inject, input, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { map, Observable } from 'rxjs';
import { BandService } from '../services/band';

@Component({
  selector: 'app-band-invite-link',
  template: `
    <details #menu name="band-invite-link" (keydown.escape)="menu.open = false; trigger.focus()">
      <summary #trigger aria-label="Invite by link" title="Invite by link">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 16 8-8M7 10l-2 2a5 5 0 0 0 7 7l2-2m-4-10 2-2a5 5 0 0 1 7 7l-2 2"/></svg>
      </summary>
      <div class="invite-panel">
        @if (link(); as url) {
          <label>Invite link <input #linkInput readonly [value]="url"></label>
          <button type="button" class="secondary" (click)="copy(linkInput)">Copy link</button>
        }
        <button type="button" class="secondary" [disabled]="pending()" (click)="create()">Create invite link</button>
        <button type="button" class="secondary" [disabled]="pending()" (click)="revoke()">Revoke invite link</button>
        <p>One person can use the link within seven days. Creating a new link replaces the previous one.</p>
        @if (status()) { <p role="status">{{ status() }}</p> }
        @if (error()) { <p role="alert">{{ error() }}</p> }
      </div>
    </details>
  `,
  styles: `
    :host { display: inline-flex }
    summary { display: grid; place-items: center; width: 2.75rem; min-height: 2.75rem; border: 1px solid var(--border);
      border-radius: .65rem; background: var(--surface); color: var(--text); cursor: pointer; list-style: none }
    summary::-webkit-details-marker { display: none }
    summary:hover { border-color: var(--field-border) }
    .invite-panel { margin-top: .5rem; max-width: 24rem; padding: .8rem; border: 1px solid var(--border);
      border-radius: .65rem; display: flex; flex-wrap: wrap; gap: .45rem; background: var(--surface); color: var(--text) }
    label, p { flex-basis: 100%; margin: 0 }
  `,
})
export class BandInviteLink {
  readonly bandId = input.required<string>();
  private readonly api = inject(BandService);
  private readonly destroy = inject(DestroyRef);
  protected readonly pending = signal(false);
  protected readonly link = signal('');
  protected readonly status = signal('');
  protected readonly error = signal('');

  protected create() {
    this.update(true);
  }

  protected revoke() {
    this.update(false);
  }

  private update(create: boolean) {
    if (this.pending()) return;
    this.pending.set(true);
    this.status.set('');
    this.error.set('');
    const band = this.bandId();
    const request: Observable<{ path: string } | null> = create ? this.api.createInviteLink(band)
      : this.api.revokeInviteLink(band).pipe(map(() => null));
    request.pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: result => {
        this.pending.set(false);
        this.link.set(result ? new URL(result.path, window.location.origin).href : '');
        this.status.set(result ? 'Invite link created.' : 'Invite link revoked.');
      },
      error: error => {
        this.pending.set(false);
        this.error.set(error.error?.message || 'Could not update the invite link.');
      },
    });
  }

  protected async copy(input: HTMLInputElement) {
    try {
      await navigator.clipboard.writeText(input.value);
      this.status.set('Invite link copied.');
    } catch {
      input.focus();
      input.select();
      this.status.set('Select and copy the invite link.');
    }
  }
}
