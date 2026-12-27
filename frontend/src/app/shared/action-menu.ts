import { DOCUMENT } from '@angular/common';
import {
  AfterViewInit, Component, DestroyRef, ElementRef, inject, input, Renderer2, signal, viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationStart, Router } from '@angular/router';

@Component({
  selector: 'app-action-menu',
  host: { class: 'item-actions' },
  template: `
    <button #trigger type="button" class="secondary menu-trigger" aria-haspopup="menu"
      [attr.aria-label]="'Actions for ' + label()" [attr.aria-expanded]="opened()" [hidden]="contextOnly()" (click)="toggle($event)">⋯</button>
    <div #panel role="menu" [attr.aria-label]="'Actions for ' + label()" tabindex="-1"
      popover="manual" [hidden]="!opened()" (keydown)="navigate($event)" (click)="$event.stopPropagation()">
      <ng-content />
    </div>
  `,
  styles: `
    :host { display: inline-flex; align-items: center; }
    .menu-trigger { min-inline-size: 2.75rem; min-block-size: 2.75rem; padding: 0 .6rem; font-size: 1.3rem;
      color: var(--action-trigger-color, var(--text)); border-color: var(--action-trigger-border, var(--border)); }
    .menu-trigger:hover:enabled { background: var(--action-trigger-hover, var(--background)); }
    .menu-trigger[hidden] { display: none; }
    [role=menu] { position: fixed; inset: auto; margin: 0; z-index: 20; overflow: auto;
      max-inline-size: calc(100vw - 16px); max-block-size: calc(100dvh - 16px);
      border: 1px solid var(--border); border-radius: .6rem; padding: .3rem;
      background: var(--surface); color: var(--text); box-shadow: 0 .45rem 1.2rem #0005; }
    [role=menu]:not([hidden]) { display: grid; }
    [role=menu] ::ng-deep [role=menuitem] { text-align: start; white-space: normal; border: 0;
      border-radius: .35rem; padding: .55rem .75rem; color: inherit; background: transparent; }
    [role=menu] ::ng-deep [role=menuitem]:is(:focus-visible, :hover):not(:disabled) {
      outline: 1px solid var(--link); outline-offset: -1px; }
    [role=menu] ::ng-deep [role=separator] { border: 0; border-top: 1px solid currentColor; margin: .2rem .4rem; opacity: .3; }
  `,
})
export class ActionMenu implements AfterViewInit {
  readonly label = input.required<string>();
  readonly contextOnly = input(false);
  protected readonly opened = signal(false);
  private readonly trigger = viewChild.required<ElementRef<HTMLButtonElement>>('trigger');
  private readonly panel = viewChild.required<ElementRef<HTMLElement>>('panel');
  private readonly doc = inject(DOCUMENT);
  private readonly renderer = inject(Renderer2);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly destroy = inject(DestroyRef);
  private readonly router = inject(Router, { optional: true });
  private row!: HTMLElement;
  private origin?: HTMLElement;
  private press?: { pointer: number; x: number; y: number; timer: ReturnType<typeof setTimeout> };
  private suppressedPointer?: number;
  private suppressUntil = 0;
  private closeListeners: (() => void)[] = [];

