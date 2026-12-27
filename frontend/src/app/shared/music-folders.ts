export type MusicDestination = 'apple' | 'spotify';
type MusicDirectory = FileSystemDirectoryHandle & {
  requestPermission(options: { mode: 'readwrite' }): Promise<PermissionState>;
};

const picker = (window as Window & {
  showDirectoryPicker?(options: { id: string; startIn: 'music'; mode: 'readwrite' }): Promise<MusicDirectory>;
}).showDirectoryPicker;

export const supportsMusicFolders = !!picker;

async function folderStore<T>(read: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('demoroom-export-folders', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('folders');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction('folders', 'readwrite');
      const request = read(transaction.objectStore('folders'));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
      transaction.onerror = () => reject(transaction.error);
    });
  } finally { database.close(); }
}

export async function savedMusicFolder(account: string, destination: MusicDestination): Promise<MusicDirectory | undefined> {
  return folderStore(store => store.get(account + ':' + destination)).catch(() => undefined);
}

export async function chooseMusicFolder(account: string, destination: MusicDestination, previous?: MusicDirectory) {
  if (previous && await previous.requestPermission({ mode: 'readwrite' }) === 'granted') return previous;
  const picked = await picker!.call(window, { id: 'demoroom-' + destination, startIn: 'music', mode: 'readwrite' });
  let directory: FileSystemDirectoryHandle | undefined = picked;
  if (destination === 'apple' && !/^Automatically Add to (Apple Music|iTunes)$/i.test(picked.name)) {
    // Stay within the folder the user granted and try only the standard import paths.
    directory = undefined;
    for (const path of [
      ['Apple Music', 'Media', 'Automatically Add to Apple Music'],
      ['Media', 'Automatically Add to Apple Music'],
      ['Automatically Add to Apple Music'],
      ['Automatically Add to iTunes'],
    ]) {
      try {
        let current: FileSystemDirectoryHandle = picked;
        for (const name of path) current = await current.getDirectoryHandle(name);
        directory = current;
        break;
      } catch (error) {
        if (!(error instanceof DOMException) || error.name !== 'NotFoundError') throw error;
      }
    }
    if (!directory) throw new DOMException('Apple Music import folder unavailable', 'NotFoundError');
  }
  const key = account + ':' + destination;
  await folderStore(store => store.put(directory, key)).catch(() => undefined);
  return directory as MusicDirectory;
}

export async function writeMusicFile(directory: FileSystemDirectoryHandle, name: string, contents: FileSystemWriteChunkType,
  check: () => void) {
  // Distinct names keep repeated exports from replacing files in a music library.
  const unique = name.replace(/\.mp3$/i, ' [' + crypto.randomUUID().slice(0, 12) + '].mp3');
  check();
  const handle = await directory.getFileHandle(unique, { create: true });
  let writer: FileSystemWritableFileStream | undefined;
  try {
    writer = await handle.createWritable();
    check();
    await writer.write(contents);
    check();
    await writer.close();
  } catch (error) {
    await writer?.abort().catch(() => {});
    await directory.removeEntry(unique).catch(() => {});
    throw error;
  }
}
