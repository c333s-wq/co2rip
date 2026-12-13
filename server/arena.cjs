'use strict';

const {randomInt} = require('node:crypto');
const {maps, TEAM} = require('./maps.cjs');
const rules = require('../dist/arena-rules.json');

const isObject = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const bounded = (x, max) => Number.isFinite(x) && Math.abs(x) <= max;
const vector = (v, n, max) => Array.isArray(v) && v.length === n && v.every(x => bounded(x, max));
const label = x => typeof x === 'string' && /^[a-z0-9 _.-]{1,40}$/i.test(x);
const event = (cmd, data) => ({t: 'event', cmd, data});
// GetWinningTeam del cliente espera las cinco puntuaciones incluso con dos equipos.
const score = () => ({Team1Score: 0, Team2Score: 0, Team3Score: 0, Team4Score: 0, Team5Score: 0});
const distance = (a,b) => Math.hypot(...a.Position.map((v,i) => v - b.Position[i]));
const stats = () => ({Kills: 0, Deaths: 0, Health: 200, Shooting: false});
const sounds = new Set(['SingleShot', 'Reload', 'LocalBloodImpact', 'LocalStabBloodImpact',
  'LocalBatBloodImpact', 'WaterSplashLow', 'WaterSplashMedium', 'TeleportSound', 'BouncePlayerSound', 'Lava']);
const respawnMs = 5000;

function visualEffect(data) {
  const {cmd} = data;
  if (sounds.has(cmd)) return {cmd};
  switch (cmd) {
    case 'Respawn':
      if (['pos_x', 'pos_y', 'pos_z'].every(k => bounded(data[k], 500)) &&
          ['rot_y', 'rot_w'].every(k => bounded(data[k], 1.01))) {
        const {pos_x, pos_y, pos_z, rot_y, rot_w} = data;
        return {cmd, pos_x, pos_y, pos_z, rot_y, rot_w};
      }
      break;
    case 'BulletTrail':
    case 'ImpactParticle': {
      const fields = ['posx', 'posy', 'posz'];
      if (cmd === 'ImpactParticle') {
        if (!label(data.name)) return;
        fields.push('anglex', 'angley', 'anglez');
      }
      if (!fields.every(k => bounded(data[k], 3000))) return;
      const out = {cmd};
      if (cmd === 'ImpactParticle') out.name = data.name;
      for (const k of fields) out[k] = data[k];
      return out;
    }
    case 'Explosion':
      if (vector(data.pos, 3, 500) && label(data.type)) return {cmd, pos: data.pos, type: data.type};
      break;
    case 'Grenade':
    case 'Missile': {
      const {barrelpos, camforcepos, rotationpos, linear} = data;
      if (vector(barrelpos, 3, 500) && vector(camforcepos, 3, 500) &&
          vector(rotationpos, 4, 1.01) && bounded(linear, 500)) return {cmd, barrelpos, camforcepos, rotationpos, linear};
      break;
    }
  }
}

class Room {
  constructor(id, map, password, permanent, code, roundSeconds) {
    this.id = id;
    this.map = map;
    this.password = password;
    this.permanent = permanent;
    this.code = code;
    this.infinite = !roundSeconds && map.settings.RoundTime === 'INFINITE';
    this.vehicles = new Map();
    for (const obj of map.objects) {
      if (!Array.isArray(obj?.tags) || !obj.tags.includes('Vehicle') || typeof obj.name !== 'string') continue;
      const {x,y,z} = obj.pos || {};
      const {x:rx,y:ry,z:rz} = obj.rot || {};
      if (!vector([x,y,z,rx,ry,rz],6,10000)) continue;
      const id = this.vehicles.size + '_' + obj.name;
      this.vehicles.set(id, {id, owner:-999, pose:{position:{x,y,z}, rotation:{x:rx,y:ry,z:rz}}});
    }
    const seconds = parseInt(map.settings.RoundTime, 10) * 60;
    this.roundSeconds = roundSeconds || (Number.isSafeInteger(seconds) && seconds > 0 ? seconds : 600);
    this.members = new Map();
    this.bans = new Set();
    this.ownerId = null;
    this.antiCheatEnabled = true;
    this.reset(0);
  }

