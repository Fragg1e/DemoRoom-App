import { HttpClient } from '@angular/common/http';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';

interface SetRecord {
  id: string;
  title: string;
  path: string;
  demoIds: string[];
  revision: number;
}
interface DemoChoice { id: string; title: string }
interface SetLibrary { sets: SetRecord[]; demos: DemoChoice[] }

@Component({
  imports: [FormsModule, RouterLink],
  template: `
    <main>
      <h1>Listening sets</h1>
      <p>Arrange your shared demos into one listening link. Listeners only see demos they already have permission to play. Manage approvals from each demo’s Share settings.</p>
      @if (error()) { <p role="alert">{{ error() }}</p> }
      @if (library(); as data) {
        <form class="card" (ngSubmit)="save()">
          <h2>{{ editing() ? 'Edit listening set' : 'New listening set' }}</h2>
          <label>Set name <input name="title" [ngModel]="title()" (ngModelChange)="title.set($event)"
            required maxlength="100" [disabled]="busy()" /></label>
          <label>Add a shared demo
            <select #demo [disabled]="busy() || selected().length >= 30">
              <option value="">Choose a demo</option>
              @for (item of data.demos; track item.id) {
                @if (!selected().includes(item.id)) { <option [value]="item.id">{{ item.title }}</option> }
              }
            </select>
          </label>
          <button type="button" class="secondary" [disabled]="busy() || selected().length >= 30"
            (click)="add(demo.value)">Add demo</button>
          @if (selected().length) {
            <ol>
              @for (id of selected(); track id; let i = $index) {
                <li>
                  <span>{{ name(id) }}</span>
                  <div class="actions">
                    <button type="button" class="secondary" [disabled]="busy() || i === 0" (click)="move(i, -1)"
                      [attr.aria-label]="'Move ' + name(id) + ' up'">↑</button>
                    <button type="button" class="secondary" [disabled]="busy() || i === selected().length - 1" (click)="move(i, 1)"
                      [attr.aria-label]="'Move ' + name(id) + ' down'">↓</button>
                    <button type="button" class="secondary" [disabled]="busy()" (click)="remove(id)"
                      [attr.aria-label]="'Remove ' + name(id)">Remove</button>
                  </div>
                </li>
              }
            </ol>
          }
          <div class="actions">
            <button type="submit" [disabled]="busy() || !title().trim() || !selected().length">Save set</button>
            @if (editing()) {
              <button type="button" class="secondary" [disabled]="busy()" (click)="reset()">Cancel edit</button>
            }
          </div>
        </form>
        @for (item of data.sets; track item.id) {
          <article class="card">
            <h2>{{ item.title }}</h2>
            <a [routerLink]="item.path">Open listening link</a>
            <label>Share URL <input readonly [value]="link(item.path)" (focus)="selectText($event)" /></label>
            <div class="actions">
              <button type="button" class="secondary" [disabled]="busy()" (click)="edit(item)">Edit</button>
              @if (confirming() === item.id) {
                <button type="button" [disabled]="busy()" (click)="revoke(item)">Revoke this link</button>
                <button type="button" class="secondary" [disabled]="busy()" (click)="confirming.set(null)">Cancel</button>
              } @else {
                <button type="button" class="secondary" [disabled]="busy()" (click)="confirming.set(item.id)">Revoke link…</button>
              }
            </div>
          </article>
        }
      } @else if (busy()) {
        <p role="status">Loading listening sets…</p>
      } @else {
        <button type="button" (click)="load()">Retry</button>
      }
    </main>
  `,
  styles: `
    main { max-width: 48rem; margin: auto }
    form, article { display: grid; grid-template-columns: minmax(0, 1fr); gap: .75rem; margin-block: 1rem }
    h2 { margin: 0 }
    label { display: grid; grid-template-columns: minmax(0, 1fr); gap: .35rem }
    li { margin-block: .75rem }
    li .actions { margin-top: .35rem }
    .actions { display: flex; flex-wrap: wrap; gap: .5rem }
    button { justify-self: start }
  `,
})
export class ListeningSets {
  private readonly http = inject(HttpClient);
  private readonly destroy = inject(DestroyRef);
  private readonly url = '/api/listening-sets';
  protected readonly library = signal<SetLibrary | null>(null);
  protected readonly title = signal('');
  protected readonly selected = signal<string[]>([]);
  protected readonly editing = signal<SetRecord | null>(null);
  protected readonly confirming = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  constructor() {
    this.load();
  }

  protected load() {
    this.busy.set(true);
    this.error.set('');
    this.http.get<SetLibrary>(this.url).pipe(takeUntilDestroyed(this.destroy),
      finalize(() => this.busy.set(false))).subscribe({
        next: data => this.library.set(data),
        error: () => this.error.set('Could not load listening sets.'),
      });
  }

  protected name(id: string) {
    return this.library()?.demos.find(demo => demo.id === id)?.title ?? 'Unavailable demo';
  }

  protected link(path: string) {
    return new URL(path, location.origin).href;
  }

  protected selectText(event: FocusEvent) {
    (event.target as HTMLInputElement).select();
  }

  protected add(id: string) {
    if (id && !this.selected().includes(id) && this.selected().length < 30) {
      this.selected.update(ids => [...ids, id]);
    }
  }

  protected move(index: number, offset: number) {
    const target = index + offset;
    if (target < 0 || target >= this.selected().length) return;
    const ids = [...this.selected()];
    [ids[index], ids[target]] = [ids[target], ids[index]];
    this.selected.set(ids);
  }

  protected remove(id: string) {
    this.selected.update(ids => ids.filter(item => item !== id));
  }

  protected edit(item: SetRecord) {
    this.title.set(item.title);
    this.selected.set([...item.demoIds]);
    this.editing.set(item);
  }

  protected reset() {
    this.editing.set(null);
    this.title.set('');
    this.selected.set([]);
  }

  protected save() {
    const title = this.title().trim();
    if (this.busy() || !title || !this.selected().length) return;
    const editing = this.editing();
    const body = { title, demoIds: this.selected() };
    this.busy.set(true);
    this.error.set('');
    const request = editing ? this.http.patch<SetRecord>(this.url + '/' + editing.id,
      { ...body, revision: editing.revision }) : this.http.post<SetRecord>(this.url, body);
    request.pipe(takeUntilDestroyed(this.destroy), finalize(() => this.busy.set(false))).subscribe({
      next: item => {
        this.library.update(data => data && { ...data,
          sets: editing ? data.sets.map(set => set.id === item.id ? item : set) : [...data.sets, item] });
        this.reset();
      },
      error: error => this.error.set(error.status === 409
        ? 'This set changed in another tab. Reload and reopen the set before editing again.'
        : 'Could not save this set. Check that each selected demo is still shared by you.'),
    });
  }

  protected revoke(item: SetRecord) {
    this.busy.set(true);
    this.error.set('');
    this.http.delete(this.url + '/' + item.id).pipe(takeUntilDestroyed(this.destroy),
      finalize(() => this.busy.set(false))).subscribe({
        next: () => {
          this.library.update(data => data && { ...data, sets: data.sets.filter(set => set.id !== item.id) });
          this.confirming.set(null);
          if (this.editing()?.id === item.id) this.reset();
        },
        error: () => this.error.set('Could not revoke the link. Try again.'),
      });
  }
}
