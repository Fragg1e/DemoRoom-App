import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const origin = new URL(process.env.SMOKE_ORIGIN ?? 'http://127.0.0.1:3000').origin;
const container = process.env.SMOKE_CONTAINER;

function request(path, options) {
  return fetch(origin + path, { redirect: 'manual', signal: AbortSignal.timeout(30_000), ...options });
}

async function checkRoutes(path) {
  const deepLink = await request(path, { headers: { Accept: 'text/html' } });
  assert.equal(deepLink.status, 200, 'a direct shared-page navigation serves the SPA');
  assert.match(deepLink.headers.get('content-type'), /text\/html/);
  assert.match(await deepLink.text(), /<app-root[\s>]/);
  const unknownApi = await request('/api/smoke-unknown', { headers: { Accept: 'text/html' } });
  assert.equal(unknownApi.status, 404, 'unknown API routes return 404 even with a browser Accept header');
  assert.doesNotMatch(await unknownApi.text(), /<app-root[\s>]/);
}

async function api(path, { method = 'GET', body, token, status = 200, headers = {} } = {}) {
  const multipart = body instanceof FormData;
  const response = await request('/api/' + path, {
    method,
    headers: {
      ...(body && !multipart ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...headers,
    },
    body: multipart ? body : JSON.stringify(body),
  });
  assert.equal(response.status, status, method + ' ' + path.split('/')[0]);
  return response;
}

function tone(frequency) {
  // Synthetic recordings only. Include a tag so the original differs from its listening copy.
  return execFileSync('ffmpeg', [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
    '-i', 'sine=frequency=' + frequency + ':duration=1', '-metadata',
    'title=DemoRoom smoke tone', '-c:a', 'libmp3lame', '-f', 'mp3', 'pipe:1',
  ]);
}

function upload(recording, fields) {
  const form = new FormData();
  for (const [field, value] of Object.entries(fields)) form.append(field, value);
  form.append('audio', new Blob([recording], { type: 'audio/mpeg' }), 'sample.mp3');
  return form;
}

async function account(role) {
  const email = 'smoke-' + role + '-' + randomUUID() + '@example.test';
  const password = 'Smoke-' + randomUUID();
  await api('users/register', { method: 'POST', body: { username: 'Smoke ' + role, email, password }, status: 201 });
  return (await api('users/login', { method: 'POST', body: { email, password } })).json();
}

async function restart() {
  const started = execFileSync('docker', ['inspect', '--format', '{{.State.StartedAt}}', container], { encoding: 'utf8' }).trim();
  execFileSync('docker', ['restart', container], { stdio: 'ignore' });
  const logs = execFileSync('docker', ['logs', '--since', started, container], { encoding: 'utf8' });
  assert.match(logs, /DemoRoom shutdown complete/, 'the previous server drained HTTP and disconnected from MongoDB');
  for (let attempt = 0; attempt < 30; attempt++) {
    const ready = await request('/api/smoke-unknown', { signal: AbortSignal.timeout(1000) })
      .then(async response => {
        await response.body?.cancel();
        return response.status === 404;
      }).catch(() => false);
    if (ready) return;
    await delay(1000);
  }
  throw new Error('DemoRoom did not become ready after the container restart');
}

await checkRoutes('/s/' + 'a'.repeat(43));
const openApi = await request('/openapi.json');
assert.equal(openApi.status, 404, 'production does not expose the API specification');
await openApi.body?.cancel();
const privateApi = await request('/api/users/me');
assert.equal(privateApi.status, 401);
assert.match(privateApi.headers.get('cache-control'), /no-store/);
await privateApi.body?.cancel();
assert.match(container ?? '', /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/, 'set SMOKE_CONTAINER to the disposable app container');
const originalV1 = tone(440);
const originalV2 = tone(660);
const [owner, listener] = await Promise.all(['owner', 'listener'].map(account));
const { _id: bandId } = await (await api('bands', {
  method: 'POST', body: { name: 'Smoke band', instruments: ['Bass'] }, token: owner.token, status: 201,
})).json();
const band = 'bands/' + bandId;
const { demo } = await (await api('demos', {
  method: 'POST', body: upload(originalV1, { title: 'Smoke demo', description: 'Synthetic recording', bandId }),
  token: owner.token, status: 201,
})).json();
const demoPath = 'demos/' + demo._id;
const { path } = await (await api(demoPath + '/share', { method: 'PUT', token: owner.token })).json();
assert.match(path, /^\/s\/[a-zA-Z0-9_-]{43}$/);
const shared = 'shared/' + path.slice(3);
await api(shared, { status: 401 });
await api(shared, { token: listener.token, status: 403 });
await api(shared + '/request', { method: 'POST', token: listener.token, status: 202 });
await api(demoPath + '/share/listeners/' + listener.user.id, { method: 'PUT', token: owner.token, status: 204 });
assert.equal((await (await api(shared, { token: listener.token })).json()).versionNumber, 1);
await api(band + '/invitations', { method: 'POST', token: owner.token, body: { accountId: listener.user.id }, status: 204 });
await api(band + '/accept', { method: 'POST', token: listener.token, body: { instruments: ['Guitar'] }, status: 204 });
const favourite = 'bands/favourite';
await api(favourite, { method: 'PUT', token: listener.token, body: { favouriteBandId: bandId } });
assert.equal((await (await api(favourite, { token: listener.token })).json()).favouriteBandId, bandId);

await api(demoPath + '/versions', {
  method: 'POST', body: upload(originalV2, { changeNote: 'Second synthetic tone' }),
  token: owner.token, status: 201,
});

await restart();
await checkRoutes(path);
const afterRestart = await (await api(shared, { token: listener.token })).json();
assert.equal(afterRestart.versionNumber, 2);
await api(shared + '/audio/1', { token: listener.token, status: 404 });

for (const [version, original] of [[1, originalV1], [2, originalV2]]) {
  const download = await api(demoPath + '/versions/' + version + '/download', { token: listener.token });
  assert.match(download.headers.get('content-disposition'), /^attachment/);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), original);
}

await api(band + '/members/' + listener.user.id, { method: 'DELETE', token: owner.token, status: 204 });
assert.equal((await (await api(favourite, { token: listener.token })).json()).favouriteBandId, null);
for (const version of [1, 2]) {
  await api(demoPath + '/versions/' + version + '/download', { token: listener.token, status: 403 });
}
await api(shared + '/download/2', { token: listener.token, status: 404 });
const playback = await api(shared + '/audio/2', { token: listener.token, headers: { Range: 'bytes=0-127' }, status: 206 });
assert.equal(playback.headers.get('content-disposition'), null);
const listeningBytes = Buffer.from(await playback.arrayBuffer());
assert.equal(listeningBytes.byteLength, 128);
assert.notDeepEqual(listeningBytes, originalV2.subarray(0, 128));
await api(demoPath + '/share', { method: 'DELETE', token: owner.token, status: 204 });
await api(shared + '/audio/2', { token: listener.token, status: 404 });
console.log('Deployment smoke passed after restart, including original downloads, listener playback, membership removal and favourite fallback.');
