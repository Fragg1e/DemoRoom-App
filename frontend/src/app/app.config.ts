import { ApplicationConfig, inject, provideAppInitializer, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { authInterceptor } from './services/api-credentials';
import { provideRouter } from '@angular/router';
import { tap } from 'rxjs';
import { routes } from './app.routes';
import { AuthService } from './services/auth';
import { Playback } from './player';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(), provideHttpClient(withInterceptors([authInterceptor])),
    provideAppInitializer(() => {
      const playback = inject(Playback);
      return inject(AuthService).restore().pipe(tap(() => playback.restorePosition()));
    }),
    provideRouter(routes),
  ],
};
