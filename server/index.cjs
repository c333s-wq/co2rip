'use strict';

const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');
const {WebSocketServer, WebSocket} = require('ws');
const {Arena} = require('./arena.cjs');
const {maps} = require('./maps.cjs');
const {publicOrigin} = require('./origin.cjs');

const root = path.resolve(__dirname, '../dist');
const version = '/versions/v1.985c/';
const types = {
  '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8',
  '.json':'application/json; charset=utf-8', '.css':'text/css; charset=utf-8',
  '.wasm':'application/wasm', '.png':'image/png', '.jpg':'image/jpeg',
  '.webp':'image/webp', '.svg':'image/svg+xml', '.ico':'image/x-icon',
  '.glb':'model/gltf-binary', '.mp3':'audio/mpeg', '.woff2':'font/woff2',
  '.basis':'application/octet-stream', '.ttf':'font/ttf', '.txt':'text/plain; charset=utf-8'
};
const plain = 'text/plain; charset=utf-8';
const json = 'application/json; charset=utf-8';
const gameOptions = fs.readFileSync(path.join(root, 'content/_PHP/GetOptions.php'));

// Sesión y catálogo oficiales con respaldo comunitario. Con OFFICIAL_API=1 el
// servidor reenvía Login, GetMapList y GetMap al servidor oficial y, si no
// responde a tiempo o la respuesta no es válida, usa los datos comunitarios
// (el login no tiene respaldo: devuelve 502 con un mensaje claro). Sin esa
// variable todo sigue en local, como antes.
const OFFICIAL_HOST = 'combatonline2.com';
// Activado salvo OFFICIAL_API=0. Así el catálogo y el login son los oficiales.
const officialFirst = process.env.OFFICIAL_API !== '0';
const OFFICIAL_TIMEOUT_MS = 8000;
const OFFICIAL_SAVE_TIMEOUT_MS = 30000;
const MAX_MAP_UPLOAD_BYTES = 8 * 1024 * 1024;
// Si el servidor oficial no responde, se evita reintentarlo durante un minuto
// para que el menú no espere en cada petición.
let officialDownUntil = 0;
function officialAvailable() {
  return officialFirst && Date.now() >= officialDownUntil;
}
// Algunas redes (y el DNS de Cloudflare) devuelven 188.114.96.5 y 188.114.97.5,
// que no aceptan conexiones; las mismas máquinas del sitio con .1 sí responden.
// Se prueban primero esos destinos y, si fallan, la resolución normal.
const OFFICIAL_ADDRESSES = ['188.114.96.1', '188.114.97.1', null];
let officialAddress = OFFICIAL_ADDRESSES[0];

function requestOfficial(route, fields, address, timeoutMs = OFFICIAL_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const body = new URLSearchParams(fields).toString();
    const options = {
      host: OFFICIAL_HOST,
      port: 443,
      path: '/content/_PHP/' + route,
      method: 'POST',
      servername: OFFICIAL_HOST,
      headers: {'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body),
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Accept': 'text/plain,*/*'}
    };
    // Node pide todas las direcciones cuando usa o.all; sin ese caso el destino
    // fijo se rechaza con "Invalid IP address: undefined".
    if (address) options.lookup = (hostname, opts, callback) =>
      opts && opts.all ? callback(null, [{address, family: 4}]) : callback(null, address, 4);
    const timer = setTimeout(() => {
      request.destroy(new Error('official timeout'));
    }, timeoutMs);
    const request = https.request(options, response => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { text += chunk; });
      response.on('end', () => {
        clearTimeout(timer);
        if (response.statusCode >= 200 && response.statusCode < 300 && text) resolve(text);
        else reject(new Error('official ' + response.statusCode));
      });
    });
    request.on('error', error => {
      clearTimeout(timer);
      reject(error);
    });
    request.end(body);
  });
}

// Descarga un recurso binario (vistas previas, avatares) del servidor oficial.
function requestOfficialBinary(pathname, address) {
  return new Promise((resolve, reject) => {
    const options = {host: OFFICIAL_HOST, port: 443, path: pathname, method: 'GET', servername: OFFICIAL_HOST,
      headers: {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Accept': '*/*'}};
    if (address) options.lookup = (hostname, opts, callback) =>
      opts && opts.all ? callback(null, [{address, family: 4}]) : callback(null, address, 4);
    const timer = setTimeout(() => request.destroy(new Error('official timeout')), OFFICIAL_TIMEOUT_MS);
    const request = https.request(options, response => {
      if (response.statusCode !== 200) {
        response.resume();
        clearTimeout(timer);
        return reject(new Error('official ' + response.statusCode));
      }
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => {
        clearTimeout(timer);
        resolve({body: Buffer.concat(chunks), type: response.headers['content-type'] || ''});
      });
    });
    request.on('error', error => {
      clearTimeout(timer);
      reject(error);
    });
    request.end();
  });
}

