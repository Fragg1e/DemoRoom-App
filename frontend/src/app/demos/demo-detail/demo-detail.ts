import { Playback } from '../../player';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { distinctUntilChanged, map, Subscription } from 'rxjs';
import { DemoService } from '../../services/demo';
import { Demo } from '../../models/demo';
import { AuthService } from '../../services/auth';
import { DemoShare } from './demo-share';
import { DemoVersions } from '../demo-versions/demo-versions';

import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';

@Component({
  imports: [RouterLink, ReactiveFormsModule, DemoVersions, DemoShare],
  selector: 'app-demo-detail',
  styleUrl: './demo-detail.css',
  templateUrl: './demo-detail.html',
})
export class DemoDetail {

  private readonly playback = inject(Playback);
  demoService = inject(DemoService);
  route = inject(ActivatedRoute);
  router = inject(Router);

  get back() {
    const params = this.route.snapshot.queryParamMap;
    if (params.has('all')) return ['/all'];
    if (params.has('library')) return ['/library'];
    if (params.get('band')) return ['/bands', params.get('band')];
    return ['/'];
  }

  protected get action() { return this.route.snapshot.queryParamMap?.get('action'); }

  demo = signal<Demo | null>(null);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  private requests = new Subscription();

  protected readonly canEditDemo = computed(() => {
    const account = this.auth.currentUser();
    return account !== null && account.id === this.demo()?.userId;
  });

  loading = signal<boolean>(true);
  errorMessage = signal<string | null>(null);

  protected readonly sharing = signal(false);
  saving = signal<boolean>(false);

  saveMessage = signal<string | null>(null);

  saveDemo() {
    const demo = this.demo();
    if (!demo || this.saving()) return;

    if (this.editForm.invalid) {
      this.editForm.markAllAsTouched();
      return;
    }

    this.saving.set(true);
    this.saveMessage.set('Saving...');
    const changes = this.editForm.getRawValue();

    this.requests.add(this.demoService.updateDemo(demo._id, changes).subscribe({
      next: (updatedDemo) => {
        this.saving.set(false);
        this.saveMessage.set('Demo updated successfully.');
        this.demo.set(updatedDemo);
      },
      error: (error: Error) => {
        this.saving.set(false);
        this.saveMessage.set('Error updating demo.');
        console.error('Error updating demo:', error);
      },
    }));
  }

  deleteDemo() {
    if (this.saving()) return;

    const demo = this.demo();
    if (!demo?._id) {
      console.error('No demo ID available for deletion.');
      this.saveMessage.set('No demo ID available for deletion.');
      return;
    }

    if (!window.confirm(`Are you sure you want to delete "${demo.title}" and all its versions and comments? This cannot be undone.`)) {
      return;
    }

    this.saving.set(true);
    this.saveMessage.set('Deleting...');
    this.requests.add(this.demoService.deleteDemo(demo._id).subscribe({
      next: () => {
        this.saving.set(false);
        this.playback.stop('http://localhost:3000/api/demos/' + demo._id);
        this.saveMessage.set('Demo deleted successfully.');
        this.demo.set(null);
        this.editForm.reset();
        this.router.navigate(this.back);
      },
      error: (error: Error) => {
        this.saving.set(false);
        this.saveMessage.set('Error deleting demo.');
        console.error('Error deleting demo:', error);
      },
    }));
  }

  editForm = new FormGroup({
    title: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required],
    }),
    description: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required],
    }),

  });

  ngOnInit() {
    this.destroyRef.onDestroy(() => this.requests.unsubscribe());
    this.route.paramMap.pipe(
      map((params) => params.get('id')),
      distinctUntilChanged(),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe((demoId) => {
      this.sharing.set(false);
      this.requests.unsubscribe();
      this.requests = new Subscription();
      this.demo.set(null);
      this.editForm.reset();
      this.saving.set(false);
      this.saveMessage.set(null);
      this.errorMessage.set(null);
      this.loading.set(true);

      if (!demoId) {
        this.errorMessage.set('No demo ID provided in route.');
        this.loading.set(false);
        return;
      }

      this.requests.add(this.demoService.getDemo(demoId).subscribe({
        next: (data) => {
          this.demo.set(data);
          this.sharing.set(this.canEditDemo() && this.action === 'share');
          this.loading.set(false);
          this.editForm.patchValue({ title: data.title, description: data.description });
        },
        error: (error: HttpErrorResponse) => {
          if ([401, 403, 404].includes(error.status)) {
            this.playback.stop('http://localhost:3000/api/demos/' + demoId);
          }
          console.error('Error fetching demo:', error);
          this.errorMessage.set('Error fetching demo.');
          this.loading.set(false);
        },
      }));
    });
  }
}