  reset(now) {
    this.lastSync = -1;
    this.started = now;
    this.time = this.roundSeconds;
    this.scores = score();
  }

  listing() {
    const {name, mode, preview, id, author, capacity} = this.map;
    return {
      id: this.id, count: this.members.size, capacity,
      // El campo 1 solo indica si la sala está protegida. Nunca contiene la clave.
      name: [name, this.password ? '1' : '', mode, preview, this.code, id, author, false, true, false, false].join('|')
    };
  }

  broadcast(packet, except) {
    for (const peer of this.members.values()) if (peer !== except) peer.send(packet);
  }

  change(peer, data, impact) {
    Object.assign(peer.user.vars, data);
    this.broadcast({t: 'vars', id: peer.user.id, data, impact});
  }

  join(peer, now) {
    if (!this.members.size) {
      this.reset(now);
      this.ownerId = peer.user.id;
    }
    peer.room = this;
    peer.violationCounts = new Map();
    peer.violationTimes = new Map();
    peer.fireTimes = new Map();
    peer.flight = null;
    peer.user.vars = {...stats(), TeamName: 'Spectator', Ping: 0, XP: 0, SkinID: 1, Country: '', Avatar: '', PlayerColor: 'White'};
    this.broadcast({t: 'enter', user: peer.user});
    this.members.set(peer.user.id, peer);
    peer.send({
      t: 'joined', room: this.listing(), users: [...this.members.values()].map(p => p.user),
      vehicles: Object.assign({}, ...Array.from(this.vehicles.values(), v => this.vehicleVars(v))),
      scores: this.scores, settings: this.map.settings, objects: this.map.objects,
      ownerId: this.ownerId, antiCheatEnabled: this.antiCheatEnabled
    });
    this.syncTime(peer, now);
  }

  vehicleVars(v) {
    return {['vehicle_o' + v.id]:v.owner, ['vehicle_pr' + v.id]:v.pose};
  }

  releaseVehicle(peer) {
    if (!peer.vehicle) return;
    const v = peer.vehicle;
    peer.vehicle = null;
    peer.lastPositionAt = 0;
    v.owner = -999;
    if (peer.room === this && this.members.has(peer.user.id) && peer.user.vars.Position?.[1] === -9999) {
      const {x,y,z} = v.pose.position;
      this.change(peer, {Position:[x,y+1,z]});
    }
    this.broadcast({t:'vehicles', data:this.vehicleVars(v)});
  }

  vehicleCommand(peer, data) {
    const v = this.vehicles.get(data.vehicleid);
    if (!v) return;
    if (data.cmd === 'RequestEnterVehicle') {
      const vars = peer.user.vars;
      if (peer.vehicle || vars.Health <= 0 || vars.TeamName === 'Spectator' || !vars.Position) return;
      const {x,y,z} = v.pose.position;
      if (distance(vars, {Position:[x,y,z]}) > 8) return;
      if (v.owner !== -999) {
        const driver = this.members.get(v.owner);
        if (data.previousOwner !== v.owner || driver?.vehicle !== v) return;
        this.releaseVehicle(driver);
      }
      peer.vehicle = v;
      v.owner = peer.user.id;
      this.broadcast({t:'vehicles', data:this.vehicleVars(v)});
      return;
    }
    if (peer.vehicle !== v) return;
    if (data.cmd === 'RequestLeaveVehicle') return this.releaseVehicle(peer);
    if (data.cmd !== 'SyncVehicle') return;
    const {posX:x,posY:y,posZ:z,rotX,rotY,rotZ,speed,wheelX,wheelY} = data;
    if (!vector([x,y,z],3,500) || !vector([rotX,rotY,rotZ],3,360)) return;
    v.pose = {position:{x,y,z}, rotation:{x:rotX,y:rotY,z:rotZ}};
    if (bounded(speed,500)) v.pose.speed = speed;
    if (vector([wheelX,wheelY],2,360)) Object.assign(v.pose,{wheelX,wheelY});
    this.broadcast({t:'vehicles', data:{['vehicle_pr' + v.id]:v.pose}},peer);
  }