// Prueba primero el destino que funcionó la última vez.
async function officialText(route, fields, timeoutMs = OFFICIAL_TIMEOUT_MS) {
  const order = [officialAddress, ...OFFICIAL_ADDRESSES.filter(address => address !== officialAddress)];
  const deadline = Date.now() + timeoutMs;
  let lastError;
  for (const address of order) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) break;
    try {
      const text = await requestOfficial(route, fields, address, remainingMs);
      officialAddress = address;
      return text;
    } catch (error) {
      lastError = error;
    }
  }
  officialDownUntil = Date.now() + 60000;
  throw lastError || new Error('official unavailable');
}

function looksLikeMapList(text) {
  return typeof text === 'string' && text.includes('|') && text.includes('/');
}

function looksLikeMap(text) {
  if (typeof text !== 'string') return false;
  const parts = text.split('|');
  if (parts.length < 4) return false;
  try {
    JSON.parse(parts[2]);
    return typeof JSON.parse(parts[3]) === 'object';
  } catch {
    return false;
  }
}

function respond(res, status, value, type = plain) {
  res.writeHead(status, {'Content-Type': type, 'Cache-Control': 'no-store'}).end(value);
}

async function params(req, url, maxBytes = 8192) {
  if (req.method !== 'POST') return Object.fromEntries(url.searchParams);
  let length = 0;
  const chunks = [];
  for await (const chunk of req) {
    length += chunk.length;
    if (length > maxBytes) throw new RangeError('Request too large');
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks).toString('utf8');
  if (req.headers['content-type']?.startsWith('application/json')) return JSON.parse(body) || {};
  return Object.fromEntries(new URLSearchParams(body));
}

// Catálogo comunitario. Se usa siempre sin OFFICIAL_API=1 y como respaldo
// cuando el servidor oficial no responde a tiempo o su respuesta no es válida.
function localMapList(fields) {
  const mode = String(fields.gamemode || 'ALL').toUpperCase();
  const query = String(fields.search || '').toLowerCase().trim();
  const offset = Math.max(0, parseInt(fields.offset, 10) || 0);
  const limit = Math.min(15, Math.max(1, parseInt(fields.limit, 10) || 15));
  const rows = maps.filter(map => (mode === 'ALL' || mode === map.mode) && map.name.toLowerCase().includes(query))
    .slice(offset, offset + limit).map(map =>
      [map.id, map.name, map.mode, map.capacity, map.author, map.preview, map.objects.length, 0, 1, 0, 0].join('|'));
  return rows.length ? rows.join('/') + '/' : '';
}

// Convierte la respuesta oficial ID|MODO|CONFIG|OBJETOS|... en un mapa del
// servidor comunitario. Campos: 4 autorId, 5 autor, 6 código de vista previa.
function officialMap(text) {
  const parts = text.split('|');
  try {
    const settings = JSON.parse(parts[2]);
    const objects = JSON.parse(parts[3]);
    const capacity = parseInt(String(settings.MaxPlayers || ''), 10) || 8;
    return {
      id: String(parts[0]), name: String(settings.MapName || parts[0]), mode: String(parts[1] || settings.GameMode || 'DEATHMATCH'),
      capacity, author: String(parts[5] || 'Official'), preview: String(parts[6] || ''), settings, objects
    };
  } catch {
    return null;
  }
}

function localMap(fields) {
  const map = maps.find(item => item.id === String(fields.id));
  if (!map) return [404, 'Unknown map'];
  return [200, [map.id, map.mode, JSON.stringify(map.settings), JSON.stringify(map.objects),
    0, map.author, map.preview, 0, 1, 0].join('|')];
}

