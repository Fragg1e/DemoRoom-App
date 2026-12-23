import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, computed, effect, inject, input, output, signal } from '@angular/core';

@Component({
  selector: 'app-photo-avatar',
  template: `
    <span class="avatar" aria-hidden="true">
      @if (image(); as src) {
        <img [src]="src" alt="" (error)="image.set(null)" />
      } @else {
        {{ initials() }}
      }
    </span>
  `,
  styles: `
    :host { display: inline-flex; flex: none }
    .avatar { width: var(--photo-avatar-size, 2rem); height: var(--photo-avatar-size, 2rem); overflow: hidden }
    img { display: block; width: 100%; height: 100%; object-fit: cover }
  `,
})
export class PhotoAvatar {
  readonly username = input<string | null>(null);
  readonly photoUrl = input<string | null>(null);
  readonly refresh = input(0);
  readonly denied = output<HttpErrorResponse>();
  readonly image = signal<string | null>(null);
  readonly initials = computed(() => {
    const name = this.username()?.trim();
    return name ? name.split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join('').toLocaleUpperCase() : '?';
  });
  private readonly http = inject(HttpClient);

  constructor() {
    effect(cleanup => {
      const photoUrl = this.photoUrl();
      this.refresh();
      this.image.set(null);
      if (!photoUrl) return;

      let objectUrl: string | undefined;
      const request = this.http.get(photoUrl, { responseType: 'blob' }).subscribe({
        next: photo => {
          objectUrl = URL.createObjectURL(photo);
          this.image.set(objectUrl);
        },
        error: (error: HttpErrorResponse) => {
          if ([401, 403, 404, 409].includes(error.status)) this.denied.emit(error);
        },
      });
      cleanup(() => {
        request.unsubscribe();
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      });
    });
  }
}
