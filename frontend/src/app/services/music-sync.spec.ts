import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { of, Subject, throwError } from 'rxjs';
import { AuthService } from './auth';
import { DemoService } from './demo';
import { VersionService } from './version';
import { MusicSync } from './music-sync';

describe('Music sync', () => {
  const token = signal<string | null>('session');
  let sync: MusicSync;
  let version: number;
  let title: string;
  let stamp: number;
  const audio = new Blob(['original audio']);
  const download = vi.fn();
  const close = vi.fn();
  const abort = vi.fn();
  const write = vi.fn();
  const handle = {
    name: 'Mix.mp3',
    getFile: async () => ({ lastModified: stamp, size: 12 }),
    createWritable: async () => ({ close, write, abort }),
    isSameEntry: async () => true,
  };

  beforeEach(() => {
    version = stamp = 1;
    title = 'Echo';
    token.set('session');
    vi.stubGlobal('showSaveFilePicker', async () => handle);
    download.mockReset().mockReturnValue(of(audio));
    close.mockReset().mockImplementation(async () => { stamp++; });
    abort.mockReset().mockResolvedValue(undefined);
    write.mockReset().mockResolvedValue(undefined);
    TestBed.configureTestingModule({ providers: [
      { provide: AuthService, useValue: { token } },
      { provide: VersionService, useValue: { downloadOriginal: download } },
      { provide: DemoService, useValue: { syncStatus: vi.fn(() => of([{ _id: 'demo', title, currentVersionNumber: version }])) } },
    ] });
    sync = TestBed.inject(MusicSync);
  });

  afterEach(() => vi.unstubAllGlobals());

  async function connect() {
    await sync.start('demo', 'Echo', 'Duo');
    await vi.waitFor(() => expect(sync.status()['demo']).toContain('Mix 1 synced'));
  }

  it('updates the same MP3 once per mix and catches up after overlapping publications', async () => {
    await connect();
    await sync.refresh();
    expect(TestBed.inject(DemoService).syncStatus).toHaveBeenLastCalledWith(['demo']);
    expect(download).toHaveBeenCalledTimes(1);
    const pending = new Subject<Blob>();
    download.mockReturnValueOnce(pending);
    version = 2;
    const writing = sync.refresh();
    await vi.waitFor(() => expect(download).toHaveBeenCalledWith('demo', 2));
    version = 3;
    await sync.refresh();
    pending.next(audio);
    await writing;
    await vi.waitFor(() => expect(sync.status()['demo']).toContain('Mix 3 synced'));
    expect(close).toHaveBeenCalledTimes(3);
    expect(write.mock.calls[2][0].type).toBe('audio/mpeg');
    await sync.start('other', 'Other', '');
    expect(sync.active('other')).toBe(false);
  });

  it('updates renamed demos and detects a local edit even without a new version', async () => {
    await connect();
    title = 'Echoes';
    await sync.refresh();
    expect(close).toHaveBeenCalledTimes(2);
    stamp++;
    await sync.refresh();
    expect(sync.active('demo')).toBe(false);
    expect(download).toHaveBeenCalledTimes(2);
  });

  it('aborts failed writes, retries, and respects external changes', async () => {
    await connect();
    version++;
    write.mockRejectedValueOnce(new Error('disk full'));
    await sync.refresh();
    expect(abort).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    await sync.refresh();
    expect(close).toHaveBeenCalledTimes(2);
    stamp++;
    version++;
    await sync.refresh();
    expect(sync.active('demo')).toBe(false);
    expect(close).toHaveBeenCalledTimes(2);
  });

  it('stops after losing download access', async () => {
    await connect();
    version++;
    download.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 403 })));
    await sync.refresh();
    expect(sync.active('demo')).toBe(false);
    expect(close).toHaveBeenCalledOnce();
  });

  it('discards an in-flight write on logout', async () => {
    await connect();
    version++;
    write.mockImplementationOnce(async () => token.set(null));
    await sync.refresh();
    TestBed.tick();
    expect(sync.active('demo')).toBe(false);
    expect(abort).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  });
});
