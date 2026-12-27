import { ActionMenu } from '../../shared/action-menu';
import { BandInviteLink } from '../../shared/band-invite-link';
import { DatePipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { catchError, EMPTY, expand, forkJoin, ignoreElements, map, merge, Observable, of, Subject, switchMap, take, tap } from 'rxjs';
import { ReleaseCover, ReleaseSummary, releaseCoverUrl } from '../../shared/release-cover';
import { DemoService } from '../../services/demo';
import { BandService } from '../../services/band';
import { Band } from '../../models/band';
import { Demo } from '../../models/demo';

import { AuthService } from '../../services/auth';

@Component({
  imports: [ActionMenu, BandInviteLink, RouterLink, DatePipe, ReleaseCover],
  selector: 'app-demo-list',
  styleUrl: './demo-list.css',
  templateUrl: './demo-list.html',
})
export class DemoList {
  private bands = inject(BandService);
  private demos = inject(DemoService);
  private route = inject(ActivatedRoute);
  private readonly http = inject(HttpClient);
  private rows = signal<Demo[]>([]);
  band = signal<Band | null>(null);
  protected readonly featuredRelease = signal<ReleaseSummary | null>(null);
  protected readonly bandReleases = signal<ReleaseSummary[]>([]);
  protected coverForRelease(release: ReleaseSummary) {
    return releaseCoverUrl('/api/bands/' + this.band()?._id + '/releases', release);
  }
  protected readonly featuredCover = computed(() => {
    const release = this.featuredRelease();
    const band = this.band();
    return release && band ? releaseCoverUrl('/api/bands/' + band._id + '/releases', release) : null;
  });
  loading = signal(true);
  fetchingMore = signal(false);
  hasMore = signal(false);
  private readonly more = new Subject<void>();
  limit = signal(100);
  showMore() {
    this.limit.update(n => n + 100);
    this.more.next();
  }
  search(value: string) {
    this.query.set(value);
    this.limit.set(100);
    if (value.trim()) this.more.next();
  }
  sortBy(value: string) {
    this.sort.set(value);
    this.limit.set(100);
    if (value !== 'newest') this.more.next();
  }
  errorMessage = signal('');
  query = signal('');
  sort = signal('newest');
  visibleDemos = computed(() => {
    const term = this.query().trim().toLowerCase();
    const order = this.sort();
    return this.rows().filter(d => d.title.toLowerCase().includes(term))
      .sort((a, b) => {
        if (order === 'title') return a.title.localeCompare(b.title);
        const difference = Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
        return order === 'oldest' ? -difference : difference;
      });
  });

  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  protected openAction(demo: Demo, action: 'play' | 'edit' | 'upload' | 'share') {
    const band = this.band();
    this.router.navigate(['/demos', demo._id], {
      queryParams: { band: band?.personal ? null : band?._id, all: band ? null : 1,
        library: band?.personal ? 1 : null, action },
    });
  }

  constructor() {
    this.route.paramMap.pipe(
      switchMap(params => {
        this.rows.set([]);
        this.fetchingMore.set(false);
        this.hasMore.set(false);
        this.limit.set(100);
        this.band.set(null);
        this.featuredRelease.set(null);
        this.bandReleases.set([]);
        this.query.set('');
        this.loading.set(true);
        this.errorMessage.set('');
        return this.workspace(params.get('id')).pipe(
          switchMap(band => {
            this.band.set(band);
            const demos = this.demos.getDemos(band?._id).pipe(
              expand(({ before }) => {
                this.fetchingMore.set(false);
                this.hasMore.set(!!before);
                if (!before) return EMPTY;
                // Global search and non-default sorts need all pages. Normal
                // browsing waits for an explicit request for the next page.
                const trigger = this.query().trim() || this.sort() !== 'newest'
                  ? of(undefined) : this.more.pipe(take(1));
                return trigger.pipe(switchMap(() => {
                  this.fetchingMore.set(true);
                  return this.demos.getDemos(band?._id, before);
                }));
              }),
              map(({ items }) => band ? items.filter(d => d.bandId === band._id) : items),
            );
            const route = this.route.snapshot.routeConfig?.path;
            if (!band) return demos;
            if (route === 'bands/:id') {
              const releases = this.http.get<ReleaseSummary[]>('/api/bands/' + band._id + '/releases/summary').pipe(
                tap(rows => this.bandReleases.set(rows)), catchError(() => EMPTY), ignoreElements(),
              );
              return merge(demos, releases);
            }
            if (route !== '' && route !== 'library') return demos;
            const featured = this.http.get<ReleaseSummary | null>('/api/bands/' + band._id + '/releases/latest').pipe(
              tap(release => this.featuredRelease.set(release)),
              catchError(() => EMPTY),
              ignoreElements(),
            );
            return merge(demos, featured);
          }),
          catchError(() => {
            this.errorMessage.set('Could not open this library. Check your membership and try again.');
            this.loading.set(false);
            return EMPTY;
          }),
        );
      }),
      takeUntilDestroyed(),
    ).subscribe(rows => {
      this.rows.update(previous => [...previous, ...rows]);
      this.loading.set(false);
    });
  }

  private workspace(id: string | null): Observable<Band | null> {
    if (id) return this.bands.getBands().pipe(map(bands => {
      const match = bands.find(b => b._id === id && !b.personal);
      if (!match) throw new Error('Band unavailable');
      return match;
    }));
    switch (this.route.snapshot.routeConfig?.path) {
      case 'all': return of(null);
      case 'library': return this.bands.personal();
      default:
        return forkJoin([this.bands.getBands(), this.bands.favourite()]).pipe(
          switchMap(([bands, preference]) => {
            const favourite = bands.find(b => !b.personal && b._id === preference.favouriteBandId);
            return favourite ? of(favourite) : this.bands.personal();
          }),
        );
    }
  }
}
