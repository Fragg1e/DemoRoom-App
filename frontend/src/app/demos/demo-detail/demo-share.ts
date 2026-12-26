import { Component, DestroyRef, inject, input, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { EMPTY, finalize, Observable, switchMap } from 'rxjs';
import { DemoService, Listener } from '../../services/demo';

@Component({
  selector: 'app-demo-share',
  templateUrl: './demo-share.html',
  styleUrl: './demo-share.css',
})
export class DemoShare {
  readonly demoId = input.required<string>();
  private readonly service = inject(DemoService);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly busy = signal(false);
  protected readonly url = signal<string | null | undefined>(undefined);
  protected readonly listenUrl = signal<string | null | undefined>(undefined);
  protected readonly listeners = signal<Listener[] | undefined>(undefined);
  protected readonly error = signal('');
  protected readonly notice = signal('');

  ngOnInit() {
    this.share('GET');
  }

  protected share(method: 'GET' | 'PUT' | 'DELETE') {
    if (this.busy()) return;
    if (method === 'DELETE' && !window.confirm(
      'Stop sharing? This link will stop working and all requests and approvals will be cleared.'
    )) return;

    const id = this.demoId();
    this.run(this.service.share(id, method).pipe(
      switchMap(result => {
        if (method === 'GET') this.listenUrl.set(result?.listenPath ? location.origin + result.listenPath : result?.listenPath);
        this.url.set(result?.path ? location.origin + result.path : null);
        this.listeners.set(undefined);
        return result?.path ? this.service.listeners(id) : EMPTY;
      }),
    ));
  }

  protected change(listener: Listener, method: 'PUT' | 'DELETE') {
    if (this.busy() || !this.listeners()?.includes(listener)) return;
    const id = this.demoId();
    this.run(this.service.changeListener(id, listener.id, method).pipe(
      switchMap(() => this.service.listeners(id)),
    ));
  }

  private run(request: Observable<Listener[]>) {
    this.busy.set(true);
    this.error.set('');
    this.notice.set('');
    request.pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.busy.set(false)),
    ).subscribe({
      next: listeners => this.listeners.set(listeners),
      error: () => {
        this.listeners.set(undefined);
        this.error.set('Could not confirm sharing settings. Refresh to check access.');
      },
    });
  }

  protected listenOnly(method: 'PUT' | 'DELETE') {
    if (this.busy()) return;
    if (method === 'PUT' && !window.confirm('Anyone with this new link can hear this demo and future mixes without signing in. Create link?')) return;
    this.run(this.service.listenOnly(this.demoId(), method).pipe(
      switchMap(result => {
        this.listenUrl.set(result?.path ? location.origin + result.path : null);
        return EMPTY;
      }),
    ));
  }

  protected async copy(field: HTMLInputElement) {
    const url = field.value;
    if (!url || this.busy()) return;
    this.notice.set('');
    try {
      await navigator.clipboard.writeText(url);
      if (field.isConnected && field.value === url) this.notice.set('Link copied.');
    } catch {
      if (!field.isConnected || field.value !== url) return;
      field.focus();
      field.select();
      this.notice.set('Copy the selected link manually.');
    }
  }
}
