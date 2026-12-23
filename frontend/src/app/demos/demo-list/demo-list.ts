import { Component, computed, inject } from '@angular/core';
import { DemoService } from '../../services/demo';
import { Demo } from '../../models/demo';
import { signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';


@Component({
  imports: [RouterLink, DatePipe],
  selector: 'app-demo-list',
  styleUrl: './demo-list.css',
  templateUrl: './demo-list.html',
})
export class DemoList {

  demos$ = inject(DemoService).getDemos(); //an observable list so it updates after changes

  demos = signal<Demo[]>([]);

  protected readonly query = signal('');
  protected readonly visibleDemos = computed(() => {
    const query = this.query().trim().toLowerCase();
    return this.demos().filter(demo => demo.title.toLowerCase().includes(query))
      .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
  });

  loading = signal<boolean>(true);

  errorMessage = signal<string | null>(null);

  ngOnInit() {
    //gets all demos
    this.demos$.subscribe({
      next: (data: Demo[]) => {
        this.demos.set(data);
        this.loading.set(false);
      },
      error: (error: Error) => {
        console.error('Error fetching demos:', error);
        this.errorMessage.set('Error fetching demos.');
        this.loading.set(false);
      }
    });
    
  }

}

