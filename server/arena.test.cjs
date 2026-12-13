'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {webcrypto} = require('node:crypto');
const {Arena} = require('./arena.cjs');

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