  leave(peer) {
    if (!this.members.delete(peer.user.id)) return;
    this.releaseVehicle(peer);
    this.broadcast({t: 'exit', id: peer.user.id});
    peer.room = null;
    if (this.ownerId === peer.user.id) {
      this.ownerId = this.members.values().next().value?.user.id ?? null;
      if (this.ownerId !== null) {
        this.broadcast({t:'room-state', ownerId:this.ownerId, antiCheatEnabled:this.antiCheatEnabled});
      }
    }
  }

  setTeam(peer, requested) {
    const before = peer.user.vars.TeamName;
    let team = requested;
    if (team !== 'Spectator') {
      if (this.map.mode === TEAM) {
        if (!['Team1', 'Team2'].includes(team)) return;
        const counts = {Team1: 0, Team2: 0};
        for (const member of this.members.values()) {
          if (peer !== member && member.user.vars.TeamName !== 'Spectator') counts[member.user.vars.TeamName]++;
        }
        const other = team === 'Team1' ? 'Team2' : 'Team1';
        if (counts[team] > counts[other]) team = other;
      } else {
        team = 'DM';
      }
    }
    if (team === before || peer.reviveAt) return;
    this.releaseVehicle(peer);
    peer.lastPositionAt = 0;
    this.change(peer, {TeamName: team, Health: 200, Shooting: false});
  }

  reportViolation(peer, type, now) {
    if (!this.antiCheatEnabled) return;
    const count = (peer.violationCounts.get(type) || 0) + 1;
    peer.violationCounts.set(type, count);
    const last = peer.violationTimes.get(type) || 0;
    if (now - last < 5000) return;
    peer.violationTimes.set(type, now);
    this.members.get(this.ownerId)?.send({
      t:'anti-cheat-warning', id:peer.user.id, type, count
    });
  }

  trackFireRate(peer, now) {
    const weapon = peer.user.vars.CurrentWeapon;
    const rule = rules[weapon];
    if (!rule || !Number.isFinite(rule.interval) || rule.interval <= 0) return true;
    const minimumInterval = Math.max(35, Math.floor(rule.interval * 0.75));
    const previousShot = peer.fireTimes.get(weapon);
    if (previousShot !== undefined && now - previousShot < minimumInterval) {
      this.reportViolation(peer, 'fire-rate', now);
      return false;
    }
    peer.fireTimes.set(weapon, now);
    return true;
  }

  trackFlight(peer, previous, position, now) {
    if (peer.vehicle || peer.user.vars.TeamName === 'Spectator' || peer.user.vars.Health <= 0) {
      peer.flight = null;
      return;
    }
    const verticalDelta = position[1] - previous[1];
    if (verticalDelta < -1) {
      peer.flight = null;
      return;
    }
    if (Math.hypot(position[0] - previous[0], position[2] - previous[2], verticalDelta) < 0.2) return;
    if (!peer.flight) peer.flight = {startedAt:now, startY:previous[1], peakY:position[1]};
    peer.flight.peakY = Math.max(peer.flight.peakY, position[1]);
    if (now - peer.flight.startedAt >= 4000 && peer.flight.peakY - peer.flight.startY >= 8) {
      this.reportViolation(peer, 'flying', now);
      peer.flight = null;
    }
  }

  moderate(peer, command, data) {
    if (peer.user.id !== this.ownerId || !isObject(data)) return;
    if (command === 'antiCheat' && typeof data.enabled === 'boolean') {
      this.antiCheatEnabled = data.enabled;
      return this.broadcast({t:'room-state', ownerId:this.ownerId, antiCheatEnabled:this.antiCheatEnabled});
    }
    if (!['kick', 'ban'].includes(command) || !Number.isSafeInteger(data.targetId)) return;
    const target = this.members.get(data.targetId);
    if (!target || target === peer) return;
    if (command === 'ban') {
      this.bans.add('name:' + target.user.name.toLowerCase());
      for (const identity of target.identities) this.bans.add(identity);
    }
    target.send({t:'removed', reason:command});
    this.leave(target);
  }

