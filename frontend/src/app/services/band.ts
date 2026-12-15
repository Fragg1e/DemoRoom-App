import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Band } from '../models/band';

interface Favourite { favouriteBandId: string | null }
interface Member { _id: string; username: string }
export interface Roster { members: Member[]; invitations: Member[] }

@Injectable({providedIn: 'root'})
export class BandService {
  private http = inject(HttpClient);
  private baseUrl = 'http://localhost:3000/api/bands';

  getBands() {
    return this.http.get<Band[]>(this.baseUrl);
  }

  personal() {
    return this.http.put<Band>(this.baseUrl + '/personal', {});
  }

  favourite() {
    return this.http.get<Favourite>(this.baseUrl + '/favourite');
  }

  setFavourite(favouriteBandId: string | null) {
    return this.http.put<Favourite>(this.baseUrl + '/favourite', { favouriteBandId });
  }

  invitations() {
    return this.http.get<Pick<Band, '_id' | 'name'>[]>(this.baseUrl + '/invitations');
  }

  members(id: string) {
    return this.http.get<Roster>(this.baseUrl + '/' + id + '/members');
  }

  invite(id: string, accountId: string) {
    return this.http.post<void>(this.baseUrl + '/' + id + '/invitations', { accountId });
  }

  respond(id: string, action: 'accept' | 'decline' | 'leave') {
    return this.http.post<void>(this.baseUrl + '/' + id + '/' + action, {});
  }

  remove(id: string, group: 'members' | 'invitations', accountId: string) {
    return this.http.delete<void>([this.baseUrl, id, group, accountId].join('/'));
  }

  updateBand(id: string, changes: Partial<Band>) {
    return this.http.patch<Band>(this.baseUrl + '/' + id, changes);
  }

  deleteBand(id: string) {
    return this.http.delete(this.baseUrl + '/' + id);
  }

  createBand(name: string) {
    return this.http.post<Band>(this.baseUrl, { name });
  }
}
