// One disposable deployment. Never expose the temporary directory as a static root.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createInterface } from 'node:readline';

const [first, second, mode] = process.argv.slice(2);
assert(first && second && (!mode || mode === '--tunnel'),
  'Usage: node scripts/phone-pilot.mjs <first.mp3> <second.mp3> [--tunnel]');
assert(existsSync(new URL('../frontend/dist/demoroom-frontend/browser/index.html', import.meta.url)), 'Build Angular first');
const recordings = [first, second].map(file => readFileSync(file));
const require = createRequire(new URL('../backend/package.json', import.meta.url));
const mongoose = require('mongoose');
const express = require('express');
const folder = mkdtempSync(join(tmpdir(), 'demoroom-phones-'));
process.chdir(folder);
mkdirSync('db');
console.log('Pilot folder:', folder);
const port = Number(process.env.DEMOROOM_PILOT_DB_PORT || 27286);
assert(Number.isInteger(port) && port > 1023 && port <= 65535, 'Invalid pilot database port');
const host = '127.0.0.1';
const address = host + ':' + port;
const replica = 'phones' + randomBytes(6).toString('hex');
const lifetime = 24 * 60 * 60 * 1000;
process.env.MONGODB_URI = 'mongodb://' + address + '/pilot?replicaSet=' + replica;
process.env.JWT_SECRET = randomBytes(48).toString('hex');
process.env.JWT_EXPIRES_IN = '1h';
process.env.NODE_ENV = 'production';
const mongo = spawn(process.env.MONGOD || 'mongod', [
  '--replSet', replica, '--dbpath', resolve('db'), '--bind_ip', host, '--port', String(port),
  '--logpath', resolve('database.log'),
], { windowsHide: true, stdio: 'ignore' });
let tunnel, server, closing = false;
async function stop(code = 0) {
  if (closing) return;
  closing = true;
  tunnel?.kill();
  if (server?.listening) await new Promise(done => server.close(done));
  if (mongoose.connection.readyState === 1) {
    await mongoose.connection.db.admin().command({ shutdown: 1, timeoutSecs: 1 }).catch(() => {});
    await mongoose.disconnect();
  }
  if (mongo.exitCode === null) {
    await Promise.race([once(mongo, 'exit'), delay(5000)]);
    if (mongo.exitCode === null) mongo.kill();
  }
  process.exit(code);
}
for (const event of ['SIGINT', 'SIGTERM']) process.on(event, () => stop());
mongo.once('exit', () => stop(1));
mongo.once('error', () => { console.error('Cannot start mongod'); stop(1); });
setInterval(() => { if (existsSync('STOP')) stop(); }, 1000);
setTimeout(stop, lifetime);

async function startDatabase() {
  const client = new mongoose.mongo.MongoClient('mongodb://' + address, {
    directConnection: true, serverSelectionTimeoutMS: 15000,
  });
  try {
    const admin = client.db('admin');
    const status = await admin.command({ serverStatus: 1 });
    assert.equal(status.pid, mongo.pid, 'Pilot database port already in use');
    await admin.command({ replSetInitiate: { _id: replica, members: [{ _id: 0, host: address }] } });
  } finally {
    await client.close();
  }
  const { connectDatabase } = await import('../backend/dist/config/database.js');
  await connectDatabase();
}

