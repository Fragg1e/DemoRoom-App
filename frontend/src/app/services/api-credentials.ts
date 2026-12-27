import { HttpErrorResponse, type HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, of, switchMap, throwError } from 'rxjs';
import { AuthService } from './auth';

export const authInterceptor: HttpInterceptorFn = (request, next) => {
  const auth = inject(AuthService);
  const token = auth.token();
  const session = auth.session();
  const apiUrl = '/api/';

  if (!token || !request.url.startsWith(apiUrl) || [apiUrl + 'users/login', apiUrl + 'users/session'].includes(request.url)) {
    return next(request);
  }

  const authenticatedRequest = request.clone({
    setHeaders: { Authorization: `Bearer ${token}` },
  });

  return next(authenticatedRequest).pipe(
    catchError((error: unknown) => {
      if (!(error instanceof HttpErrorResponse) || error.status !== 401 || auth.session() !== session) {
        return throwError(() => error);
      }
      const current = auth.token();
      const renewal = current !== token ? of(current) : auth.renew();
      return renewal.pipe(switchMap(refreshed => {
        if (!refreshed || auth.session() !== session) {
          if (auth.session() === session) auth.expire();
          return throwError(() => error);
        }
        return next(request.clone({ setHeaders: { Authorization: `Bearer ${refreshed}` } })).pipe(
          catchError((retryError: unknown) => {
            if (retryError instanceof HttpErrorResponse && retryError.status === 401 && auth.session() === session) {
              auth.expire();
            }
            return throwError(() => retryError);
          }),
        );
      }));
    }),
  );
};
