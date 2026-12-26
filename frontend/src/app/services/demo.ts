import { Demo } from '../models/demo';
import { map } from 'rxjs';
import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';

export interface Listener {
  id: string;
  username: string;
  status: 'pending' | 'approved';
}

@Injectable({
  providedIn: 'root'
})
export class DemoService { 

  private http = inject(HttpClient);
  private baseUrl = '/api/demos';

  share(id: string, method: 'GET' | 'PUT' | 'DELETE') {
    return this.http.request<{ path: string | null; listenPath?: string | null } | null>(method, `${this.baseUrl}/${id}/share`);
  }

  listenOnly(id: string, method: 'PUT' | 'DELETE') {
    return this.http.request<{ path: string } | null>(method, `${this.baseUrl}/${id}/share/listen`);
  }

  listeners(id: string) {
    return this.http.get<Listener[]>(`${this.baseUrl}/${id}/share/listeners`);
  }

  changeListener(id: string, accountId: string, method: 'PUT' | 'DELETE') {
    return this.http.request<void>(method, `${this.baseUrl}/${id}/share/listeners/${accountId}`);
  }

  getDemos(workspace?: string, before?: string) {
    return this.http.get<Demo[] | { items: Demo[]; before: string | null }>(this.baseUrl, {
      params: { pageSize: 100, ...(workspace && { workspace }), ...(before && { before }) },
    }).pipe(map(page => Array.isArray(page) ? { items: page, before: null } : page));
  }

  syncStatus(ids: string[]) {
    return this.http.post<Pick<Demo, '_id' | 'title' | 'currentVersionNumber'>[]>(
      this.baseUrl + '/sync-status', { ids });
  }

  getDemo(id: string) {
    return this.http.get<Demo>(`${this.baseUrl}/${id}`);
  }

  updateDemo(id: string, changes: Partial<Demo>) {
    return this.http.patch<Demo>(`${this.baseUrl}/${id}`, changes);
  }

  deleteDemo(id: string) {
    return this.http.delete(`${this.baseUrl}/${id}`);
  }

 createDemo(demo: FormData) {
  return this.http.post<{ demo: Demo }>(this.baseUrl, demo);
  }
}
