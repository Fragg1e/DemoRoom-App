// Verify the seeded accounts through the same origin a tester uses.
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const [folder, first, second] = process.argv.slice(2);
assert(folder && first && second, 'Expected a pilot folder and two sample MP3 paths');
const { origin, local, demos, accounts, set, apk } = JSON.parse(readFileSync(join(folder, 'pilot.json')));
assert(origin === local || /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(origin));
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(local));

async function check(path, status, token, method = 'GET', body, headers = {}) {
  const form = body instanceof FormData;
  const response = await fetch(origin + path, {
    redirect: 'manual', signal: AbortSignal.timeout(30_000), method,
    headers: {
      ...headers, ...(token && { Authorization: 'Bearer ' + token }),
      ...(body && !form && { 'Content-Type': 'application/json' }),
    },
    body: form ? body : JSON.stringify(body),
  });
  assert.equal(response.status, status, method + ' ' + path.split('/').slice(0, 2).join('/'));
  return response;
}

for (const path of [demos[0].path, set]) {
  const page = await check(path, 200, null, 'GET', undefined, { Accept: 'text/html' });
  assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
  const html = await page.text();
  assert.match(html, /<app-root/);
  assert(!html.includes(accounts.Creator.password));
  const main = html.match(/src="(main-[\w-]+\.js)"/)[1];
  assert.match((await check('/' + main, 200)).headers.get('content-type'), /javascript/);
}
await check('/api/users/register', 403, null, 'POST', {});
await check('/api-docs', 404);
await check('/api/not-a-route', 404);
if (existsSync(join(folder, 'DemoRoom.apk'))) {
  const response = await check(apk, 200);
  assert(Buffer.from(await response.arrayBuffer()).equals(readFileSync(join(folder, 'DemoRoom.apk'))));
  console.log('Android download matches the locally built APK.');
}
const users = {};
for (const [role, { email, password }] of Object.entries(accounts)) {
  users[role] = await (await check('/api/users/login', 200, null, 'POST', { email, password })).json();
}
const owner = users.Creator.token;
const listener = users.Listener.token;
const denied = users.Visitor.token;
const setApi = '/api/listening-sets/shared/' + set.slice(6);
await check(setApi, 404, denied);
const tracks = (await (await check(setApi, 200, listener)).json()).tracks;
assert.deepEqual(tracks.map(track => track.id), demos.map(demo => demo.id));
for (const { id, path } of demos) {
  const share = '/api/shared/' + path.slice(3);
  await check(share, 401);
  await check(share, 403, denied);
  const mix = await (await check(share, 200, listener)).json();
  await check('/api/demos/' + id + '/versions/1/download', 403, listener);
  for (const route of [share, setApi + '/tracks/' + id]) {
    const audio = await check(route + '/audio/' + mix.versionNumber, 206, listener, 'GET', undefined, { Range: 'bytes=0-127' });
    assert.match(audio.headers.get('cache-control'), /no-store/);
    assert.match(audio.headers.get('content-type'), /^audio\/(mpeg|webm)(?:;|$)/i);
    assert.equal((await audio.arrayBuffer()).byteLength, 128);
  }
}
console.log('Deep links, sign-in, permissions, set order and ranged audio passed.');

function upload(path, fields) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  form.set('audio', new Blob([readFileSync(path)], { type: 'audio/mpeg' }), 'sample.mp3');
  return form;
}
const { _id: bandId } = await (await check('/api/bands/personal', 200, owner, 'PUT', {})).json();
const initial = upload(first, { bandId, title: 'Temporary smoke check', description: 'Sample only' });
const { demo } = await (await check('/api/demos', 201, owner, 'POST', initial)).json();
const library = '/api/demos/' + demo._id;
try {
  const { path } = await (await check(library + '/share', 200, owner, 'PUT')).json();
  const link = '/api/shared/' + path.slice(3);
  const preview = (await (await check(library + '/share/listen', 200, owner, 'PUT')).json()).path;
  assert.match(preview, /^\/listen\/[A-Za-z0-9_-]{43}$/);
  const listen = '/api/shared' + preview;
  await check(link, 401);
  await check(listen, 200);
  await check(listen + '/audio/1', 206, null, 'GET', undefined, { Range: 'bytes=0-63' });
  await check(library + '/versions/1/download', 401);
  await check(listen + '/reaction', 401);
  await check(library + '/share/listen', 204, owner, 'DELETE');
  await check(listen + '/audio/1', 404);
  await check(link + '/request', 202, denied, 'POST', {});
  await check(library + '/share/listeners/' + users.Visitor.user.id, 204, owner, 'PUT');
  assert.equal((await (await check(link, 200, denied)).json()).versionNumber, 1);
  await check(library + '/versions', 201, owner, 'POST', upload(second, { changeNote: 'Test revision' }));
  assert.equal((await (await check(link, 200, denied)).json()).versionNumber, 2);
  await check(link + '/audio/1', 404, denied);
  const original = await check(library + '/versions/2/download', 200, owner);
  assert(Buffer.from(await original.arrayBuffer()).equals(readFileSync(second)));
  await check(library + '/share', 204, owner, 'DELETE');
  await check(link + '/audio/2', 404, denied);
} finally {
  await check(library, 204, owner, 'DELETE');
}
console.log('Approval, publication, original bytes and revocation passed. Temporary demo deleted.');