  variables(peer, data, now) {
    if (!isObject(data)) return;
    if (data.Health !== undefined) this.reportViolation(peer, 'godmode', now);
    if (typeof data.TeamName === 'string') {
      if (now < peer.nextTeam) return;
      peer.nextTeam = now + 800;
      this.setTeam(peer, data.TeamName);
      return;
    }
    const vars = peer.user.vars;
    const patch = {};
    if (Number.isInteger(data.SkinID) && data.SkinID >= 1 && data.SkinID <= 6) patch.SkinID = data.SkinID;
    if (label(data.PlayerColor)) patch.PlayerColor = data.PlayerColor;
    if (Number.isInteger(data.Ping) && data.Ping >= 0 && data.Ping <= 999) patch.Ping = data.Ping;
    if (vars.TeamName !== 'Spectator' && vars.Health > 0) {
      if (peer.vehicle && vector(data.Position, 3, 10000) && data.Position[1] === -9999) {
        patch.Position = [0,-9999,0];
        peer.lastPositionAt = 0;
      } else if (vector(data.Position, 3, 500)) {
        const elapsed = Math.max(0, now - peer.lastPositionAt);
        const delta = vars.Position && Math.hypot(...data.Position.map((v,i) => v - vars.Position[i]));
        const speedLimit = 3 + 0.045 * elapsed;
        if (delta > speedLimit) this.reportViolation(peer, 'speed', now);
        else if (!peer.lastPositionAt || !delta || delta <= speedLimit) {
          patch.Position = data.Position;
          if (vars.Position) this.trackFlight(peer, vars.Position, data.Position, now);
          peer.lastPositionAt = now;
        }
      }
      if (vector(data.Rotation, 2, 1.01)) patch.Rotation = data.Rotation;
      for (const key of ['Animation', 'CurrentGround']) if (label(data[key])) patch[key] = data[key];
      if (label(data.CurrentWeapon) && Object.hasOwn(rules, data.CurrentWeapon)) patch.CurrentWeapon = data.CurrentWeapon;
      if (typeof data.Shooting === 'boolean') patch.Shooting = data.Shooting;
      if (bounded(data.CamAngleY, 720)) patch.CamAngleY = data.CamAngleY;
      if (data.Accelerator === 0 || data.Accelerator === 1) patch.Accelerator = data.Accelerator;
    }
    if (Object.keys(patch).length) this.change(peer, patch);
  }

