import { Component, DestroyRef, inject, input, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { type Observable } from 'rxjs';
import { SharingService, type SharingState } from './sharing-service';

@Component({
  selector: 'app-sharing-panel',
  template: `
    <details (toggle)="open($event)">
      <summary>Sharing</summary>
      @if (state(); as sharing) {
        @if (sharing.token; as token) {
          <label for="share-url">Listening link</label>
          <input id="share-url" readonly [value]="link(token)" (focus)="$any($event.target).select()" />
          <button type="button" (click)="copy(token)">Copy link</button>
          <button type="button" (click)="change(false)" [disabled]="busy()">Stop sharing</button>
          <h3>Listener access</h3>
          @for (listener of sharing.listeners; track listener.id) {
            <p>{{ listener.name }} · {{ listener.approved ? 'Approved' : 'Pending' }}</p>
            @if (!listener.approved) {
              <button type="button" (click)="approve(listener.id)" [disabled]="busy()">Approve {{ listener.name }}</button>
            }
            <button type="button" (click)="remove(listener.id)" [disabled]="busy()">Remove {{ listener.name }}</button>
          } @empty {
            <p>No access requests yet.</p>
          }
          <button type="button" (click)="load()" [disabled]="busy()">Refresh requests</button>
        } @else {
          <button type="button" (click)="change(true)" [disabled]="busy()">Enable sharing</button>
        }
      } @else if (!busy()) {
        <button type="button" (click)="load()">Load sharing settings</button>
      }
      <p role="status">{{ busy() ? 'Updating sharing…' : message() }}</p>
    </details>
  `,
})
export class SharingPanel {
  readonly demoId = input.required<string>();
  private readonly sharing = inject(SharingService);
  private readonly destroy = inject(DestroyRef);
  protected readonly state = signal<SharingState | null>(null);
  protected readonly busy = signal(false);
  protected readonly message = signal('');

  protected open(event: Event) {
    if ((event.target as HTMLDetailsElement).open) this.load();
  }

  protected load() { this.update(this.sharing.owner(this.demoId())); }

  protected change(enabled: boolean) {
    this.update(this.sharing.setEnabled(this.demoId(), enabled));
  }

  protected approve(id: string) { this.update(this.sharing.approve(this.demoId(), id)); }

  protected remove(id: string) { this.update(this.sharing.remove(this.demoId(), id)); }

  protected link(token: string) { return new URL('/s/' + token, window.location.origin).href; }

  protected async copy(token: string) {
    try {
      await navigator.clipboard.writeText(this.link(token));
      this.message.set('Link copied.');
    } catch {
      this.message.set('Select the link and copy it.');
    }
  }

  private update(request: Observable<SharingState>) {
    if (this.busy()) return;
    this.busy.set(true);
    this.message.set('');
    request.pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: state => { this.state.set(state); this.busy.set(false); },
      error: () => { this.message.set('Could not update sharing. Try again.'); this.busy.set(false); },
    });
  }
}