  ngAfterViewInit() {
    this.row = this.host.parentElement!;
    this.renderer.setAttribute(this.row, 'data-action-item', '');
    const panel = this.panel().nativeElement;
    if (!panel.showPopover) panel.removeAttribute('popover');
    const unlisten = [
      this.renderer.listen(panel, 'click', (event: MouseEvent) => this.choose(event), { capture: true }),
      this.renderer.listen(this.row, 'contextmenu', (event: MouseEvent) => this.context(event)),
      this.renderer.listen(this.row, 'keydown', (event: KeyboardEvent) => this.shortcut(event)),
      this.renderer.listen(this.row, 'pointerdown', (event: PointerEvent) => this.startPress(event)),
      this.renderer.listen(this.row, 'click', (event: MouseEvent) => {
        if (event.detail > 0 && (this.suppressedPointer !== undefined || Date.now() < this.suppressUntil)) {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
      }, { capture: true }),
    ];
    this.destroy.onDestroy(() => {
      this.cancelPress();
      this.close(false);
      unlisten.forEach(stop => stop());
    });
    this.router?.events.pipe(takeUntilDestroyed(this.destroy)).subscribe(event => {
      if (event instanceof NavigationStart) {
        this.cancelPress();
        this.close(false);
      }
    });
  }

  private accepts(target: EventTarget | null) {
    if (!(target instanceof Element) || target.closest('[data-action-item]') !== this.row ||
      target.closest('input, textarea, select, [contenteditable]:not([contenteditable=false]), audio, video, [draggable=true]')) {
      return false;
    }
    const selection = this.doc.getSelection();
    return !selection || selection.isCollapsed || !selection.getRangeAt(0).intersectsNode(target);
  }

  private context(event: MouseEvent) {
    if (!this.accepts(event.target) || this.panel().nativeElement.contains(event.target as Node)) return;
    event.preventDefault();
    event.stopPropagation();
    if (this.suppressedPointer !== undefined || Date.now() < this.suppressUntil) return;
    if (this.press || ('pointerType' in event && event.pointerType === 'touch')) return;
    if (!event.button && !event.clientX && !event.clientY) {
      this.openFromButton(this.focusOrigin());
    } else {
      this.open(event.clientX, event.clientY, this.focusOrigin());
    }
  }

  private shortcut(event: KeyboardEvent) {
    if (event.defaultPrevented || !this.accepts(event.target) ||
      !(event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) return;
    event.preventDefault();
    event.stopPropagation();
    this.openFromButton(this.focusOrigin());
  }

  private focusOrigin() {
    const active = this.doc.activeElement;
    if (active instanceof HTMLElement && this.row.contains(active) && !this.panel().nativeElement.contains(active)) {
      return active;
    }
    return this.row;
  }

  private startPress(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0 || this.suppressedPointer !== undefined) return;
    this.cancelPress();
    this.suppressUntil = 0;
    if (event.pointerType !== 'touch' || !this.accepts(event.target) ||
      this.host.contains(event.target as Node)) return;
    const { pointerId, clientX, clientY } = event;
    this.press = { pointer: pointerId, x: clientX, y: clientY, timer: setTimeout(() => {
      this.press = undefined;
      if (!this.accepts(event.target)) return;
      this.suppressedPointer = pointerId;
      this.open(clientX, clientY, this.focusOrigin());
    }, 500) };

    const stops = [
      this.renderer.listen(this.doc, 'pointerdown', (next: PointerEvent) => {
        if (next.pointerId !== pointerId && this.press) this.cancelPress();
      }, { capture: true }),
      this.renderer.listen(this.doc, 'pointermove', (move: PointerEvent) => {
        const press = this.press;
        if (press?.pointer === move.pointerId && Math.hypot(move.clientX - press.x, move.clientY - press.y) > 10) {
          this.cancelPress();
        }
      }, { capture: true }),
      ...['pointerup', 'pointercancel'].map(type => this.renderer.listen(this.doc, type, (end: PointerEvent) => {
        if (end.pointerId !== pointerId) return;
        this.cancelPress();
        if (this.suppressedPointer === pointerId) {
          this.suppressedPointer = undefined;
          this.suppressUntil = Date.now() + 800;
        }
      }, { capture: true })),
      this.renderer.listen(this.doc, 'scroll', () => {
        if (!this.press) return;
        this.cancelPress();
      }, { capture: true }),
    ];
    this.removePressListeners = () => stops.forEach(stop => stop());
  }

  private removePressListeners?: () => void;

  private cancelPress() {
    if (this.press) clearTimeout(this.press.timer);
    this.press = undefined;
    this.removePressListeners?.();
    this.removePressListeners = undefined;
  }

  get triggerElement() { return this.trigger().nativeElement; }

  protected toggle(event: MouseEvent) {
    event.stopPropagation();
    if (this.opened()) this.close();
    else this.openFromButton(this.trigger().nativeElement);
  }

  private openFromButton(origin: HTMLElement) {
    const rect = (this.contextOnly() ? origin : this.trigger().nativeElement).getBoundingClientRect();
    this.open(rect.left, rect.bottom + 4, origin);
  }

  private open(x: number, y: number, origin: HTMLElement) {
    this.doc.dispatchEvent(new Event('item-action-menu-open'));
    this.origin = origin;
    const panel = this.panel().nativeElement;
    const viewport = this.doc.documentElement;
    this.opened.set(true);
    panel.hidden = false;
    panel.showPopover?.();
    panel.style.left = `${Math.max(8, Math.min(x, viewport.clientWidth - panel.offsetWidth - 8))}px`;
    panel.style.top = `${Math.max(8, Math.min(y, viewport.clientHeight - panel.offsetHeight - 8))}px`;
    (this.items()[0] ?? panel).focus();
    this.closeListeners = [
      this.renderer.listen(this.doc, 'item-action-menu-open', () => this.close(false)),
      this.renderer.listen(this.doc, 'pointerdown', (event: PointerEvent) => {
        if (!this.host.contains(event.target as Node)) this.close();
      }, { capture: true }),
      this.renderer.listen(this.doc, 'scroll', (event: Event) => {
        if (!panel.contains(event.target as Node)) this.close();
      }, { capture: true }),
      this.renderer.listen('window', 'resize', () => this.close()),
    ];
  }

  private items() {
    return Array.from(this.panel().nativeElement.querySelectorAll<HTMLElement>('[role=menuitem]:not(:disabled)'));
  }

  protected navigate(event: KeyboardEvent) {
    const items = this.items();
    const index = items.indexOf(this.doc.activeElement as HTMLElement);
    switch (event.key) {
      case 'Escape': this.close(); break;
      case 'Tab': this.close(); return;
      case 'ArrowDown': items[(index + 1) % items.length]?.focus(); break;
      case 'ArrowUp': items[(Math.max(index, 0) + items.length - 1) % items.length]?.focus(); break;
      case 'Home': items[0]?.focus(); break;
      case 'End': items.at(-1)?.focus(); break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  private choose(event: MouseEvent) {
    if (event.target instanceof Element && event.target.closest('[role=menuitem]:not(:disabled)')) {
      this.close(this.panel().nativeElement.contains(this.doc.activeElement));
    }
  }

  private close(restore = true) {
    if (!this.opened()) return;
    this.closeListeners.forEach(stop => stop());
    this.closeListeners = [];
    this.opened.set(false);
    const panel = this.panel().nativeElement;
    panel.hidePopover?.();
    panel.hidden = true;
    if (restore) this.origin?.focus({ preventScroll: true });
    this.origin = undefined;
  }
}
