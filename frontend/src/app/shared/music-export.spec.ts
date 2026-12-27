import { buildMusicExport, musicFiles, MusicExport } from './music-export';

const track = { title: 'Echo', demoId: 'original', version: 3 };
const item: MusicExport = {
  type: 'Demo', title: 'Echo', artist: 'Duo', year: 2026, tracks: [track],
};
const audio = new Uint8Array([255, 251, 144, 100, 1, 2, 3, 4]);

describe('Music files', () => {
  it('prepares separate numbered, tagged MP3s for a music folder', async () => {
    const files = [];
    for await (const file of musicFiles({ ...item, type: 'EP', tracks: [track, track] }, undefined, async () => audio.buffer)) {
      files.push(file);
    }
    expect(files.map(file => file.name)).toEqual(['01 - Echo.mp3', '02 - Echo.mp3']);
    expect(new TextDecoder().decode(files[1].input).slice(0, 3)).toBe('ID3');
  });
  it('embeds ID3v2 metadata and a front cover without modifying the audio', async () => {
    const cover = new Uint8Array([255, 216, 255, 224, 1, 2, 255, 217]);
    const file = await buildMusicExport(item, cover.buffer, async () => audio.buffer);
    expect(file.name).toBe('Echo - v3.mp3');
    const bytes = new Uint8Array(await file.blob.arrayBuffer());
    expect(bytes.slice(-audio.length)).toEqual(audio);
    const tags = new TextDecoder().decode(bytes).replaceAll('\0', '');
    for (const tag of ['ID3', 'TIT2', 'TPE1', 'TPE2', 'TALB', 'TYER', '2026', 'TRCK', 'APIC', 'image/jpeg', 'Echo', 'Duo']) {
      expect(tags).toContain(tag);
    }
  });

  it('keeps duplicate titles in order and removes path separators from ZIP entries', async () => {
    const same = { ...track, title: '../Echo' };
    const file = await buildMusicExport({ ...item, type: 'Album', tracks: [same, same] }, undefined, async () => audio.buffer);
    expect(file.name).toBe('Echo.zip');
    const zip = new TextDecoder().decode(await file.blob.arrayBuffer());
    expect(zip.startsWith('PK')).toBe(true);
    expect(zip).not.toContain('../Echo');
    expect(zip.indexOf('01 - -Echo.mp3')).toBeGreaterThan(0);
    expect(zip.indexOf('02 - -Echo.mp3')).toBeGreaterThan(zip.indexOf('01 - -Echo.mp3'));
  });

  it('rejects the whole EP when access is lost between tracks', async () => {
    const load = vi.fn().mockResolvedValueOnce(audio.buffer).mockRejectedValueOnce(new Error('Denied'));
    await expect(buildMusicExport({ ...item, type: 'EP', tracks: [track, track, track] }, undefined, load))
      .rejects.toThrow('Denied');
    expect(load).toHaveBeenCalledTimes(2);
  });
});
