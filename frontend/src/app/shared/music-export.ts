import { ID3Writer } from 'browser-id3-writer';
import { downloadZip } from 'client-zip';

export interface MusicTrack {
  demoId: string;
  version: number;
  title: string;
}

export interface MusicExport {
  type: 'Demo' | 'Single' | 'EP' | 'Album';
  title: string;
  artist: string;
  year?: number;
  coverUrl?: string;
  tracks: MusicTrack[];
}

export function needsZip(item: MusicExport) {
  return item.type === 'EP' || item.type === 'Album' || item.tracks.length > 1;
}

export function filename(value: string) {
  // Leave room for a track number and extension even with four-byte characters.
  const clean = Array.from(value.replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')).slice(0, 60)
    .join('').trim().replace(/^\.+|[. ]+$/g, '') || 'Untitled';
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(clean) ? '_' + clean : clean;
}

export async function buildMusicExport(item: MusicExport, cover: ArrayBuffer | undefined,
  load: (track: MusicTrack, index: number) => Promise<ArrayBuffer>) {
  async function tagged(track: MusicTrack, index: number) {
    const source = await load(track, index);
    if (!source.byteLength) throw new Error('Empty recording');
    const writer = new ID3Writer(source);
    writer.setFrame('TIT2', track.title)
      .setFrame('TALB', item.title)
      .setFrame('TRCK', (index + 1) + '/' + item.tracks.length);
    if (item.artist) writer.setFrame('TPE1', [item.artist]).setFrame('TPE2', item.artist);
    if (item.year) writer.setFrame('TYER', item.year);
    if (cover) writer.setFrame('APIC', { type: 3, description: 'Cover', data: cover });
    return writer.addTag();
  }

  async function* entries() {
    const width = Math.max(2, String(item.tracks.length).length);
    for (const [index, track] of item.tracks.entries()) {
      const prefix = String(index + 1).padStart(width, '0');
      yield { name: prefix + ' - ' + filename(track.title) + '.mp3', input: await tagged(track, index) };
    }
  }

  if (needsZip(item)) {
    return { name: filename(item.title) + '.zip', blob: await downloadZip(entries()).blob() };
  }
  const track = item.tracks[0];
  const suffix = item.type === 'Demo' ? ' - v' + track.version : '';
  return { name: filename(track.title) + suffix + '.mp3',
    blob: new Blob([await tagged(track, 0)], { type: 'audio/mpeg' }) };
}
