import { Component, DestroyRef, ElementRef, effect, inject, input, output, signal, viewChild } from '@angular/core';

@Component({
  selector: 'app-track-visualizer',
  template: `
    <dialog #dialog aria-labelledby="visualizer-title" (close)="closed.emit()" (click)="dismissBackdrop($event, dialog)">
      <header>
        <div><h2 id="visualizer-title">Track visualizer</h2><p>{{ title() }}</p></div>
        <button type="button" class="secondary" (click)="dialog.close()">Close</button>
      </header>
      <canvas #canvas width="840" height="270" role="img" aria-label="Live frequency spectrum"></canvas>
      @if (message()) { <p role="status">{{ message() }}</p> }
    </dialog>
  `,
  styles: `
    dialog { width: min(52rem, 94vw); padding: clamp(1rem, 4vw, 2rem); border: 1px solid #62525e;
      border-radius: 1rem; background: #242128; color: #fff9f4; margin: auto }
    dialog::backdrop { background: #121016b0 }
    header { display: flex; justify-content: space-between; align-items: start; gap: .75rem; margin-bottom: 1rem }
    h2, p { margin: 0 }
    header p { color: #d3c7ce; overflow-wrap: anywhere }
    button.secondary { color: inherit; border-color: #928e8b }
    button.secondary:hover { background: #483c49 }
    canvas { display: block; width: 100%; aspect-ratio: 28 / 9; background: #18161c; border-radius: .65rem }
    canvas + p { margin-top: .75rem }
  `,
})
export class TrackVisualizer {
  readonly audio = input.required<HTMLAudioElement>();
  readonly title = input.required<string>();
  readonly open = input(false);
  readonly closed = output<void>();
  protected readonly message = signal('');
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private context?: AudioContext;
  private analyser?: AnalyserNode;

  constructor() {
    inject(DestroyRef).onDestroy(() => { void this.context?.close().catch(() => {}); });
    effect(cleanup => {
      const dialog = this.dialog().nativeElement;
      const audio = this.audio();
      if (!this.open()) {
        if (dialog.open) dialog.close();
        return;
      }
      if (!dialog.open) dialog.showModal();
      let active = true;
      let frame = 0;
      cleanup(() => { active = false; cancelAnimationFrame(frame); });
      this.message.set('');
      void this.frequencyAnalyser(audio).then(analyser => {
        if (!active) return;
        const canvas = this.canvas().nativeElement;
        const paint = canvas.getContext('2d');
        if (!analyser || !paint) {
          this.message.set('The live spectrum is unavailable in this browser.');
          return;
        }
        const bins = new Uint8Array(analyser.frequencyBinCount);
        const gradient = paint.createLinearGradient(0, canvas.height, 0, 0);
        gradient.addColorStop(0, '#9d77c5');
        gradient.addColorStop(1, '#ffc296');
        const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const draw = () => {
          analyser.getByteFrequencyData(bins);
          paint.clearRect(0, 0, canvas.width, canvas.height);
          paint.fillStyle = gradient;
          const slot = canvas.width / 48;
          for (let bar = 0; bar < 48; bar++) {
            const bin = Math.floor(Math.exp((bar / 47) * Math.log(bins.length - 1)));
            const height = 3 + bins[bin] / 255 * (canvas.height - 19);
            paint.fillRect(bar * slot + 3, canvas.height - height - 7, slot - 6, height);
          }
          if (!reduced) frame = requestAnimationFrame(draw);
        };
        draw();
        if (reduced) this.message.set('Reduced motion is enabled. Showing a still spectrum.');
      }).catch(() => { if (active) this.message.set('The live spectrum is unavailable in this browser.'); });
    });
  }

  private async frequencyAnalyser(audio: HTMLAudioElement) {
    const context = this.context ??= new AudioContext();
    await context.resume();
    if (context.state !== 'running') return;
    if (!this.analyser) {
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = .82;
      context.createMediaElementSource(audio).connect(analyser);
      analyser.connect(context.destination);
      this.analyser = analyser;
    }
    return this.analyser;
  }

  protected dismissBackdrop(event: MouseEvent, dialog: HTMLDialogElement) {
    if (event.target === dialog) dialog.close();
  }
}
