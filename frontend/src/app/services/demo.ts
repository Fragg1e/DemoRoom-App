import { Demo } from '../models/demo';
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
  private baseUrl = 'http://localhost:3000/api/demos';

  share(id: string, method: 'GET' | 'PUT' | 'DELETE') {
    return this.http.request<{ path: string | null } | null>(method, `${this.baseUrl}/${id}/share`);
  }

  listeners(id: string) {
    return this.http.get<Listener[]>(`${this.baseUrl}/${id}/share/listeners`);
  }

  changeListener(id: string, accountId: string, method: 'PUT' | 'DELETE') {
    return this.http.request<void>(method, `${this.baseUrl}/${id}/share/listeners/${accountId}`);
  }

  getDemos() {
    return this.http.get<Demo[]>(`${this.baseUrl}`);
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