  damage(peer, hit, now, self = false) {
    const target = self ? peer : this.members.get(hit.targetid);
    const from = peer.user.vars;
    if (from.Health <= 0 && peer.reviveAt && now < peer.reviveAt - 2000) {
      this.reportViolation(peer, 'godmode', now);
    }
    if (!target || (!self && peer === target) || this.time <= 0 || from.Health <= 0 || from.TeamName === 'Spectator') return;
    const to = target.user.vars;
    if (to.Health <= 0 || to.TeamName === 'Spectator') return;
    if (!self && (this.map.mode === TEAM && from.TeamName === to.TeamName)) return;
    let amount;
    if (self) {
      if (!Number.isInteger(hit.damage) || hit.damage <= 0) return;
      amount = hit.damage;
    } else {
      if (!label(hit.weaponname) || !Object.hasOwn(rules, hit.weaponname) || from.Health <= 100 ||
          !from.Position || !to.Position) return;
      const rule = rules[hit.weaponname];
      const delayed = rule.type === 'rpg' || rule.type === 'grenade';
      if (!delayed && from.CurrentWeapon !== hit.weaponname) return;
      if (rule.type === 'melee' && distance(from, to) > 5) return;
      if (now < peer.nextHit) {
        this.reportViolation(peer, 'fire-rate', now);
        return;
      }
      amount = rule.value * (hit.ishead === true ? 2 : 1);
      if (rule.type === 'shotgun' && Number.isInteger(hit.weapondamage)) {
        amount = Math.max(rule.value, Math.min(hit.weapondamage, rule.value * rule.count));
      }
      if (delayed) amount = 100;
      peer.nextHit = now + Math.max(35, Math.floor(rule.interval * 0.75));
      const impact = {damage: Math.min(200, amount), x: to.Position[0] - from.Position[0], z: to.Position[2] - from.Position[2]};
      if (vector(hit.impactDirection, 2, 1.01) && Math.hypot(...hit.impactDirection) > 0.001) {
        [impact.x, impact.z] = hit.impactDirection;
      }
      if (vector(hit.impactOffset, 3, 2)) impact.offset = hit.impactOffset;
      target.lastHit = {id: peer.user.id, item: hit.weaponname, at: now, impact};
    }
    let Health = Math.max(0, to.Health - Math.min(200, amount));
    if (this.map.mode !== TEAM && Health <= 100) Health = 0;
    if (Health) return this.change(target, {Health});
    if (self && target.lastHit && now - target.lastHit.at <= 55000 && to.Health <= 100) {
      const attacker = this.members.get(target.lastHit.id);
      if (attacker && attacker.user.vars.TeamName !== 'Spectator' && attacker.user.vars.TeamName !== to.TeamName) {
        return this.eliminate(target, attacker, target.lastHit.item, now);
      }
    }
    this.eliminate(target, peer, self ? 'SelfDamage' : hit.weaponname, now);
  }

  eliminate(target, peer, item, now) {
    const from = peer.user.vars, to = target.user.vars;
    const impact = target !== peer ? target.lastHit?.impact : undefined;
    target.lastHit = null;
    this.releaseVehicle(target);
    target.reviveAt = now + respawnMs;
    this.change(target, {Health: 0, Deaths: to.Deaths + 1, Shooting: false}, impact);
    if (target !== peer && label(to.CurrentWeapon) && Object.hasOwn(rules, to.CurrentWeapon) &&
        vector(to.Position, 3, 500)) {
      this.broadcast(event('SpawnPickup', {weaponname:to.CurrentWeapon, pos:to.Position}));
    }
    if (target !== peer) {
      this.change(peer, {Kills: from.Kills + 1});
      if (this.map.mode === TEAM) {
        this.scores[from.TeamName + 'Score']++;
        this.broadcast({t: 'scores', data: this.scores});
      }
    }
    this.broadcast(event('WhoKillWho', {
      KillerId: peer.user.id, KilledId: target.user.id, Weapon: item
    }));
  }

