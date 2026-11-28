'use strict';

// Keep this harness parseable in Node 8. Production modules are loaded unchanged.
const assert = require('assert');
const child = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');
const Module = require('module');
const path = require('path');
const tls = require('tls');
const EventEmitter = require('events');
const [source, pki] = process.argv.slice(2);
const service = path.join(source, 'service');
const ca = fs.readFileSync(path.join(pki, 'ca.pem'));
const key = fs.readFileSync(path.join(pki, 'server.key'));
const cert = fs.readFileSync(path.join(pki, 'server.pem'));
const secure12 = { secureProtocol: 'TLSv1_2_method' };
const result = {
  evidence: 2,
  versions: process.versions,
  sharedOpenSSL: process.config.variables.node_shared_openssl,
  syntax: {}, loads: {}, checks: {}, tls: {}
};

function failure(error) {
  return { name: error.name, code: error.code || null, message: error.message };
}

function capture(fn) {
  try { return { ok: true, value: fn() }; }
  catch (error) { return { ok: false, error: failure(error) }; }
}

async function observe(fn) {
  try { return { ok: true, value: await fn() }; }
  catch (error) { return { ok: false, error: failure(error) }; }
}

function verifySyntax(file) {
  const run = child.spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (run.error) throw run.error;
  return { ok: run.status === 0, error: (run.stderr || '').replace(file, path.relative(source, file)).trim() || null };
}

function load(file) {
  return require(path.join(service, file));
}