// Respuestas de texto compatibles con pc.http. Los servicios antiguos de cuentas
// y publicación no se reenvían ni se leen desde las copias .php guardadas.
function api(arena, method, route, fields, res) {
  switch (route) {
    case 'Ranking.php': {
      if (method !== 'POST') return respond(res, 405, '');
      if (!officialAvailable()) return respond(res, 503, 'Official ranking unavailable.');
      return (async () => {
        try {
          const text = await officialText('Ranking.php', {
            mode: fields.mode || '',
            value: fields.value || '',
            offset: fields.offset || 0
          });
          return respond(res, 200, text);
        } catch (error) {
          console.error('Official ranking request failed', error.message);
          return respond(res, 502, 'Official ranking unavailable.');
        }
      })();
    }
    case 'Login.php': {
      if (method !== 'POST' || !fields.name || !fields.password || !fields.hash) {
        return respond(res, 404, 'This service is unavailable on the community server.');
      }
      return (async () => {
        if (officialAvailable()) {
          try {
            const text = await officialText('Login.php', {name: fields.name, password: fields.password, hash: fields.hash});
            // El servidor responde "Login Done|..." o un aviso de texto
            // ("User does not exist"). El cliente ya interpreta ambos.
            if (text && text.trim()) return respond(res, 200, text);
          } catch {}
          return respond(res, 502, 'Official login unavailable. Try again later.');
        }
        return respond(res, 404, 'This service is unavailable on the community server.');
      })();
    }
    case 'SaveMap.php': {
      if (method !== 'POST') return respond(res, 405, '');
      const required = ['user', 'password', 'id', 'MapName', 'GameMode', 'MapSettings', 'MapObjects', 'ObjectsCount', 'hash'];
      if (required.some(key => typeof fields[key] !== 'string' && typeof fields[key] !== 'number')) {
        return respond(res, 400, 'Invalid map data.');
      }
      let settings, objects;
      try {
        settings = JSON.parse(fields.MapSettings);
        objects = JSON.parse(fields.MapObjects);
      } catch {
        return respond(res, 400, 'Invalid map data.');
      }
      if (!settings || typeof settings !== 'object' || Array.isArray(settings) || !Array.isArray(objects) ||
          !Number.isInteger(Number(fields.ObjectsCount)) || Number(fields.ObjectsCount) !== objects.length ||
          !String(fields.MapName).trim() || !String(fields.GameMode).trim()) {
        return respond(res, 400, 'Invalid map data.');
      }
      if (!officialAvailable()) return respond(res, 503, 'Official map saving unavailable.');
      const forwarded = Object.fromEntries(required.map(key => [key, String(fields[key])]));
      if (typeof fields.cg_token === 'string') forwarded.cg_token = fields.cg_token;
      return (async () => {
        try {
          const text = await officialText('SaveMap.php', forwarded, OFFICIAL_SAVE_TIMEOUT_MS);
          return respond(res, 200, text);
        } catch (error) {
          console.error('Official map save failed', error.message);
          return respond(res, 502, 'Official map saving unavailable. Try again later.');
        }
      })();
    }
    case 'GetParkourRecords.php':
    case 'GetAllParkourRecords.php':
      return respond(res, 200, '[]', json);
    case 'CheckMapExpired.php':
      return respond(res, 200, '{"expired":false}', json);
    case 'GetServers.php':
      return respond(res, 200, 'community|' + arena.players + '|EU|2/');
    case 'GetCountry.php':
      return respond(res, 200, '|EU');
    case 'UpdateServerPlayers.php':
    case 'CreateEvent.php':
    case 'GetRoomLastMessage.php':
      return respond(res, 200, '');
    case 'GetOptions.php':
      return respond(res, 200, gameOptions, json);
    case 'GetMapList.php': {
      if (officialAvailable()) {
        return (async () => {
          try {
            const text = await officialText('GetMapList.php', fields);
            if (looksLikeMapList(text)) return respond(res, 200, text);
          } catch {}
          return respond(res, 200, localMapList(fields));
        })();
      }
      return respond(res, 200, localMapList(fields));
    }
    case 'GetMap.php': {
      if (officialAvailable()) {
        return (async () => {
          try {
            const text = await officialText('GetMap.php', fields);
            if (looksLikeMap(text)) {
              const map = officialMap(text);
              if (map && Array.isArray(map.objects)) {
                arena.register(map);
                return respond(res, 200, text);
              }
              console.error('Official GetMap response could not be registered for map', fields.id);
            } else {
              console.error('Official GetMap returned invalid data for map', fields.id);
            }
          } catch (error) {
            console.error('Official GetMap failed for map', fields.id, error.message);
          }
          return respond(res, ...localMap(fields));
        })();
      }
      return respond(res, ...localMap(fields));
    }
    default:
      return respond(res, 404, 'This service is unavailable on the community server.');
  }
}