  message(peer, packet, now) {
    const {t, data} = packet;
    switch (t) {
      case 'vars':
        return this.variables(peer, data, now);
      case 'health':
        return peer.send({t:'vars', id:peer.user.id, data:{Health:peer.user.vars.Health}});
      case 'chat': {
        if (typeof data !== 'string' || now < peer.nextChat) return;
        const message = data.replace(/[\u0000-\u001f\u007f\[\]<>|]/g,'').trim().slice(0, 100);
        if (!message) return;
        peer.nextChat = now + 700;
        return this.broadcast({t, id: peer.user.id, data: message});
      }
      case 'fx': {
        if (!isObject(data) || peer.user.vars.TeamName === 'Spectator' || !peer.user.vars.Health) return;
        if (data.cmd === 'SingleShot' && !this.trackFireRate(peer, now)) return;
        const fx = visualEffect(data);
        if (!fx) return;
        const update = {t, id: peer.user.id, data: fx};
        if (packet.to) {
          const recipient = this.members.get(packet.to);
          if (recipient && recipient !== peer) recipient.send(update);
        } else this.broadcast(update, peer);
        break;
      }
      case 'fire':
        if (!isObject(data) || typeof data.weapon !== 'string' ||
            !Object.hasOwn(rules, data.weapon) || rules[data.weapon].type !== 'machine_gun' ||
            data.weapon !== peer.user.vars.CurrentWeapon ||
            peer.user.vars.TeamName === 'Spectator' || !peer.user.vars.Health) return;
        return this.trackFireRate(peer, now);
      case 'action':
        if (!isObject(data)) return;
        if (packet.cmd === 'moderate') return this.moderate(peer, data.command, data);
        if (packet.cmd === 'vehicleCmd') return this.vehicleCommand(peer, data);
        if (packet.cmd === 'DoDamage') return this.damage(peer, data, now);
        if (packet.cmd === 'PlayerCmd') {
          if (data.cmd === 'SelfDamage') return this.damage(peer, data, now, true);
          if (data.cmd === 'PlayerDeath') return this.damage(peer, {damage: 200}, now, true);
          if (data.cmd === 'HelpPlayer' && this.map.mode === TEAM && this.time > 0) {
            const other = this.members.get(data.targetid);
            const a = peer.user.vars, b = other?.user.vars;
            if (b && a.Health > 100 && b.Health > 0 && b.Health <= 100 && b.TeamName === a.TeamName &&
                a.Position && b.Position && distance(a,b) <= 5) {
              other.lastHit = null;
              this.change(other, {Health: 150});
              peer.send(event('PlayerCmdResponse', {message:'Help sent to player'}));
            }
          }
        }
        break;
    }
  }

  syncTime(peer, now) {
    peer.send(event('TimeSync', {Time: Math.floor((now - this.started) / 1000)}));
    if (!this.infinite) peer.send(event('RoundTime', {Time: this.time}));
  }

  tick(now) {
    if (!this.members.size) return;
    const elapsed = Math.floor((now - this.started) / 1000);
    const remaining = this.infinite ? this.time : this.roundSeconds - elapsed;
    if (this.infinite && elapsed !== this.lastSync && elapsed % 10 === 0) {
      this.lastSync = elapsed;
      this.broadcast(event('TimeSync', {Time:elapsed}));
    }
    if (remaining <= -5) {
      this.reset(now);
      this.broadcast({t: 'scores', data: this.scores});
      for (const member of this.members.values()) {
        this.releaseVehicle(member);
        member.reviveAt = member.lastPositionAt = member.nextHit = 0;
        member.lastHit = null;
        this.change(member, stats());
        this.syncTime(member, now);
        if (member.user.vars.TeamName !== 'Spectator') member.send(event('Respawn', {}));
      }
      return;
    }
    if (this.time !== remaining) {
      this.time = remaining;
      this.broadcast(event('RoundTime', {Time: remaining}));
      if (remaining % 10 === 0) this.broadcast(event('TimeSync', {Time: Math.floor((now - this.started) / 1000)}));
    }
    for (const member of this.members.values()) {
      if (member.reviveAt && now >= member.reviveAt && remaining > 0) {
        member.reviveAt = member.lastPositionAt = 0;
        this.change(member, {Health: 200});
      }
    }
  }
}

class Arena {
  constructor({roundSeconds, maxRooms = 24} = {}) {
    this.nextId = this.nextRoom = 1;
    this.rooms = new Map();
    this.roundSeconds = roundSeconds;
    this.maxRooms = maxRooms;
    this.peers = new Set();
    // Registro de mapas disponibles. Incluye los comunitarios y los del
    // servidor oficial cuando el cliente los descarga desde /content/_PHP.
    this.maps = new Map();
    for (const map of maps) this.maps.set(String(map.id), map);
  }

  // Guarda un mapa oficial ya descargado para poder crear salas con él.
  register(map) {
    if (!map || !map.id || !map.settings || !Array.isArray(map.objects)) return;
    this.maps.set(String(map.id), {...map, id:String(map.id)});
  }

  create(map, password = '', permanent = false) {
    const id = this.nextRoom++;
    let code;
    do { code = String(randomInt(10000000, 100000000)); }
    while ([...this.rooms.values()].some(room => room.code === code));
    const room = new Room(id, map, password, permanent, code, this.roundSeconds);
    this.rooms.set(id, room);
    return room;
  }

