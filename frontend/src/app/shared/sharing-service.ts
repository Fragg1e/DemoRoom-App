import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';

export interface ListenerComment {
  id: string;
  name: string;
  text: string;
}

export const reactions = [
  { id: 'heart', label: '❤️ Like' },
  { id: 'fire', label: '🔥 Fire' },
  { id: 'applause', label: '👏 Applause' },
  { id: 'mindblown', label: '🤯 Mind blown' },
] as const;

export type Reaction = (typeof reactions)[number]['id'];
export interface ReactionSummary {
  counts: Record<Reaction, number>;
  mine: Reaction | null;
}

export interface Mix {
  id: string;
  number: number;
  date: string;
}

export type ListeningState = { state: 'request' | 'pending' } | {
  state: 'approved';
  title: string;
  version: Mix;
  comments: ListenerComment[];
  reactions: ReactionSummary;
};

export interface SharingState {
  token: string | null;
  listeners: { id: string; name: string; approved: boolean }[];
}

@Injectable({ providedIn: 'root' })
export class SharingService {
  private readonly http = inject(HttpClient);

  listen(token: string) {
    return this.http.get<ListeningState>(this.sharedPath(token));
  }

  requestAccess(token: string) {
    return this.http.post<void>(this.sharedPath(token) + '/request', {});
  }

  audio(token: string, version: string) {
    return this.http.get(this.sharedPath(token) + '/audio/' + version, { responseType: 'blob' });
  }

  postComment(token: string, versionId: string, text: string) {
    return this.http.post<ListenerComment[]>(this.sharedPath(token) + '/comments', { versionId, text });
  }

  react(token: string, reaction: Reaction | null) {
    return this.http.put<ReactionSummary>(this.sharedPath(token) + '/reaction', { reaction });
  }

  history(demoId: string, version: number) {
    return this.http.get<ListenerComment[]>(`/api/demos/${demoId}/versions/${version}/listener-comments`);
  }

  owner(demoId: string) {
    return this.http.get<SharingState>(`/api/demos/${demoId}/sharing`);
  }

  setEnabled(demoId: string, enabled: boolean) {
    return this.http.put<SharingState>(`/api/demos/${demoId}/sharing`, { enabled });
  }

  approve(demoId: string, listener: string) {
    return this.http.put<SharingState>(`/api/demos/${demoId}/sharing/${listener}`, {});
  }

  remove(demoId: string, listener: string) {
    return this.http.delete<SharingState>(`/api/demos/${demoId}/sharing/${listener}`);
  }

  private sharedPath(token: string) {
    return '/api/shared/' + encodeURIComponent(token);
  }
}
