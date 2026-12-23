import { HttpClient } from '@angular/common/http';
import { Account } from '../models/account';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { tap } from 'rxjs';
import { shareState } from '../guards/share-state';


export interface MusicianProfile {
    bio: string;
    instruments: string[];
    hasPhoto?: boolean;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
    private http = inject(HttpClient);
    private router = inject(Router, { optional: true });
    private baseUrl = '/api/users';

    private accessToken = signal<string | null>(null);
    private account = signal<Account | null>(null);
    private expiryTimer?: ReturnType<typeof setTimeout>;

    readonly currentUser = this.account.asReadonly();
    readonly token = this.accessToken.asReadonly();

    readonly isAuthenticated = computed(
        () => this.token() !== null
    );

    constructor() {
        inject(DestroyRef).onDestroy(() => clearTimeout(this.expiryTimer));
    }

    register(username: string, email: string, password: string) {
        return this.http.post<Account>(
            `${this.baseUrl}/register`,
            { username, email, password }
        );
    }

    login(email: string, password: string) {
        return this.http.post<{ token: string; user: Account }>(
            `${this.baseUrl}/login`,
            { email, password }
        ).pipe(
            tap(response => {
                this.accessToken.set(response.token);
                this.account.set(response.user);
                clearTimeout(this.expiryTimer);
                const expiresAt = this.expiryTime(response.token);
                if (expiresAt !== undefined) this.scheduleExpiry(expiresAt);
            })
        );
    }

    private expiryTime(token: string): number | undefined {
        try {
            const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
            const { exp } = JSON.parse(atob(payload));
            if (typeof exp === 'number' && Number.isFinite(exp * 1000)) return exp * 1000;
        } catch {
            // The server still enforces the session deadline on each request.
        }
        return undefined;
    }

    private scheduleExpiry(expiresAt: number) {
        const remaining = expiresAt - Date.now();
        if (remaining <= 0) {
            this.expire();
            return;
        }
        this.expiryTimer = setTimeout(() => this.scheduleExpiry(expiresAt), Math.min(remaining, 2_147_483_647));
    }

    profile() {
        return this.http.get<MusicianProfile>(this.baseUrl + '/profile');
    }

    saveProfile(profile: MusicianProfile) {
        return this.http.put<MusicianProfile>(this.baseUrl + '/profile', profile);
    }

    readonly photoUrl = this.baseUrl + '/profile/photo';

    savePhoto(file: File) {
        const form = new FormData();
        form.set('photo', file);
        return this.http.put<void>(this.photoUrl, form);
    }

    removePhoto() {
        return this.http.delete<void>(this.photoUrl);
    }

    expire() {
        this.logout();
        if (this.router && this.router.url !== '/login') {
            void this.router.navigate(['/login'], { state: shareState(this.router.url) });
        }
    }

    logout() {
        clearTimeout(this.expiryTimer);
        this.expiryTimer = undefined;
        this.accessToken.set(null);
        this.account.set(null);
    }
}
