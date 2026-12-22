import { HttpClient } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { catchError, EMPTY, Subscription, switchMap } from 'rxjs';

interface Release {
  _id: string;
  type: 'Single' | 'EP' | 'Album';
  title: string;
  artist: string;
  releaseDate: string;
  canEdit: boolean;
}
interface Catalogue { name: string; personal: boolean; releases: Release[] }

@Component({
  imports: [RouterLink, FormsModule],
  templateUrl: './releases.html',
  styleUrl: './releases.css',
})
export class Releases {
  private http = inject(HttpClient);
  private writing?: Subscription;
  private untilDestroyed = takeUntilDestroyed<Release>();
  bandId = '';
  catalogue = signal<Catalogue | null>(null);
  draft = signal<Release | null>(null);
  saving = signal(false);
  error = signal('');

  private get url() {
    return 'http://localhost:3000/api/bands/' + this.bandId + '/releases';
  }

  constructor() {
    inject(ActivatedRoute).paramMap.pipe(
      switchMap(params => {
        this.writing?.unsubscribe();
        this.saving.set(false);
        this.draft.set(null);
        this.error.set('');
        this.catalogue.set(null);
        this.bandId = params.get('id')!;
        return this.http.get<Catalogue>(this.url).pipe(catchError(() => {
          this.error.set('Could not open releases. Check your membership and try again.');
          return EMPTY;
        }));
      }),
      takeUntilDestroyed(),
    ).subscribe(data => this.catalogue.set(data));
  }

  open(row?: Release) {
    this.error.set('');
    this.draft.set(row ? { ...row } : {
      _id: '', title: '', artist: '', type: 'Single', releaseDate: '', canEdit: true,
    });
  }

  save(row: Release) {
    if (!row.canEdit || this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    const { type, title, artist, releaseDate } = row;
    const body = { type, title, artist, releaseDate };
    const request = row._id ? this.http.put<Release>(this.url + '/' + row._id, body)
      : this.http.post<Release>(this.url, body);
    this.writing = request.pipe(this.untilDestroyed).subscribe({
      next: saved => {
        this.catalogue.update(data => data && ({
          ...data, releases: [saved, ...data.releases.filter(r => r._id !== saved._id)],
        }));
        this.draft.set(null);
        this.saving.set(false);
      },
      error: err => {
        this.saving.set(false);
        if (err.status === 404 || err.status === 403 || err.status === 401) {
          this.catalogue.set(null);
          this.draft.set(null);
          this.error.set('Release unavailable. Check your membership.');
        } else this.error.set('Could not save this draft. Check the details and try again.');
      },
    });
  }
}
