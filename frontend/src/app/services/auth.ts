import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Account } from '../models/account';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, defer, finalize, firstValueFrom, from, map, Observable, of, shareReplay, tap, throwError, timeout } from 'rxjs';
import { shareState } from '../guards/share-state';


export interface MusicianProfile {
    bio: string;
    instruments: string[];
    hasPhoto?: boolean;
}

interface LoginResponse { token: string; user: Account; refreshable?: boolean }
const browserHeaders = { 'X-DemoRoom-Session': 'browser' };
const signedOutKey = 'demoroom-signed-out';
@Injectable({ providedIn: 'root' })
export class AuthService {
    private http = inject(HttpClient);
    private router = inject(Router, { optional: true });
    private baseUrl = '/api/users';

    private accessToken = signal<string | null>(null);
    private account = signal<Account | null>(null);
    private expiryTimer?: ReturnType<typeof setTimeout>;
    private readonly sessionId = signal<number | null>(null);
    private generation = 0;
    private refreshable = false;
    private refreshing?: Observable<string | null>;
    private readonly logoutFailure = signal(false);

    readonly currentUser = this.account.asReadonly();
    readonly logoutFailed = this.logoutFailure.asReadonly();
    readonly token = this.accessToken.asReadonly();
    readonly session = this.sessionId.asReadonly();

    readonly isAuthenticated = computed(
        () => this.token() !== null
    );

    constructor() {
        inject(DestroyRef).onDestroy(() => clearTimeout(this.expiryTimer));
    }

    register(username: string, email: string, password: string) {
        return this.http.post<Account | { verificationRequired: true }>(
            `${this.baseUrl}/register`,
            { username, email, password }
        );
    }

    resendVerification(email: string, password: string) {
        return this.http.post<void>(this.baseUrl + '/email-verification/resend', { email, password });
    }

    verifyEmail(code: string, password: string) {
        return this.http.post<void>(this.baseUrl + '/email-verification/confirm', { code, password });
    }

    declineSignup(code: string) {
        return this.http.post<void>(this.baseUrl + '/email-verification/decline', { code });
    }

    login(email: string, password: string, rememberMe = false) {
        return this.withBrowserLock(() => this.http.post<LoginResponse>(
            `${this.baseUrl}/login`,
            { email, password, ...(rememberMe && { rememberMe }) }, { headers: browserHeaders }
        )).pipe(
            tap(response => {
                this.logoutFailure.set(false);
                try { sessionStorage.removeItem(signedOutKey); } catch { /* Storage can be disabled. */ }
                this.sessionId.set(++this.generation);
                this.acceptSession(response);
            })
        );
    }

    restore() {
        try { if (sessionStorage.getItem(signedOutKey)) return of(null); } catch { /* Storage can be disabled. */ }
        return this.refresh().pipe(catchError(() => of(null)));
    }

    renew() {
        if (!this.refreshable) return of(null);
        return this.refresh();
    }

    private withBrowserLock<T>(request: () => Observable<T>): Observable<T> {
        return defer(() => navigator.locks
            ? from(navigator.locks.request('demoroom-browser-session', () => firstValueFrom(request())))
            : request());
    }

    private refresh() {
        if (this.refreshing) return this.refreshing;
        const generation = this.generation;
        const previous = this.currentUser();
        const request: Observable<string | null> = this.withBrowserLock(() => this.generation !== generation ? of(null) :
            this.http.post<LoginResponse>(this.baseUrl + '/session', {}, { headers: browserHeaders })
                .pipe(timeout(10_000)),
        ).pipe(
            map(response => {
                if (!response || this.generation !== generation || (previous && response.user.id !== previous.id)) return null;
                if (!previous) this.sessionId.set(++this.generation);
                this.acceptSession(response);
                return response.token;
            }),
            catchError(error => error instanceof HttpErrorResponse && error.status === 401
                ? of(null) : throwError(() => error)),
            finalize(() => { if (this.refreshing === request) this.refreshing = undefined; }),
            shareReplay({ bufferSize: 1, refCount: false }),
        );
        this.refreshing = request;
        return request;
    }

    private acceptSession(response: LoginResponse) {
        this.refreshable = response.refreshable === true;
        this.accessToken.set(response.token);
        const current = this.currentUser();
        if (!current || current.id !== response.user.id || current.email !== response.user.email ||
            current.username !== response.user.username) this.account.set(response.user);
        clearTimeout(this.expiryTimer);
        const expiresAt = this.expiryTime(response.token);
        if (expiresAt === undefined) return;
        const lead = this.refreshable ? Math.min(30_000, Math.max(0, (expiresAt - Date.now()) / 3)) : 0;
        this.scheduleExpiry(expiresAt - lead);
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
            if (!this.refreshable) this.expire();
            else {
                const session = this.session();
                this.renew().subscribe({
                    next: token => { if (!token && session === this.session()) this.expire(); },
                    error: () => {
                        if (session === this.session()) this.scheduleExpiry(Date.now() + 30_000);
                    },
                });
            }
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

    changePassword(currentPassword: string, password: string) {
        return this.http.post<void>(this.baseUrl + '/me/password', { currentPassword, password });
    }

    issueRecoveryCode(currentPassword: string) {
        return this.http.post<{ code: string }>(this.baseUrl + '/me/recovery-code', { currentPassword });
    }

    recover(email: string, code: string, password: string) {
        return this.http.post<void>(this.baseUrl + '/recover', { email, code, password });
    }

    endSessions() {
        return this.http.delete<void>(this.baseUrl + '/me/sessions');
    }

    exportAccount() {
        return this.http.get(this.baseUrl + '/me/export', { responseType: 'blob' });
    }

    deletionStatus() {
        return this.http.get<{ requestedAt: string | null }>(this.baseUrl + '/me/deletion-request');
    }

    requestDeletion(currentPassword: string) {
        return this.http.post<{ requestedAt: string | null }>(this.baseUrl + '/me/deletion-request', { currentPassword });
    }

    cancelDeletion() {
        return this.http.delete<void>(this.baseUrl + '/me/deletion-request');
    }

    expire() {
        this.clearSession();
        if (this.router && this.router.url !== '/login') {
            void this.router.navigate(['/login'], { state: shareState(this.router.url) });
        }
    }

    async logout() {
        const token = this.refreshable ? this.token() : null;
        this.clearSession();
        const generation = this.generation;
        if (token) {
            try { sessionStorage.setItem(signedOutKey, '1'); } catch { /* Storage can be disabled. */ }
            await firstValueFrom(this.withBrowserLock(() => this.http.delete<void>(this.baseUrl + '/session', {
                headers: { ...browserHeaders, Authorization: `Bearer ${token}` }, keepalive: true,
            }).pipe(timeout(10_000)))).catch(() => {
                if (this.generation === generation) this.logoutFailure.set(true);
            });
        }
    }

    private clearSession() {
        clearTimeout(this.expiryTimer);
        this.expiryTimer = undefined;
        this.generation++;
        this.refreshable = false;
        this.refreshing = undefined;
        this.sessionId.set(null);
        this.accessToken.set(null);
        this.account.set(null);
    }
}
