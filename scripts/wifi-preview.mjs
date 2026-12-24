import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:https';
import { isIPv4 } from 'node:net';

const [host, certPath, keyPath, backendPort = '4317'] = process.argv.slice(2);
const port = 4443;
if (!isIPv4(host ?? '') || !certPath || !keyPath ||
    !/^\d{1,5}$/.test(backendPort) || Number(backendPort) < 1 || Number(backendPort) > 65535) {
    throw new Error('Usage: node scripts/wifi-preview.mjs <LAN IPv4> <server certificate> <server key> [backend port]');
}

const listenerApi = /^\/api\/(?:users\/(?:login|register)|shared\/[A-Za-z0-9_-]{43}(?:\/request|\/audio\/[1-9]\d*)?|listening-sets\/shared\/[A-Za-z0-9_-]{43}(?:\/tracks\/[0-9a-f]{24}\/audio\/[1-9]\d*)?)$/;
const server = createServer({ cert: readFileSync(certPath), key: readFileSync(keyPath) }, (incoming, outgoing) => {
    if (!listenerApi.test(incoming.url ?? '') || !['GET', 'POST'].includes(incoming.method)) {
        outgoing.writeHead(404).end();
        return;
    }
    const headers = {};
    for (const name of ['authorization', 'content-type', 'content-length', 'range']) {
        if (incoming.headers[name] !== undefined) headers[name] = incoming.headers[name];
    }
    const upstream = request({
        host: '127.0.0.1', port: backendPort, path: incoming.url, method: incoming.method, headers,
        timeout: 15_000
    }, response => {
        const headers = { 'cache-control': 'private, no-store' };
        for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
            if (response.headers[name] !== undefined) headers[name] = response.headers[name];
        }
        outgoing.writeHead(response.statusCode, headers);
        response.on('error', () => outgoing.destroy());
        response.pipe(outgoing);
        outgoing.on('finish', () => {
            const route = incoming.url.includes('/audio/') ? 'audio' : 'metadata';
            console.log(incoming.socket.remoteAddress, incoming.method, route, response.statusCode);
        });
    });
    upstream.on('timeout', () => upstream.destroy());
    upstream.on('error', () => {
        if (outgoing.headersSent) outgoing.destroy();
        else outgoing.writeHead(502).end();
    });
    outgoing.on('close', () => upstream.destroy());
    incoming.pipe(upstream);
});

server.listen(port, host, () => console.log('DemoRoom Wi-Fi preview at https://' + host + ':' + port));
