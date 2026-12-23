import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { ActionMenu } from './action-menu';

@Component({
  imports: [ActionMenu],
  template: `
    <article tabindex="0" (click)="ordinary.set(ordinary() + 1)">
      <span>Band</span>
      <input aria-label="Band name">
      <audio controls></audio>
      <app-action-menu label="Band">
        <button role="menuitem" tabindex="-1" (click)="chosen.set('Open band')">Open band</button>
        <button role="menuitem" tabindex="-1" disabled>Edit band</button>
        <button role="menuitem" tabindex="-1" (click)="chosen.set('View members')">View members</button>
      </app-action-menu>
    </article>
    <button class="outside">Outside</button>
  `,
})
class Row {
  readonly chosen = signal('');
  readonly ordinary = signal(0);
}

describe('item action menu', () => {
  function setup() {
    const fixture = TestBed.createComponent(Row);
    fixture.detectChanges();
    const card = fixture.nativeElement.querySelector('article') as HTMLElement;
    return {
      card,
      fixture,
      state: fixture.componentInstance,
      menu: card.querySelector<HTMLElement>('[role=menu]')!,
      trigger: card.querySelector<HTMLButtonElement>('[aria-haspopup]')!,
    };
  }

  function pointer(target: EventTarget, name: string, x = 10) {
    target.dispatchEvent(new PointerEvent(name, {
      bubbles: true, cancelable: true, pointerType: 'touch', isPrimary: true, pointerId: 1, clientX: x, clientY: 10,
    }));
  }

  function key(key: string, shiftKey = false) {
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', {
      bubbles: true, cancelable: true, key, shiftKey,
    }));
  }

  afterEach(() => vi.useRealTimers());

  it('opens for a right-click without running an action, then restores focus with Escape', () => {
    const { card, menu, state } = setup();
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
    card.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(menu.hidden).toBe(false);
    expect(document.activeElement?.textContent?.trim()).toBe('Open band');
    expect(state.chosen()).toBe('');
    expect(state.ordinary()).toBe(0);
    key('Escape');
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).toBe(card);
  });

  it.each([['F10', true], ['ContextMenu', false]])('supports %s and arrow keys, skipping disabled actions', (shortcut, shift) => {
    const { card, menu, state } = setup();
    card.focus();
    key(shortcut, shift);
    key('ArrowDown');
    expect(document.activeElement?.textContent?.trim()).toBe('View members');
    (document.activeElement as HTMLButtonElement).click();
    expect(state.chosen()).toBe('View members');
    expect(state.ordinary()).toBe(0);
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).toBe(card);
  });

  it('opens from the visible trigger and closes on an outside pointer press', () => {
    const { fixture, menu, trigger, state } = setup();
    trigger.click();
    expect(menu.hidden).toBe(false);
    pointer(fixture.nativeElement.querySelector('.outside'), 'pointerdown');
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).toBe(trigger);
    expect(state.ordinary()).toBe(0);
  });

  it('opens on a touch hold and suppresses its follow-up click', () => {
    vi.useFakeTimers();
    const { card, menu, state } = setup();
    pointer(card, 'pointerdown');
    vi.advanceTimersByTime(510);
    pointer(card, 'pointerup');
    card.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    expect(menu.hidden).toBe(false);
    expect(state.chosen()).toBe('');
    expect(state.ordinary()).toBe(0);
    pointer(card, 'pointerdown');
    pointer(card, 'pointerup');
    card.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    expect(state.ordinary()).toBe(1);
  });

  it('does not scroll the row back into view when an external scroll dismisses the menu', () => {
    const { card, menu } = setup();
    card.focus();
    key('ContextMenu');
    const focus = vi.spyOn(card, 'focus');
    document.dispatchEvent(new Event('scroll'));
    expect(menu.hidden).toBe(true);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it('suppresses the hold click even if a second finger presses the same row', () => {
    vi.useFakeTimers();
    const { card, state } = setup();
    pointer(card, 'pointerdown');
    vi.advanceTimersByTime(510);
    card.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, pointerType: 'touch', isPrimary: false, pointerId: 2,
    }));
    pointer(card, 'pointerup');
    card.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    expect(state.ordinary()).toBe(0);
  });

  it.each(['pointerup', 'pointermove', 'pointercancel', 'scroll'])('cancels a touch hold on %s', (type) => {
    vi.useFakeTimers();
    const { card, menu } = setup();
    pointer(card, 'pointerdown');
    pointer(card, type, 25);
    vi.advanceTimersByTime(510);
    expect(menu.hidden).toBe(true);
  });

  it.each(['input', 'audio', 'span'])('allows native context menus on %s', (selector) => {
    const { card, menu } = setup();
    const target = card.querySelector(selector)!;
    if (selector === 'span') document.getSelection()?.selectAllChildren(target);
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
    target.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(menu.hidden).toBe(true);
    document.getSelection()?.removeAllRanges();
  });
});