function probeModules() {
  process.env.WS_NO_BUFFER_UTIL = '1';
  process.env.WS_NO_UTF_8_VALIDATE = '1';
  const manifest = require(path.join(source, 'packaging.json'));
  const files = manifest.serviceFiles.filter(file => file.endsWith('.js'));
  for (const file of files) {
    result.syntax[file] = verifySyntax(path.join(service, file));
    if (file !== 'service.js') result.loads[file] = capture(() => Object.keys(load(file)));
  }
  const wsFiles = ['index.js'].concat(fs.readdirSync(path.join(service, 'node_modules/ws/lib'))
    .filter(file => file.endsWith('.js')).map(file => 'lib/' + file));
  for (const file of wsFiles) {
    const rel = 'node_modules/ws/' + file;
    result.syntax[rel] = verifySyntax(path.join(service, rel));
  }
  result.loads.ws = capture(() => typeof load('node_modules/ws'));
  result.checks.destination = capture(() => ({
    accepted: load('config.js').destination('https://web.kick.com/api/v1/realtime/connection', 'https').origin,
    rejected: capture(() => load('config.js').destination('https://example.invalid/', 'https'))
  }));
  result.checks.sessionConstructor = capture(() => {
    const Session = load('session.js').Session;
    const session = new Session({ Socket: load('node_modules/ws'), emit() {}, consumers: () => 0 });
    return { status: session.snapshot().status };
  });

  const handlers = new Map();
  class MockService {
    constructor(id) { this.id = id; }
    register(method, callback) {
      if (callback) handlers.set(method, callback);
      return new EventEmitter();
    }
  }

  const original = Module._load;
  try {
    Module._load = function (name, parent, isMain) {
      if (name === 'webos-service') return MockService;
      return original.call(this, name, parent, isMain);
    };
    result.loads['service.js (mock Luna)'] = capture(() => {
      load('service.js');
      return Array.from(handlers.keys());
    });
    if (result.loads['service.js (mock Luna)'].ok) {
      const call = (method, sender, payload) => new Promise(resolve => {
        handlers.get(method)({ sender, payload, respond: resolve });
      });
      return Promise.all([
        call('capabilities', 'com.kickleaf.client').then(reply => {
          assert.strictEqual(reply.returnValue, true);
          result.checks.lunaCapabilities = { supported: reply.capabilities.supported_runtime };
        }),
        call('start', 'fixture.invalid', {}).then(reply => {
          assert.strictEqual(reply.errorText, 'caller_not_allowed');
          result.checks.lunaSenderRejected = reply.errorText;
        }),
        // An extra parameter guarantees that the accepted runtime never starts public networking.
        call('start', 'com.kickleaf.client', { fixture: true }).then(reply => {
          assert.strictEqual(reply.returnValue, false);
          result.checks.lunaStartGuard = reply.errorText;
        })
      ]);
    }
  } finally {
    Module._load = original;
  }
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

function get(port, options, protocol) {
  return new Promise((resolve, reject) => {
    const req = protocol.get(Object.assign({ hostname: '127.0.0.1', port, agent: false }, options), res => {
      const socket = res.socket;
      res.resume();
      res.on('error', reject);
      res.on('end', () => resolve({
        status: res.statusCode, httpVersion: res.httpVersion,
        authorized: socket.authorized, protocol: socket.getProtocol && socket.getProtocol(),
        cipher: socket.getCipher && socket.getCipher().name
      }));
    });
    req.on('error', reject);
    req.setTimeout(3000, () => req.destroy(new Error('fixture_timeout')));
  });
}

async function probeUpgrade(port, options) {
  return new Promise((resolve, reject) => {
    const challenge = crypto.randomBytes(16).toString('base64');
    const expected = crypto.createHash('sha1')
      .update(challenge + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    const req = https.get(Object.assign({}, options, {
      hostname: '127.0.0.1', port, agent: false,
      headers: { Connection: 'Upgrade', Upgrade: 'websocket',
        'Sec-WebSocket-Key': challenge, 'Sec-WebSocket-Version': '13' }
    }));
    req.once('upgrade', (res, socket) => {
      const info = { status: res.statusCode, authorized: socket.authorized, protocol: socket.getProtocol() };
      socket.destroy();
      if (res.headers['sec-websocket-accept'] !== expected || !info.authorized) {
        reject(new Error('invalid_fixture_upgrade'));
      } else resolve(info);
    });
    req.once('response', res => { res.resume(); reject(new Error('expected_fixture_upgrade')); });
    req.once('error', reject);
    req.setTimeout(3000, () => req.destroy(new Error('fixture_timeout')));
  });
}

async function network() {
  const fixtures = (req, res) => res.end('{"fixture":true}');
  const plain = http.createServer(fixtures);
  const server = https.createServer(Object.assign({ key, cert }, secure12), fixtures);
  const defaultServer = https.createServer(Object.assign({ key, cert }, typeof tls.DEFAULT_MIN_VERSION === 'undefined' ? secure12 : { minVersion: 'TLSv1.2' }), fixtures);
  const connections = new Set();
  for (const peer of [plain, server, defaultServer]) peer.on('connection', socket => {
    connections.add(socket);
    socket.on('close', () => connections.delete(socket));
  });
  try {
    const plainPort = await listen(plain);
    const port = await listen(server);
    const defaultPort = await listen(defaultServer);
    result.checks.http = await observe(() => get(plainPort, {}, http));
    const trusted = Object.assign({ ca, rejectUnauthorized: true }, secure12);
    for (const [name, curve] of Object.entries({
      reported: 'X25519:prime256v1:secp384r1',
      nist: 'prime256v1:secp384r1',
      p256: 'prime256v1',
      auto: 'auto',
      default: undefined
    })) {
      const options = curve === undefined ? {} : { ecdhCurve: curve };
      result.tls[name] = {
        curve: curve || null,
        context: capture(() => {
          tls.createSecureContext(Object.assign({}, secure12, options));
          return 'created';
        }),
        https: await observe(() => get(port, Object.assign({}, trusted, options), https))
      };
    }
    result.checks.untrustedCA = await observe(() => get(port, secure12, https));
    result.checks.wrongHostname = await observe(() => get(port,
      Object.assign({}, trusted, { checkServerIdentity: (_, peer) => tls.checkServerIdentity('wrong.invalid', peer) }), https));
    result.checks.tls13 = typeof tls.DEFAULT_MIN_VERSION === 'undefined'
      ? { skipped: 'runtime lacks minVersion/maxVersion TLS API' }
      : await observe(() => get(defaultPort, { ca, minVersion: 'TLSv1.3', maxVersion: 'TLSv1.3' }, https));
    result.checks.httpsURLWithOptions = await observe(() => new Promise((resolve, reject) => {
      const url = new (require('url').URL)('https://127.0.0.1:' + port);
      const req = https.request(url, Object.assign({ agent: false }, trusted), res => {
        const info = { status: res.statusCode, authorized: res.socket.authorized, reusedSocket: typeof req.reusedSocket };
        res.resume();
        res.on('end', () => resolve(info));
      });
      req.on('error', reject);
      req.setTimeout(3000, () => req.destroy(new Error('fixture_timeout')));
      req.end();
    }));
    result.checks.httpClientLoopback = await observe(async () => {
      const HttpClient = load('http-client.js').HttpClient;
      const metrics = { http: [], add() {} };
      const injected = { request: (_, options, callback) =>
        https.request(Object.assign({}, trusted, options, { hostname: '127.0.0.1', port, path: '/' }), callback) };
      const client = new HttpClient(metrics, injected);
      try {
        const body = await client.request('https://web.kick.com/api/v1/realtime/connection', undefined, 'fixture');
        assert.deepStrictEqual(body, { fixture: true });
        return { body, authorized: metrics.http[0].tls_authorized, protocol: metrics.http[0].tls_protocol };
      } finally { client.cancel(); }
    });
    result.checks.wss = await observe(async () => {
      const Socket = load('node_modules/ws');
      const wss = new Socket.Server({ server, perMessageDeflate: false });
      wss.on('connection', ws => ws.on('message', (data, binary) => ws.send(data, { binary })));
      const url = 'wss://127.0.0.1:' + port + '/';
      try {
        const untrusted = await observe(() => new Promise((resolve, reject) => {
          const ws = new Socket(url, Object.assign({ handshakeTimeout: 3000 }, secure12));
          ws.once('error', reject);
          ws.on('open', () => { ws.terminate(); resolve('unexpected acceptance'); });
        }));
        const { Transport } = load('transport.js');
        const metrics = { network: {}, add() {} };
        let received;
        const echo = new Promise(resolve => { received = resolve; });
        const transport = new Transport({
          Socket: function (_, options) { return new Socket(url, Object.assign({}, options, trusted)); },
          metrics, receive: data => received(String(data)), fail: () => {}
        });
        let timer;
        try {
          await transport.open('wss://realtime.fixture.platform.kick.com/connection/websocket');
          transport.send('fixture', 'fixture');
          const deadline = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('echo_timeout')), 3000); });
          assert.strictEqual(await Promise.race([echo, deadline]), 'fixture');
          await transport.close();
          return { echo: 'fixture', network: metrics.network, untrusted };
        } finally {
          clearTimeout(timer);
          await transport.close();
        }
      } finally { wss.close(); }
    });
    // Independent of ws. Verify the HTTP/1.1 upgrade over authenticated TLS.
    const upgrade = https.createServer(Object.assign({ key, cert }, secure12), fixtures);
    upgrade.on('upgrade', (req, socket) => {
      const accept = crypto.createHash('sha1')
        .update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
      socket.end('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
        'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    });
    try {
      const upgradePort = await listen(upgrade);
      result.checks.wssUpgradeOnly = await observe(() => probeUpgrade(upgradePort, trusted));
    } finally { upgrade.close(); }
  } finally {
    for (const socket of connections) socket.destroy();
    for (const peer of [plain, server, defaultServer]) peer.close();
  }
}

async function main() {
  assert.strictEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED, undefined);
  result.capabilities = {
    globalURL: typeof URL, moduleURL: typeof require('url').URL, globalThis: typeof globalThis,
    globalPerformance: typeof performance, globalTextEncoder: typeof TextEncoder,
    utilTextEncoder: typeof require('util').TextEncoder,
    randomUUID: typeof crypto.randomUUID, bufferIsUtf8: typeof require('buffer').isUtf8,
    zlibCreateBrotliDecompress: typeof require('zlib').createBrotliDecompress,
    perfHooks: typeof require('perf_hooks').performance.now, defaultECDHCurve: tls.DEFAULT_ECDH_CURVE,
    rootCertificates: tls.rootCertificates ? tls.rootCertificates.length : null,
    curves: crypto.getCurves(), ciphers: tls.getCiphers(),
    x25519KeyGeneration: capture(() => crypto.generateKeyPairSync('x25519').publicKey.asymmetricKeyType)
  };
  await probeModules();
  await network();
  console.log(JSON.stringify(result, null, 2));
  if (!result.checks.http.ok || !result.tls.default.https.ok ||
      result.checks.untrustedCA.ok || result.checks.wrongHostname.ok ||
      !result.checks.wssUpgradeOnly.ok ||
      (result.checks.wss.ok && result.checks.wss.value.untrusted.ok)) process.exitCode = 1;
}

main().catch(error => { console.error(error); process.exitCode = 1; });
