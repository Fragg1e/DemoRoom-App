import { Band } from '../models/band';
import { HttpClient } from '@angular/common/http';
import { inject } from '@angular/core';
import { Injectable } from '@angular/core';

@Injectable({
    providedIn: 'root'
})
export class BandService {

    private http = inject(HttpClient);
    private baseUrl = '/api/bands'; //address of backend

    getBands() {
        return this.http.get<Band[]>(`${this.baseUrl}`);
      }
    
     createBand(name: string) {
        return this.http.post<Band>(this.baseUrl, { name });
    }
}
