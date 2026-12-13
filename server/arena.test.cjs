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
  assert.equal(joined.ownerId, 1);
  assert.equal(joined.antiCheatEnabled, true);
  assert.equal(joined.objects[0].name, 'Spawn');

  context.onmessage({data: {id: 2, raw: 'open'}});
  context.onmessage({data: {id: 2, raw: JSON.stringify({t:'hello', name:'Guest'})}});
  context.onmessage({data: {id: 2, raw: JSON.stringify({t:'join', id:joined.room.id})}});
  context.onmessage({data: {id: 1, raw: JSON.stringify({
    t:'action', cmd:'moderate', data:{command:'antiCheat', enabled:false}
  })}});
  const updated = packets.filter(packet => packet.id === 2)
    .map(packet => typeof packet.raw === 'string' ? JSON.parse(packet.raw) : null)
    .find(packet => packet && packet.t === 'room-state');
  assert.deepEqual(updated, {t:'room-state', ownerId:1, antiCheatEnabled:false});

  const send = (id, packet) => context.onmessage({data:{id,raw:JSON.stringify(packet)}});
  send(1, {t:'vars', data:{TeamName:'DM'}});
  send(2, {t:'vars', data:{TeamName:'DM'}});
  send(1, {t:'vars', data:{Position:[0,0,0], CurrentWeapon:'Barrett M95'}});
  send(2, {t:'vars', data:{Position:[4,0,8], CurrentWeapon:'M1911'}});
  send(1, {t:'action', cmd:'DoDamage', data:{targetid:2, weaponname:'Barrett M95'}});
  const dropped = packets.filter(packet => packet.id === 2)
    .map(packet => typeof packet.raw === 'string' ? JSON.parse(packet.raw) : null)
    .find(packet => packet && packet.t === 'event' && packet.cmd === 'SpawnPickup');
  assert.deepEqual(dropped.data, {weaponname:'M1911', pos:[4,0,8]});
});

test('invalid guest invites return to the public-room host lobby', () => {
  const redirected = [];
  const location = {
    search:'?role=guest',
    hash:'',
    origin:'https://example.test',
    pathname:'/versions/v1.985c/',
    replace:url => redirected.push(url)
  };
  const window = {};
  const source = fs.readFileSync(path.join(__dirname, '../dist/p2p.js'), 'utf8');
  vm.runInNewContext(source, {window, location, URL, URLSearchParams});
  assert.equal(typeof window.joinPublicP2PRoom, 'function');
  assert.equal(redirected.length, 1);
  assert.match(redirected[0], /role=host/);
});

test('P2P transport fragments and reassembles oversized room packets', async () => {
  const callbacks = [];
  class DataChannel {
    constructor() {
      this.readyState = 'open';
      this.bufferedAmount = 0;
      this.sent = [];
    }
    send(packet) { this.sent.push(packet); }
    close() { this.readyState = 'closed'; }
  }
  class PeerConnection {
    constructor() {
      this.channel = new DataChannel();
      this.iceGatheringState = 'complete';
      PeerConnection.instances.push(this);
    }
    async setRemoteDescription() { this.ondatachannel({channel:this.channel}); }
    async setLocalDescription(description) { this.localDescription = description; }
    async createAnswer() { return {}; }
    addEventListener(_name, callback) { callback(); }
    removeEventListener() {}
    close() {}
  }
  PeerConnection.instances = [];
  const location = {
    search:'?role=guest',
    hash:'#group=0123456789ABCDEF0123456789ABCDEF',
    origin:'https://example.test',
    pathname:'/versions/v1.985c/',
    replace() {}
  };
  const window = {
    addEventListener() {},
    nostrSignal(_topic, _host, callback) {
      callbacks.push(callback);
      return {send() {}, close() {}, pubkey:'a'.repeat(64)};
    }
  };
  const source = fs.readFileSync(path.join(__dirname, '../dist/p2p.js'), 'utf8');
  vm.runInNewContext(source, {
    window, location, URL, URLSearchParams, history:{replaceState() {}},
    crypto:webcrypto, RTCPeerConnection:PeerConnection,
    setTimeout:() => 0, clearTimeout() {}, setInterval:() => 0, clearInterval() {},
    queueMicrotask, console, btoa:value => Buffer.from(value,'binary').toString('base64'),
    atob:value => Buffer.from(value,'base64').toString('binary')
  });
  const socket = new window.PeerSocket();
  callbacks[0]({type:'offer', id:0, value:{}});
  await new Promise(resolve => setImmediate(resolve));
  const channel = PeerConnection.instances[0].channel;
  channel.onopen();
  await new Promise(resolve => setImmediate(resolve));
  const message = JSON.stringify({message:'A😀é'.repeat(12000)});
  const received = [];
  socket.onmessage = event => received.push(event.data);
  channel.sent = [];
  socket.send(message);
  assert.ok(channel.sent.length > 1);
  assert.ok(channel.sent.every(frame => Buffer.byteLength(frame, 'utf8') <= 16384));
  for (const frame of channel.sent) channel.onmessage({data:frame});
  assert.deepEqual(received, [message]);
});

