import { HttpClient } from '@angular/common/http';
import { Component, effect, inject, input, signal } from '@angular/core';

export interface ReleaseSummary {
  _id: string;
  type: 'Single' | 'EP' | 'Album';
  title: string;
  artist: string;
  revision: number;
  crop: { x: number; y: number; zoom: number } | null;
  automaticCover?: boolean;
}

export function releaseCoverUrl(releasesUrl: string, release: ReleaseSummary) {
  return release.crop || release.automaticCover ? releasesUrl + '/' + release._id + '/cover?revision=' + release.revision : null;
}

@Component({
  selector: 'app-release-cover',
  template: `
    @if (image(); as src) {
      <img [src]="src" alt="" (error)="image.set(null)" />
    } @else {
      <span class="disc">{{ type() }}</span>
    }
  `,
  host: { 'aria-hidden': 'true' },
  styles: `
    :host { display: block; width: var(--release-cover-size, 4.5rem); aspect-ratio: 1 }
    img, .disc { display: block; width: 100%; height: 100%; aspect-ratio: 1 }
    img { object-fit: cover; border-radius: .5rem; border: 1px solid var(--border) }
    .disc {
      background: radial-gradient(circle, var(--action) 44%, transparent 45%), repeating-radial-gradient(#202029 0 2px,#37373d 3px);
      border-radius: 50%;
      display: grid;
      place-items: center;
      font: bold .77rem var(--mono);
      color: var(--action-text);
    }
  `,
})
export class ReleaseCover {
  readonly url = input<string | null>(null);
  readonly type = input.required<ReleaseSummary['type']>();
  protected readonly image = signal<string | null>(null);
  private readonly http = inject(HttpClient);

  constructor() {
    effect(cleanup => {
      const url = this.url();
      this.image.set(null);
      if (!url) return;
      let objectUrl: string | undefined;
      const request = this.http.get(url, { responseType: 'blob' }).subscribe({
        next: blob => {
          objectUrl = URL.createObjectURL(blob);
          this.image.set(objectUrl);
        },
        error: () => { /* Keep the fallback when the saved artwork is unavailable. */ },
      });
      cleanup(() => {
        request.unsubscribe();
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      });
    });
  }
}