  list() { return [...this.rooms.values()].map(room => room.listing()); }
  get players() { return [...this.rooms.values()].reduce((total, room) => total + room.members.size, 0); }
  status() {
    const standings = [];
    for (const room of this.rooms.values()) {
      if (room.password) continue;
      for (const {user} of room.members.values()) {
        if (user.vars.TeamName === 'Spectator') continue;
        standings.push({name:user.name, map:room.map.name, kills:user.vars.Kills, deaths:user.vars.Deaths});
      }
    }
    standings.sort((a,b) => b.kills - a.kills || a.deaths - b.deaths || a.name.localeCompare(b.name));
    return {rooms:this.rooms.size, players:this.players, standings};
  }

  connect(send, now = Date.now(), {identity = null, allowClientIdentity = false} = {}) {
    const identities = new Set();
    if (typeof identity === 'string' && identity) identities.add('transport:' + identity.toLowerCase());
    const peer = {send, room: null, user: null, joinedAt: now, nextHit: 0, nextChat: 0, nextTeam: 0,
      lastPositionAt: 0, reviveAt: 0, identities, allowClientIdentity};
    this.peers.add(peer);
    return peer;
  }

  disconnect(peer) {
    this.peers.delete(peer);
    const {room} = peer;
    if (!room) return;
    room.leave(peer);
    if (!room.members.size && !room.permanent) this.rooms.delete(room.id);
  }

  receive(peer, packet, now = Date.now()) {
    if (!this.peers.has(peer) || !isObject(packet)) return;
    if (!peer.user) {
      if (packet.t !== 'hello') return;
      if (peer.allowClientIdentity && typeof packet.banIdentity === 'string' &&
          /^[a-f0-9]{32}$/i.test(packet.banIdentity)) {
        peer.identities.add('room-client:' + packet.banIdentity.toLowerCase());
      }
      const id = this.nextId++;
      let name = typeof packet.name === 'string' ? packet.name.trim() : '';
      if (!/^[\p{L}\d_-]{2,16}$/u.test(name) || name in Object.prototype || /^(guest|admin|moderator|nadgames|server|system)/i.test(name)
          || [...this.peers].some(other => other.user?.name.toLowerCase() === name.toLowerCase())) name = 'Guest' + id;
      peer.user = {id, name, vars: {}};
      return peer.send({t: 'welcome', user: peer.user, rooms: this.list()});
    }
    if (peer.room) return peer.room.message(peer, packet, now);
    const fail = reason => peer.send({t: 'failed', reason});
    const pass = packet.pass ?? '';
    if (typeof pass !== 'string' || pass.length > 48 || /[\u0000-\u001f]/.test(pass)) return fail('Wrong password');
    let room;
    if (packet.t === 'quick') {
      room = [...this.rooms.values()]
        .filter(item => !item.password && item.members.size < item.map.capacity && item.time > 0)
        .sort((a,b) => b.members.size - a.members.size || a.id - b.id)[0];
      if (!room) {
        if (this.rooms.size >= this.maxRooms) return fail('Server is full');
        room = this.create(maps[0]);
      }
    } else if (packet.t === 'create') {
      const map = this.maps.get(String(packet.map));
      if (!map) return fail('Unknown map');
      if (this.rooms.size >= this.maxRooms) return fail('Server is full');
      room = this.create(map, pass);
    } else if (packet.t === 'join') {
      room = this.rooms.get(packet.id);
      if (!room) return fail('Room unavailable');
      if (room.password !== pass) return fail('Wrong password');
      if (room.bans.has('name:' + peer.user.name.toLowerCase()) ||
          [...peer.identities].some(identity => room.bans.has(identity))) return fail('Banned from this room');
      if (room.members.size >= room.map.capacity) return fail('Room is full');
    } else return;
    room.join(peer, now);
  }

  tick(now = Date.now()) {
    for (const room of this.rooms.values()) room.tick(now);
  }
}

module.exports = {Arena};