test('room owner can toggle anti-cheat, receive alerts, and ban players', () => {
  const arena = new Arena();
  arena.register({
    id: 'moderation-test',
    name: 'Moderation Test',
    mode: 'DEATHMATCH',
    capacity: 8,
    settings: {RoundTime: '6 MINUTES'},
    objects: []
  });
  const ownerPackets = [], targetPackets = [];
  const owner = arena.connect(packet => ownerPackets.push(packet));
  const target = arena.connect(packet => targetPackets.push(packet));
  arena.receive(owner, {t:'hello', name:'Host'}, 10000);
  arena.receive(owner, {t:'create', map:'moderation-test'}, 10001);
  const roomId = ownerPackets.find(packet => packet.t === 'joined').room.id;
  arena.receive(target, {t:'hello', name:'Player'}, 10002);
  arena.receive(target, {t:'join', id:roomId}, 10003);

  assert.equal(ownerPackets.find(packet => packet.t === 'joined').ownerId, owner.user.id);
  arena.receive(target, {t:'action', cmd:'moderate', data:{command:'antiCheat', enabled:false}}, 10004);
  assert.equal(owner.room.antiCheatEnabled, true);

  arena.receive(owner, {t:'action', cmd:'moderate', data:{command:'antiCheat', enabled:false}}, 10005);
  assert.equal(owner.room.antiCheatEnabled, false);
  arena.receive(target, {t:'vars', data:{Health:200}}, 10006);
  assert.equal(ownerPackets.some(packet => packet.t === 'anti-cheat-warning'), false);

  arena.receive(owner, {t:'action', cmd:'moderate', data:{command:'antiCheat', enabled:true}}, 10007);
  arena.receive(target, {t:'vars', data:{Health:200}}, 20000);
  assert.equal(ownerPackets.some(packet => packet.t === 'anti-cheat-warning' && packet.type === 'godmode'), true);

  arena.receive(owner, {t:'action', cmd:'moderate', data:{command:'ban', targetId:target.user.id}}, 20001);
  assert.equal(targetPackets.some(packet => packet.t === 'removed' && packet.reason === 'ban'), true);
  assert.equal(owner.room.members.has(target.user.id), false);

  arena.disconnect(target);
  const returning = arena.connect(() => {});
  arena.receive(returning, {t:'hello', name:'Player'}, 20002);
  arena.receive(returning, {t:'join', id:roomId}, 20003);
  assert.equal(returning.room, null);
});

test('defeated players drop their current weapon into the room', () => {
  const arena = new Arena();
  arena.register({
    id: 'pickup-test',
    name: 'Pickup Test',
    mode: 'DEATHMATCH',
    capacity: 8,
    settings: {RoundTime: '6 MINUTES'},
    objects: []
  });
  const packets = [];
  const owner = arena.connect(packet => packets.push(packet));
  const target = arena.connect(() => {});
  arena.receive(owner, {t:'hello', name:'Host'}, 10000);
  arena.receive(owner, {t:'create', map:'pickup-test'}, 10001);
  const roomId = owner.room.id;
  arena.receive(target, {t:'hello', name:'Player'}, 10002);
  arena.receive(target, {t:'join', id:roomId}, 10003);

  Object.assign(owner.user.vars, {TeamName:'DM', Health:200, Kills:0, Position:[0,0,0]});
  Object.assign(target.user.vars, {TeamName:'DM', Health:200, Deaths:0, Position:[4,0,8], CurrentWeapon:'M1911'});
  owner.room.eliminate(target, owner, 'RPG', 10004);

  const drop = packets.find(packet => packet.t === 'event' && packet.cmd === 'SpawnPickup');
  assert.deepEqual(drop.data, {weaponname:'M1911', pos:[4,0,8]});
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
