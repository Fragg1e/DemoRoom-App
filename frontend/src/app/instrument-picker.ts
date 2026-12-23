import { Component, computed, input, model, signal } from '@angular/core';

@Component({
  selector: 'app-instrument-picker',
  template: `
    <fieldset [disabled]="disabled()">
      <legend>{{ label() }}</legend>
      <div>
        @for (name of options(); track name) {
          <button type="button" [attr.aria-pressed]="has(name)" [class.secondary]="!has(name)"
            [disabled]="full() && !has(name)" (click)="toggle(name)">
            @if (has(name)) { <span aria-hidden="true">&#10003;</span> }
            {{ name }}
          </button>
        }
      </div>
      @if (full()) { <p role="status">Remove a selection to add another (20 maximum).</p> }
      <div>
        <input #entry maxlength="40" aria-label="Other instrument" placeholder="Other instrument"
          [disabled]="full() && !pending()" (input)="pending.set(entry.value.trim())"
          (keydown.enter)="$event.preventDefault(); add(entry)" />
        <button type="button" class="secondary" [disabled]="!pending() || full()"
          (click)="add(entry)">Add instrument</button>
      </div>
    </fieldset>
  `,
  styles: `
    fieldset { border: none; padding: 0; min-width: 0; margin: 1rem 0 }
    legend { font-weight: 600 }
    div { display: flex; flex-wrap: wrap; gap: .5rem; margin-top: .75rem }
    button { max-width: 100%; overflow-wrap: anywhere }
    input { flex: 1 1 10rem; min-width: 0 }
  `,
})
export class InstrumentPicker {
  disabled = input(false);
  label = input('Instruments');
  suggestions = input<string[]>([]);
  selected = model.required<string[]>();
  pending = signal('');
  full = computed(() => this.selected().length >= 20);
  options = computed(() => {
    const choices = [...this.suggestions(), 'Guitar', 'Bass', 'Drums', 'Piano', 'Vocals', 'Violin', ...this.selected()];
    const keys = choices.map(name => name.toLowerCase());
    return choices.filter((_, i) => keys.indexOf(keys[i]) === i);
  });

  has(name: string) {
    return this.selected().some(item => item.toLowerCase() === name.toLowerCase());
  }

  toggle(name: string) {
    this.selected.update(items => this.has(name)
      ? items.filter(item => item.toLowerCase() !== name.toLowerCase())
      : [...items, name]);
  }

  add(entry: HTMLInputElement) {
    const name = this.pending();
    if (!name || this.full()) return;
    if (!this.has(name)) this.toggle(name);
    entry.value = '';
    this.pending.set('');
    entry.focus();
  }
}
