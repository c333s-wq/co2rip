'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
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
