import { Version } from '../models/version';
import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { Observable } from 'rxjs';


@Injectable({
  providedIn: 'root'
})
export class VersionService {

    private http = inject(HttpClient);
    private baseUrl = '/api/demos';


    getVersion(demoId: string, versionId: string) {
        return this.http.get<Version>(`${this.baseUrl}/${demoId}/versions/${versionId}`);
    }

    getVersions(demoId: string) {
        return this.http.get<Version[]>(`${this.baseUrl}/${demoId}/versions`);
    }

    getAudio(demoId: string, versionNumber: number): Observable<Blob> {
        return this.http.get(`${this.baseUrl}/${demoId}/versions/${versionNumber}/audio`, { responseType: 'blob' });
    }

    downloadOriginal(demoId: string, versionNumber: number): Observable<Blob> {
        return this.http.get(`${this.baseUrl}/${demoId}/versions/${versionNumber}/download`, { responseType: 'blob' });
    }

    restoreVersion(demoId: string, version: number, currentVersionId: string) {
        return this.http.post<Version>(`${this.baseUrl}/${demoId}/versions/${version}/restore`, { currentVersionId });
    }

    saveAudioAlternative(demoId: string, version: number, audioAlternative: string) {
        return this.http.put<{ audioAlternative: string }>(
            `${this.baseUrl}/${demoId}/versions/${version}/audio-alternative`, { audioAlternative },
        );
    }

    addVersion(demoId: string, audio: File, changeNote: string) {
        const formData = new FormData();
        formData.append('audio', audio);
        formData.append('changeNote', changeNote);

        return this.http.post<Version>(`${this.baseUrl}/${demoId}/versions`, formData);
    }

   


    



}