async function startTunnel(local) {
  tunnel = spawn(process.env.CLOUDFLARED || 'cloudflared', [
    'tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', local,
  ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  tunnel.once('exit', () => stop(1));
  tunnel.once('error', () => { console.error('Cannot start cloudflared'); stop(1); });
  // Extract only the assigned hostname. Raw tunnel errors can include request paths.
  return new Promise((accept, reject) => {
    const timeout = setTimeout(() => reject(new Error('Tunnel startup timed out')), 60_000);
    createInterface({ input: tunnel.stderr }).on('line', line => {
      const url = line.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/)?.[0];
      if (url) {
        clearTimeout(timeout);
        accept(url);
      }
    });
  });
}

async function start() {
  await startDatabase();
    process.env.EMAIL_VERIFICATION_REQUIRED = 'false';
  const { default: app } = await import('../backend/dist/app.js');
  const pilot = express();
  let sealed = false;
  let logins = 0;
  setInterval(() => { logins = 0; }, 60_000).unref();
  const apk = '/install/' + randomBytes(18).toString('hex') + '/DemoRoom.apk';
  pilot.use((_req, res, next) => {
    res.set({ 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'private, no-store' });
    next();
  });
  pilot.use(['/api-docs', '/openapi.json'], (_req, res) => res.sendStatus(404));
  pilot.use('/api/users', (req, res, next) => {
    if (sealed && req.method === 'POST') {
      if (req.path !== '/login') return res.sendStatus(403);
      if (++logins > 30) return res.sendStatus(429);
    }
    next();
  });
  pilot.get(apk, (_req, res) => {
    if (!existsSync('DemoRoom.apk')) return res.sendStatus(404);
    res.download(resolve('DemoRoom.apk'));
  });
  pilot.get('/register', (_req, res) => res.redirect('/login'));
  pilot.use(app);
  server = pilot.listen(0, host);
  await once(server, 'listening');
  const local = 'http://' + host + ':' + server.address().port;
  async function api(path, method, data, token, status) {
    const form = data instanceof FormData;
    const response = await fetch(local + '/api/' + path, {
      method, headers: {
        ...(!form && data && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: 'Bearer ' + token }),
      },
      body: form ? data : JSON.stringify(data),
    });
    assert.equal(response.status, status, method + ' ' + path.split('/')[0]);
    if (status !== 202 && status !== 204) return response.json();
  }
  const accounts = {};
  const sessions = {};
  for (const role of ['Creator', 'Listener', 'Guest', 'Visitor']) {
    const account = { username: role, email: role.toLowerCase() + '@example.test', password: randomBytes(10).toString('base64url') };
    await api('users/register', 'POST', account, null, 201);
    accounts[role] = account;
    sessions[role] = await api('users/login', 'POST', account, null, 200);
  }
  sealed = true;
  const { Creator, Listener } = sessions;
  const band = await api('bands/personal', 'PUT', {}, Creator.token, 200);
  const demos = [];
  for (const [index, recording] of recordings.entries()) {
    const form = new FormData();
    form.set('title', index ? 'Rain check' : 'Field notes');
    form.set('description', 'DemoRoom phone pilot · sample audio only');
    form.set('bandId', band._id);
    form.set('audio', new Blob([recording], { type: 'audio/mpeg' }), 'sample.mp3');
    const { demo } = await api('demos', 'POST', form, Creator.token, 201);
    const share = 'demos/' + demo._id + '/share';
    const { path } = await api(share, 'PUT', {}, Creator.token, 200);
    await api('shared/' + path.slice(3) + '/request', 'POST', {}, Listener.token, 202);
    await api(share + '/listeners/' + Listener.user.id, 'PUT', undefined, Creator.token, 204);
    demos.push({ id: demo._id, path });
  }
  const set = await api('listening-sets', 'POST',
    { title: 'Field recordings', demoIds: demos.map(d => d.id) }, Creator.token, 201);
  const firstShare = 'shared/' + demos[0].path.slice(3);
  await api(firstShare, 'GET', undefined, null, 401);
  await api(firstShare, 'GET', undefined, sessions.Guest.token, 403);
  await api('demos/' + demos[0].id + '/versions/1/download', 'GET', undefined, Listener.token, 403);
  const audio = await fetch(local + '/api/' + firstShare + '/audio/1', {
    headers: { Authorization: 'Bearer ' + Listener.token, Range: 'bytes=0-127' },
  });
  assert.equal(audio.status, 206);
  assert.equal((await audio.arrayBuffer()).byteLength, 128);
  const origin = mode ? await startTunnel(local) : local;
  const expires = new Date(Date.now() + lifetime - process.uptime() * 1000).toISOString();
  writeFileSync('pilot.json', JSON.stringify({ origin, local, expires, accounts, demos, set: set.path, apk }, null, 2), { mode: 0o600 });
  console.log('Pilot origin:', origin);
  console.log('Stop before', expires, 'with Ctrl+C or create an empty STOP file in the pilot folder.');
}

start().catch(error => {
  console.error('Pilot setup failed:', error.name, error.code ?? error.message.split('\n')[0]);
  stop(1);
});
