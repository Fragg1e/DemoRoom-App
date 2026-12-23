import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Band } from '../models/band';

interface Favourite { favouriteBandId: string | null }
interface Member { _id: string; username: string }
export interface Membership { instruments: string[]; shareMembership: boolean; shareProfile: boolean }
export interface Roster {
  name: string;
  ownerId: string;
  mine: Membership;
  members: (Member & { instruments: string[] })[];
  invitations?: Member[];
}
export interface Musician extends Member {
  bio?: string;
  instruments?: string[];
  bands: { _id: string; name: string; instruments: string[] }[];
}

@Injectable({providedIn: 'root'})
export class BandService {
  private http = inject(HttpClient);
  private baseUrl = '/api/bands';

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

  musician(id: string, accountId: string) {
    return this.http.get<Musician>([this.baseUrl, id, 'members', accountId].join('/'));
  }

  updateMembership(id: string, membership: Membership) {
    return this.http.put<void>(this.baseUrl + '/' + id + '/membership', membership);
  }

  invite(id: string, accountId: string) {
    return this.http.post<void>(this.baseUrl + '/' + id + '/invitations', { accountId });
  }

  createInviteLink(id: string) {
    return this.http.post<{ path: string; expiresAt: string }>(this.baseUrl + '/' + id + '/invite-link', {});
  }

  revokeInviteLink(id: string) {
    return this.http.delete<void>(this.baseUrl + '/' + id + '/invite-link');
  }

  inviteLink(token: string) {
    return this.http.get<{ name: string }>(this.baseUrl + '/invite-links/' + encodeURIComponent(token));
  }

  joinByLink(token: string, instruments: string[]) {
    return this.http.post<{ bandId: string }>(this.baseUrl + '/invite-links/' + encodeURIComponent(token), { instruments });
  }

  respond(id: string, action: 'accept' | 'decline' | 'leave', instruments?: string[]) {
    return this.http.post<void>(this.baseUrl + '/' + id + '/' + action, instruments ? { instruments } : {});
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

  createBand(name: string, instruments: string[]) {
    return this.http.post<Band>(this.baseUrl, { name, instruments });
  }
}