async function request(arena, req, res, clientOrigin) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  let url, pathname;
  try {
    url = new URL(req.url, 'http://localhost');
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return respond(res, 400, 'Invalid URL');
  }
  if (/[\x00-\x1f\\:]/.test(pathname) || pathname.split('/').includes('..')) return respond(res, 400, 'Invalid path');
  if (clientOrigin && req.headers.origin === clientOrigin &&
      (pathname.startsWith('/content/_PHP/') || pathname.startsWith('/api/') || pathname === '/healthz')) {
    res.setHeader('Access-Control-Allow-Origin', clientOrigin);
    res.setHeader('Vary', 'Origin');
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Requested-With');
      res.setHeader('Access-Control-Max-Age', '600');
      return respond(res, 204, '');
    }
  }
  if (pathname.startsWith('/content/_PHP/')) {
    if (!['GET','HEAD','POST'].includes(req.method)) return respond(res, 405, '');
    let fields;
    try {
      fields = await params(req, url, pathname.endsWith('/SaveMap.php') ? MAX_MAP_UPLOAD_BYTES : 8192);
    } catch (error) {
      return respond(res, error instanceof RangeError ? 413 : 400, 'Invalid request');
    }
    return api(arena, req.method, pathname.slice('/content/_PHP/'.length), fields, res);
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return respond(res, 405, '');
  if (pathname === '/api/version') {
    const origin = req.headers.origin;
    if (origin === 'http://localhost:8080' || origin === 'http://127.0.0.1:8080') {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    return respond(res, 200, JSON.stringify({game:'combat-online-2', infiniteRespawn:true}), json);
  }
  if (pathname === '/healthz') return respond(res, 200, JSON.stringify({ok:true, rooms:arena.rooms.size, players:arena.players}), json);
  if (pathname === '/api/rooms') return respond(res, 200, JSON.stringify(arena.list()), json);
  if (pathname === '/api/status') return respond(res, 200, JSON.stringify(arena.status()), json);
  if (pathname === '/') {
    return res.writeHead(302, {Location:version + url.search, 'Cache-Control':'no-store'}).end();
  }
  if ( pathname === '/index.html' || pathname === version.slice(0, -1)) {
    return res.writeHead(302, {Location: version + url.search, 'Cache-Control':'no-store'}).end();
  }
  if (pathname === '/favicon.ico') pathname = '/favicon.svg';
  if (pathname.endsWith('/')) pathname += 'index.html';
  const served = await serveFile(req, res, root, pathname);
  if (served) return true;
  const allowedOfficialAsset = /^\/content\/(?:_Upload|images)\//.test(pathname) ||
    /^\/content\/_Mods\/CHARACTERS(?:_TEXTURES)?\/[^/]+$/.test(pathname) ||
    /^\/content\/_Images\/Mods\/[^/]+$/.test(pathname);
  if (!officialAvailable() || !allowedOfficialAsset) return respond(res, 404, 'Not found');
  // Vistas previas y avatares del catálogo oficial: se descargan una vez y se
  // guardan en public para las siguientes compilaciones.
  for (const address of [officialAddress, ...OFFICIAL_ADDRESSES.filter(item => item !== officialAddress)]) {
    try {
      const file = await requestOfficialBinary(pathname, address);
      officialAddress = address;
      const copy = path.join(__dirname, '../public', pathname);
      fs.mkdirSync(path.dirname(copy), {recursive: true});
      fs.writeFileSync(copy, file.body);
      const type = types[path.extname(pathname).toLowerCase()] || file.type || 'application/octet-stream';
      res.writeHead(200, {'Content-Type': type, 'Cache-Control': 'public, max-age=604800'}).end(file.body);
      return true;
    } catch {}
  }
  return false;
}

async function serveFile(req, res, root, pathname) {
  const file = path.resolve(root, '.' + pathname);
  const type = types[path.extname(file).toLowerCase()];
  if (!file.startsWith(root + path.sep) || !type) return false;
  let target = file;
  let stat = await fs.promises.stat(file).catch(() => null);
  if (!stat?.isFile()) return false;
  if (stat.size >= 2048 && /\.(?:js|json|css|html|glb|wasm)$/i.test(file) &&
      /(?:^|,)\s*br\s*(?:;\s*q=(?:1(?:\.0*)?|0?\.\d*[1-9]\d*)\s*)?(?:$|,)/i.test(req.headers['accept-encoding'] || '')) {
    const sidecar = await fs.promises.stat(file + '.br').catch(() => null);
    if (sidecar?.isFile() && sidecar.mtimeMs >= stat.mtimeMs) {
      target = file + '.br';
      stat = sidecar;
    }
  }
  const tag = '"' + stat.size.toString(16) + '-' + Math.floor(stat.mtimeMs).toString(16) + '"';
  const immutable = pathname.startsWith(version + 'files/assets/');
  res.setHeader('Cache-Control', immutable ? 'public, max-age=604800' : 'no-cache');
  res.setHeader('Vary', 'Accept-Encoding');
  res.setHeader('ETag', tag);
  if (req.headers['if-none-match'] === tag) return res.writeHead(304).end();
  if (target !== file) res.setHeader('Content-Encoding', 'br');
  res.writeHead(200, {'Content-Type':type, 'Content-Length':stat.size});
  if (req.method === 'HEAD') return res.end();
  const stream = fs.createReadStream(target);
  res.on('close', () => stream.destroy());
  stream.on('error', () => res.destroy()).pipe(res);
  return true;
}

function allowedOrigin(req, clientOrigin) {
  if (clientOrigin && req.headers.origin === clientOrigin) return true;
  try {
    const origin = new URL(req.headers.origin);
    return ['http:', 'https:'].includes(origin.protocol) && origin.origin === req.headers.origin &&
      origin.host === req.headers.host;
  } catch { return false; }
}

function createServer(options = {}) {
  const clientOrigin = publicOrigin(options.clientOrigin ?? process.env.CLIENT_ORIGIN, 'CLIENT_ORIGIN');
  const arena = new Arena(options);
  const server = http.createServer((req, res) => {
    request(arena, req, res, clientOrigin).catch(error => {
      console.error('HTTP request failed', error.message);
      if (!res.headersSent) respond(res, 500, 'Internal error');
      else res.destroy();
    });
  });
  const wss = new WebSocketServer({noServer:true, maxPayload:4096, perMessageDeflate:false});
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    if (req.url !== '/play' || !allowedOrigin(req, clientOrigin) || wss.clients.size >= 96) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, client => wss.emit('connection', client, req));
  });
  wss.on('connection', socket => {
    const peer = arena.connect(packet => {
      if (socket.readyState !== WebSocket.OPEN) return;
      if (socket.bufferedAmount > 512 * 1024) return socket.terminate();
      socket.send(JSON.stringify(packet));
    });
    let count = 0, since = Date.now();
    socket.alive = true;
    socket.on('pong', () => {socket.alive = true;});
    socket.on('message', (buffer, binary) => {
      const now = Date.now();
      if (now - since >= 1000) { count = 0; since = now; }
      if (++count > 120 || binary) return socket.close(1008, 'Message limit');
      let packet;
      try { packet = JSON.parse(buffer.toString()); }
      catch { return socket.close(1007, 'Invalid JSON'); }
      if (packet?.t === 'ping' && Number.isFinite(packet.time)) {
        return socket.send(JSON.stringify({t:'pong', time:packet.time}));
      }
      arena.receive(peer, packet, now);
    });
    socket.on('error', () => socket.terminate());
    socket.on('close', () => arena.disconnect(peer));
    const timeout = setTimeout(() => {
      if (!peer.room) socket.close(1008, 'Join timeout');
    }, 20000);
    socket.on('close', () => clearTimeout(timeout));
  });
  const clock = setInterval(() => arena.tick(), 200);
  const pulse = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive) ws.terminate();
      else if (ws.readyState === WebSocket.OPEN) { ws.alive = false; ws.ping(); }
    }
  }, 25000);
  clock.unref();
  pulse.unref();
  server.on('close', () => {
    clearInterval(clock);
    clearInterval(pulse);
    wss.close();
  });
  function close() {
    for (const socket of wss.clients) socket.terminate();
    return new Promise(resolve => server.close(resolve));
  }
  return {server, arena, wss, close};
}

module.exports = {createServer, serveFile};
