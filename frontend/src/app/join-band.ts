import { Component, DestroyRef, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { catchError, EMPTY, switchMap } from 'rxjs';
import { InstrumentPicker } from './instrument-picker';
import { BandService } from './services/band';

@Component({
  imports: [InstrumentPicker, RouterLink],
  template: `
    <main>
      <a routerLink="/bands">← Back to bands</a>
      @if (loading()) {
        <p role="status">Loading invitation…</p>
      } @else if (band(); as name) {
        <h1>Join {{ name }}</h1>
        <form (submit)="$event.preventDefault(); join()">
          <app-instrument-picker label="What do you play in this band?" [(selected)]="instruments"
            [disabled]="joining()" />
          <button type="submit" [disabled]="joining() || !instruments().length || picker()?.pending()">Join band</button>
        </form>
      }
      @if (error()) { <p role="alert">{{ error() }}</p> }
    </main>
  `,
})
export class JoinBand {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(BandService);
  private readonly destroy = inject(DestroyRef);
  readonly band = signal('');
  readonly instruments = signal<string[]>([]);
  readonly picker = viewChild(InstrumentPicker);
  readonly loading = signal(true);
  readonly joining = signal(false);
  readonly error = signal('');

  constructor() {
    this.route.paramMap.pipe(
      switchMap(params => {
        this.band.set('');
        this.instruments.set([]);
        this.error.set('');
        this.loading.set(true);
        return this.api.inviteLink(params.get('token') ?? '').pipe(catchError(err => {
          this.failed(err.status);
          return EMPTY;
        }));
      }),
      takeUntilDestroyed(this.destroy),
    ).subscribe(result => {
      this.band.set(result.name);
      this.loading.set(false);
    });
  }

  join() {
    if (!this.band() || this.joining() || !this.instruments().length || this.picker()?.pending()) return;
    this.joining.set(true);
    this.error.set('');
    const token = this.route.snapshot.paramMap.get('token') ?? '';
    this.api.joinByLink(token, this.instruments()).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: ({ bandId }) => void this.router.navigate(['/bands', bandId], { replaceUrl: true }),
      error: err => this.failed(err.status),
    });
  }

  private failed(status: number) {
    this.loading.set(false);
    this.joining.set(false);
    if (status === 404 || status === 400) {
      this.band.set('');
      this.error.set('This invitation link is unavailable. Ask the band owner for a new one.');
    } else {
      this.error.set('Could not complete the request. Please try again.');
    }
  }
}
