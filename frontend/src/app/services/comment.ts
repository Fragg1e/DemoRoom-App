import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { DemoComment } from '../models/comment';

@Injectable({ providedIn: 'root' })
export class CommentService {
  private http = inject(HttpClient);
  private baseUrl = 'http://localhost:3000/api/demos';

  threadUrl(demoId: string, versionNumber: number) {
    return `${this.baseUrl}/${demoId}/versions/${versionNumber}/comments`;
  }

  getComments(demoId: string, versionNumber: number) {
    return this.http.get<DemoComment[]>(
      this.threadUrl(demoId, versionNumber),
    );
  }

  addComment(demoId: string, versionNumber: number, text: string, parentId?: string) {
    return this.http.post<DemoComment>(
      this.threadUrl(demoId, versionNumber),
      parentId ? { text, parentId } : { text },
    );
  }
}
