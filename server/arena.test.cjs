'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {webcrypto} = require('node:crypto');
const https = require('node:https');
const {EventEmitter} = require('node:events');
const {Arena} = require('./arena.cjs');
const {createServer} = require('./index.cjs');

test('does not expose placeholder rooms before a player creates one', () => {
  const arena = new Arena();
  assert.deepEqual(arena.list(), []);
});

test('creates a room from a registered official map', () => {
  const arena = new Arena();
  const map = {
    id: '470',
    name: 'Official Test Map',
    mode: 'DEATHMATCH',
    capacity: 8,
    settings: {RoundTime: '6 MINUTES'},
    objects: [{name: 'Spawn', tags: ['Object']}]
  };
  const packets = [];
  arena.register(map);
  const peer = arena.connect(packet => packets.push(packet));

  arena.receive(peer, {t: 'hello', name: 'Builder'}, 1);
  arena.receive(peer, {t: 'create', map: '470'}, 2);

  const joined = packets.find(packet => packet.t === 'joined');
  assert.ok(joined);
  assert.equal(joined.room.name.split('|')[5], '470');
  assert.deepEqual(joined.objects, map.objects);
});

test('browser worker registers official maps without exposing placeholder rooms', () => {
  const packets = [];
  const workerSource = fs.readFileSync(path.join(__dirname, '../dist/worker.js'), 'utf8');
  const context = vm.createContext({
    crypto: webcrypto,
    console,
    setInterval: () => 0,
    postMessage: packet => packets.push(packet),
    importScripts: () => vm.runInContext(workerSource, context)
  });
  const arenaWorker = fs.readFileSync(path.join(__dirname, '../dist/arena-worker.js'), 'utf8');
  vm.runInContext(arenaWorker, context, {timeout: 5000});

  context.onmessage({data: {type: 'register-map', map: {
    id: '470',
    name: 'Official Test Map',
    mode: 'DEATHMATCH',
    capacity: 8,
    settings: {RoundTime: '6 MINUTES'},
    objects: [{name: 'Spawn', tags: ['Object']}]
  }}});
  context.onmessage({data: {id: 1, raw: 'open'}});
  context.onmessage({data: {id: 1, raw: JSON.stringify({t: 'hello', name: 'Host'})}});
  const welcome = JSON.parse(packets.at(-1).raw);
  assert.deepEqual(welcome.rooms, []);

  context.onmessage({data: {id: 1, raw: JSON.stringify({t: 'create', map: '470'})}});
  const joined = packets.map(packet => typeof packet.raw === 'string' ? JSON.parse(packet.raw) : null)
    .find(packet => packet && packet.t === 'joined');
  assert.ok(joined);
  assert.equal(joined.room.name.split('|')[5], '470');
  assert.equal(joined.objects[0].name, 'Spawn');
});

test('ranking requests use the official Nadgames endpoint', async t => {
  if (process.env.OFFICIAL_API === '0') return t.skip('Official API forwarding is disabled');
  const originalRequest = https.request;
  let upstream;
  https.request = (options, callback) => {
    upstream = {options};
    const request = new EventEmitter();
    request.end = body => {
      upstream.body = body;
      const response = new EventEmitter();
      response.statusCode = 200;
      response.setEncoding = () => {};
      callback(response);
      queueMicrotask(() => {
        response.emit('data', '100|1|avatar|Nadgames|10|2|EU/');
        response.emit('end');
      });
    };
    return request;
  };
  const app = createServer();
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    https.request = originalRequest;
    await app.close();
  });

  const response = await fetch('http://127.0.0.1:' + app.server.address().port + '/content/_PHP/Ranking.php', {
    method: 'POST',
    headers: {'Content-Type': 'application/x-www-form-urlencoded'},
    body: new URLSearchParams({mode: 'GLOBAL', value: '', offset: '7'})
  });

  assert.equal(response.status, 200);
  assert.equal(await response.text(), '100|1|avatar|Nadgames|10|2|EU/');
  assert.equal(upstream.options.path, '/content/_PHP/Ranking.php');
  assert.equal(upstream.body, 'mode=GLOBAL&value=&offset=7');
});
