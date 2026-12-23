import { HttpClient } from '@angular/common/http';
import { Account } from '../models/account';
import { Injectable, computed, inject, signal } from '@angular/core';
import { catchError, map, of, tap } from 'rxjs';


@Injectable({ providedIn: 'root' })
export class AuthService {
    private http = inject(HttpClient);
    private baseUrl = '/api/users';

    private accessToken = signal<string | null>(null);
    private account = signal<Account | null>(null);

    readonly currentUser = this.account.asReadonly();
    readonly token = this.accessToken.asReadonly();

    readonly isAuthenticated = computed(
        () => this.token() !== null
    );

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
            })
        );
    }

    restore() {
        return this.http.get<{ token: string; user: Account }>(`${this.baseUrl}/session`).pipe(
            tap(({ token, user }) => {
                this.accessToken.set(token);
                this.account.set(user);
            }),
            map(() => true),
            catchError(() => of(false)),
        );
    }

    logout() {
        this.http.post(`${this.baseUrl}/logout`, {}).subscribe({ error: () => undefined });
        this.accessToken.set(null);
        this.account.set(null);
    }
}
