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

  const guestPeerId = '2'.repeat(64);
  context.onmessage({data: {id: guestPeerId, raw: 'open'}});
  const banIdentity = 'b'.repeat(32);
  context.onmessage({data: {id: guestPeerId, raw: JSON.stringify({t:'hello', name:'Guest', banIdentity})}});
  context.onmessage({data: {id: guestPeerId, raw: JSON.stringify({t:'join', id:joined.room.id})}});
  context.onmessage({data: {id: 1, raw: JSON.stringify({
    t:'action', cmd:'moderate', data:{command:'antiCheat', enabled:false}
  })}});
  const updated = packets.filter(packet => packet.id === guestPeerId)
    .map(packet => typeof packet.raw === 'string' ? JSON.parse(packet.raw) : null)
    .find(packet => packet && packet.t === 'room-state');
  assert.deepEqual(updated, {t:'room-state', ownerId:1, antiCheatEnabled:false});

  const send = (id, packet) => context.onmessage({data:{id,raw:JSON.stringify(packet)}});
  send(1, {t:'action', cmd:'moderate', data:{command:'antiCheat', enabled:true}});
  send(1, {t:'vars', data:{TeamName:'DM'}});
  send(guestPeerId, {t:'vars', data:{TeamName:'DM'}});
  send(1, {t:'vars', data:{Position:[0,0,0], CurrentWeapon:'Barrett M95'}});
  send(guestPeerId, {t:'vars', data:{Position:[4,0,8], CurrentWeapon:'M1911'}});
  send(1, {t:'vars', data:{CurrentWeapon:'M64'}});
  send(1, {t:'fire', data:{weapon:'M64'}});
  send(1, {t:'fire', data:{weapon:'M64'}});
  const rapidFireWarning = packets.filter(packet => packet.id === 1)
    .map(packet => typeof packet.raw === 'string' ? JSON.parse(packet.raw) : null)
    .find(packet => packet && packet.t === 'anti-cheat-warning' && packet.type === 'fire-rate');
  assert.ok(rapidFireWarning);
  send(1, {t:'vars', data:{CurrentWeapon:'Barrett M95'}});
  send(1, {t:'action', cmd:'DoDamage', data:{targetid:2, weaponname:'Barrett M95'}});
  const dropped = packets.filter(packet => packet.id === guestPeerId)
    .map(packet => typeof packet.raw === 'string' ? JSON.parse(packet.raw) : null)
    .find(packet => packet && packet.t === 'event' && packet.cmd === 'SpawnPickup');
  assert.deepEqual(dropped.data, {weaponname:'M1911', pos:[4,0,8]});

  send(1, {t:'action', cmd:'moderate', data:{command:'ban', targetId:2}});
  context.onmessage({data:{id:guestPeerId,raw:'close'}});
  const returningPeerId = '3'.repeat(64);
  context.onmessage({data:{id:returningPeerId,raw:'open'}});
  send(returningPeerId, {t:'hello', name:'Renamed', banIdentity});
  send(returningPeerId, {t:'join', id:joined.room.id});
  const denied = packets.filter(packet => packet.id === returningPeerId)
    .map(packet => typeof packet.raw === 'string' ? JSON.parse(packet.raw) : null)
    .find(packet => packet && packet.t === 'failed');
  assert.equal(denied.reason, 'Banned from this room');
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
  const storedValues = new Map();
  const window = {
    addEventListener() {},
    localStorage: {
      getItem: key => storedValues.get(key) || null,
      setItem: (key, value) => storedValues.set(key, value)
    },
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

  channel.sent = [];
  socket.send(JSON.stringify({t:'hello', name:'Guest'}));
  assert.equal(channel.sent.length, 1);
  const hello = JSON.parse(channel.sent[0]);
  assert.match(hello.banIdentity, /^[a-f0-9]{32}$/);
  assert.equal(storedValues.get('co2-room-ban-identity-0123456789abcdef0123456789abcdef'), hello.banIdentity);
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
  const banIdentity = 'a'.repeat(32);
  const target = arena.connect(packet => targetPackets.push(packet), 10002,
    {identity:'initial-signal-key', allowClientIdentity:true});
  arena.receive(owner, {t:'hello', name:'Host'}, 10000);
  arena.receive(owner, {t:'create', map:'moderation-test'}, 10001);
  const roomId = ownerPackets.find(packet => packet.t === 'joined').room.id;
  arena.receive(target, {t:'hello', name:'Player', banIdentity}, 10002);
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

  Object.assign(owner.user.vars, {TeamName:'DM', CurrentWeapon:'M64', Position:[0,0,0], Health:200});
  Object.assign(target.user.vars, {TeamName:'DM', CurrentWeapon:'M1911', Position:[2,0,0], Health:200});
  arena.receive(owner, {t:'fire', data:{weapon:'M64'}}, 20010);
  arena.receive(owner, {t:'fire', data:{weapon:'M64'}}, 20060);
  assert.equal(ownerPackets.some(packet => packet.t === 'anti-cheat-warning' && packet.type === 'fire-rate'), true);
  arena.receive(owner, {t:'action', cmd:'DoDamage', data:{targetid:target.user.id, weaponname:'M64'}}, 20100);
  arena.receive(owner, {t:'action', cmd:'DoDamage', data:{targetid:target.user.id, weaponname:'M64'}}, 20150);
  assert.equal(target.user.vars.Health, 182);
  arena.receive(target, {t:'fx', data:{cmd:'SingleShot'}}, 20200);
  arena.receive(target, {t:'fx', data:{cmd:'SingleShot'}}, 20240);
  assert.equal(ownerPackets.filter(packet => packet.t === 'fx' && packet.data.cmd === 'SingleShot').length, 1);

  arena.receive(owner, {t:'action', cmd:'moderate', data:{command:'ban', targetId:target.user.id}}, 20250);
  assert.equal(targetPackets.some(packet => packet.t === 'removed' && packet.reason === 'ban'), true);
  assert.equal(owner.room.members.has(target.user.id), false);

  arena.disconnect(target);
  const returning = arena.connect(() => {}, 20251,
    {identity:'new-signal-key', allowClientIdentity:true});
  arena.receive(returning, {t:'hello', name:'Renamed', banIdentity}, 20252);
  arena.receive(returning, {t:'join', id:roomId}, 20253);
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

test('map saves proxy the full map payload to Nadgames', async t => {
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
        response.emit('data', 'Saved|12345');
        response.emit('end');
      });
    };
    request.destroy = error => request.emit('error', error);
    return request;
  };
  const app = createServer();
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    https.request = originalRequest;
    await app.close();
  });

  const objects = Array.from({length: 400}, (_, index) => ({name: 'Object' + index, script: 'x'.repeat(30)}));
  const form = new URLSearchParams({
    user: 'map-owner',
    password: 'private-test-password',
    id: '0',
    MapName: 'Proxy test map',
    GameMode: 'ZOMBIE',
    MapSettings: JSON.stringify({MapName: 'Proxy test map', GameMode: 'ZOMBIE'}),
    MapObjects: JSON.stringify(objects),
    ObjectsCount: String(objects.length),
    hash: 'test-hash'
  });
  assert.ok(Buffer.byteLength(form.toString()) > 8192);

  const response = await fetch('http://127.0.0.1:' + app.server.address().port + '/content/_PHP/SaveMap.php', {
    method: 'POST',
    headers: {'Content-Type': 'application/x-www-form-urlencoded'},
    body: form
  });

  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'Saved|12345');
  assert.equal(upstream.options.host, 'combatonline2.com');
  assert.equal(upstream.options.path, '/content/_PHP/SaveMap.php');
  const forwarded = new URLSearchParams(upstream.body);
  assert.equal(forwarded.get('user'), 'map-owner');
  assert.equal(forwarded.get('password'), 'private-test-password');
  assert.equal(forwarded.get('GameMode'), 'ZOMBIE');
  assert.deepEqual(JSON.parse(forwarded.get('MapObjects')), objects);
});
