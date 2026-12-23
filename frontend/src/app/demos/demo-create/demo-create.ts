import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink, Router } from '@angular/router';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { combineLatest, forkJoin } from 'rxjs';
import { DemoService } from '../../services/demo';
import { BandService } from '../../services/band';
import { Band } from '../../models/band';

@Component({
  imports: [RouterLink, ReactiveFormsModule, MatFormFieldModule, MatInputModule],
  selector: 'app-demo-create',
  styleUrl: './demo-create.css',
  templateUrl: './demo-create.html',
})
export class DemoCreate {
  private demoService = inject(DemoService);
  private bandService = inject(BandService);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);
  private route = inject(ActivatedRoute);
  get back() {
    const params = this.route.snapshot.queryParamMap;
    if (params.has('all')) return ['/all'];
    const band = params.get('band');
    return band ? ['/bands', band] : ['/library'];
  }
  bands = signal<(Band & { label: string })[]>([]);
  creating = signal(false);
  createMessage = signal('');
  selectedFile: File | null = null;
  createForm = new FormGroup({
    title: new FormControl('', {nonNullable: true, validators: [Validators.required]}),
    description: new FormControl('', {nonNullable: true, validators: [Validators.required]}),
    bandId: new FormControl('', {nonNullable: true, validators: [Validators.required]}),
  });

  constructor() {
    const destinations = forkJoin([this.bandService.personal(), this.bandService.getBands()]);
    combineLatest([destinations, this.route.queryParamMap])
      .pipe(takeUntilDestroyed()).subscribe({
        next: ([[personal, bands], params]) => {
          const joined = bands.filter(b => !b.personal);
          const counts = new Map<string, number>();
          for (const { name } of joined) counts.set(name, (counts.get(name) ?? 0) + 1);
          this.bands.set([
            { ...personal, label: 'Personal · My demos' },
            ...joined.map(band => ({
              ...band,
              label: 'Band · ' + band.name + (counts.get(band.name) === 1 ? '' : ' (' + band._id + ')'),
            })),
          ]);
          const requested = params.get('band');
          this.createMessage.set('');
          if (requested && !joined.some(b => b._id === requested)) {
            this.createForm.controls.bandId.reset();
            this.createMessage.set('Band unavailable. Choose a destination.');
            return;
          }
          this.createForm.controls.bandId.setValue(requested || personal._id);
        },
        error: () => this.createMessage.set('Could not load upload destinations.'),
      });
  }

  onFileSelected(event: Event) {
    this.selectedFile = (event.target as HTMLInputElement).files?.[0] ?? null;
  }

  onSubmit() {
    if (this.creating()) return;
    if (this.createForm.invalid) {
      this.createForm.markAllAsTouched();
      this.createMessage.set('Enter a title, description and destination.');
      return;
    }
    if (this.selectedFile?.type !== 'audio/mpeg') {
      this.createMessage.set('Please select an MP3 file.');
      return;
    }

    const formData = new FormData();
    const values = this.createForm.getRawValue();
    for (const [field, value] of Object.entries(values)) formData.append(field, value);
    formData.append('audio', this.selectedFile);
    this.creating.set(true);
    this.createMessage.set('Uploading…');
    this.demoService.createDemo(formData).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ demo }) => {
        const personal = this.bands().find(b => b._id === values.bandId)?.personal;
        void this.router.navigate(['/demos', demo._id], {
          queryParams: personal ? { library: 1 } : { band: values.bandId },
        });
      },
      error: () => {
        this.creating.set(false);
        this.createMessage.set('Could not upload this demo. Try again.');
      },
    });
  }
}
