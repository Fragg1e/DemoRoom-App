import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { AuthService } from '../services/auth';
import { VersionService } from '../services/version';
import { ExportMusic } from './export-music';
import type { chooseMusicFolder } from './music-folders';

it('writes each track before downloading the next and reports a partial folder export', async () => {
  const operations: string[] = [];
  const audio = new Uint8Array([255, 251, 144, 100, 1, 2, 3, 4]);
  const downloadOriginal = vi.fn((id: string) => {
    operations.push('download ' + id);
    return id === 'first' ? of(new Blob([audio])) : throwError(() => new HttpErrorResponse({ status: 403 }));
  });
  const folder = {
    name: 'Local Files',
    requestPermission: async () => 'granted',
    getFileHandle: async (name: string) => ({
      createWritable: async () => ({
        write: async () => { operations.push('write ' + name.replace(/ \[[^\]]+\]/, '')); },
        close: async () => {},
      }),
    }),
  };
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      { provide: AuthService, useValue: { session: () => null, currentUser: () => ({ id: 'account' }) } },
      { provide: VersionService, useValue: { downloadOriginal } },
    ],
  });
  const component = TestBed.createComponent(ExportMusic).componentInstance;
  component['folders'].set('spotify', folder as unknown as Awaited<ReturnType<typeof chooseMusicFolder>>);

  await component.prepare({
    type: 'EP', title: 'Echo', artist: 'Duo', year: 2026,
    tracks: [
      { title: 'First', demoId: 'first', version: 1 },
      { title: 'Second', demoId: 'second', version: 1 },
    ],
  }, 'Duo', undefined, 'spotify');

  expect(operations).toEqual(['download first', 'write 01 - First.mp3', 'download second']);
  expect(component.error()).toBe('Saved 1 of 2 tracks before the export stopped.');
});
