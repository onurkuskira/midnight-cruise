import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import type { ClientMessage } from '../src/shared/types.ts';
import { RoomManager } from './RoomManager.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

// Yerel geliştirme için opsiyonel .env dosyasını harici paket olmadan yükle
const envFile = path.join(PROJECT_ROOT, '.env');
if (existsSync(envFile)) {
  try {
    const rawEnv = readFileSync(envFile, 'utf-8');
    for (const line of rawEnv.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      if (key && !(key in process.env)) {
        process.env[key] = val;
      }
    }
  } catch {
    // .env okunamazsa ortam değişkenleriyle devam et
  }
}

const DIST_DIR = path.resolve(PROJECT_ROOT, 'dist');
const ASSETS_DIR = path.resolve(PROJECT_ROOT, 'assets');
const PORT = Number(process.env.PORT || 5173);
const HOST = process.env.HOST || '0.0.0.0';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.hdr': 'application/octet-stream',
};

const COMPRESSIBLE_EXTS = new Set(['.html', '.js', '.css', '.svg', '.json']);
const gzipCache = new Map<string, { raw: Buffer; gz: Buffer }>();

async function readStaticWithGzip(
  fullPath: string,
  cacheable: boolean,
): Promise<{ raw: Buffer; gz: Buffer | null }> {
  const ext = path.extname(fullPath);
  const canGzip = COMPRESSIBLE_EXTS.has(ext);
  if (cacheable && canGzip) {
    const cached = gzipCache.get(fullPath);
    if (cached) return cached;
  }
  const raw = await readFile(fullPath);
  const gz = canGzip ? gzipSync(raw, { level: 6 }) : null;
  if (cacheable && gz) {
    gzipCache.set(fullPath, { raw, gz });
  }
  return { raw, gz };
}

const rooms = new RoomManager();

const httpServer = createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = decodeURIComponent(reqUrl.pathname);

    if (pathname === '/healthz') {
      const stats = rooms.getStats();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, ...stats }));
      return;
    }

    if (pathname.startsWith('/api/rooms/')) {
      const code = pathname.slice('/api/rooms/'.length).trim();
      const preview = rooms.getRoomPreview(code);
      if (!preview) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Oda bulunamadı' }));
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify(preview));
      return;
    }

    if (pathname === '/api/config') {
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(
        JSON.stringify({
          spotifyClientId: (process.env.SPOTIFY_CLIENT_ID || '').trim(),
        }),
      );
      return;
    }

    if (pathname === '/api/assets') {
      let hasCockpitGlb = false;
      try {
        await readFile(path.resolve(ASSETS_DIR, 'models/cockpit.glb'));
        hasCockpitGlb = true;
      } catch {
        hasCockpitGlb = false;
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ cockpitGlb: hasCockpitGlb }));
      return;
    }

    // 1. 3B Blender GLB modelleri: /assets/models/* -> PROJECT_ROOT/assets/models/*
    let fullPath: string | null = null;
    let cacheHeader = 'no-cache';
    let immutableBundle = false;

    if (pathname.startsWith('/assets/models/')) {
      const rel = pathname.slice('/assets/'.length);
      const candidate = path.resolve(ASSETS_DIR, rel);
      if (candidate.startsWith(ASSETS_DIR)) {
        fullPath = candidate;
        cacheHeader = 'public, max-age=3600';
      }
    } else if (pathname === '/' || pathname === '/index.html' || pathname === '/spotify/callback') {
      // 2. Vite/esbuild prodüksiyon HTML (tek sıkıştırılmış bundle + Spotify OAuth callback)
      fullPath = path.resolve(DIST_DIR, 'index.html');
      cacheHeader = 'no-cache';
    } else if (pathname.startsWith('/assets/')) {
      // 3. Vite hash'li tek JS/CSS bundle dosyaları (kalıcı immutable cache + Gzip)
      const rel = pathname.slice(1);
      const candidate = path.resolve(DIST_DIR, rel);
      if (candidate.startsWith(DIST_DIR)) {
        fullPath = candidate;
        cacheHeader = 'public, max-age=31536000, immutable';
        immutableBundle = true;
      }
    }

    if (!fullPath) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    const ext = path.extname(fullPath);
    const { raw, gz } = await readStaticWithGzip(fullPath, immutableBundle);
    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    const useGzip = Boolean(gz && acceptEncoding.includes('gzip'));

    const headers: Record<string, string> = {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': cacheHeader,
    };
    if (useGzip && gz) {
      headers['Content-Encoding'] = 'gzip';
      headers['Vary'] = 'Accept-Encoding';
      res.writeHead(200, headers);
      res.end(gz);
      return;
    }

    res.writeHead(200, headers);
    res.end(raw);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('File not found');
  }
});

const wss = new WebSocketServer({ server: httpServer, maxPayload: 16 * 1024 });
const aliveSockets = new WeakSet<import('ws').WebSocket>();

// Render / Railway / Cloudflare proxy'lerinde WebSocket bağlantısının düşmesini önleyen 20 sn heartbeat
const heartbeatTimer = setInterval(() => {
  for (const ws of wss.clients) {
    if (!aliveSockets.has(ws)) {
      ws.terminate();
      continue;
    }
    aliveSockets.delete(ws);
    try {
      ws.ping();
    } catch {
      ws.terminate();
    }
  }
}, 20000);
heartbeatTimer.unref();

wss.on('connection', (socket) => {
  aliveSockets.add(socket);
  socket.on('pong', () => {
    aliveSockets.add(socket);
  });

  // maxPayload (16 KB) aşımı veya bozuk çerçeve hatalarının sunucuyu çökertmesini engelle
  socket.on('error', (err) => {
    console.warn('[Server] WebSocket istemci hatası:', err.message);
  });

  socket.on('message', (raw) => {
    aliveSockets.add(socket);
    try {
      const msg = JSON.parse(raw.toString()) as ClientMessage;
      switch (msg.type) {
        case 'create_room':
          rooms.createRoom(socket, msg.config);
          break;
        case 'join_room':
          rooms.joinRoom(socket, msg.roomCode, msg.playerName, msg.preferredSeat);
          break;
        case 'vehicle_update':
          rooms.handleVehicleUpdate(socket, msg.telemetry);
          break;
        case 'pose_update':
          rooms.handlePoseUpdate(socket, msg.headYaw, msg.headPitch, msg.handX, msg.handY);
          break;
        case 'interaction':
          rooms.handleInteraction(socket, msg.action);
          break;
        case 'request_seat_change':
          rooms.handleSeatChange(socket, msg.targetSeat);
          break;
        case 'respond_driver_transfer':
          rooms.handleDriverTransferResponse(socket, msg.requesterId, msg.accept);
          break;
        case 'set_night_hour':
          rooms.handleNightHourChange(socket, msg.nightHour);
          break;
        case 'music_play_track':
          rooms.handleMusicPlayTrack(socket, msg.track);
          break;
        case 'music_queue_add':
          rooms.handleMusicQueueAdd(socket, msg.track);
          break;
        case 'music_toggle_pause':
          rooms.handleMusicTogglePause(socket);
          break;
        case 'music_next':
          rooms.handleMusicNext(socket);
          break;
        case 'music_seek':
          rooms.handleMusicSeek(socket, msg.positionMs);
          break;
        case 'music_carplay_lock':
          rooms.handleCarplayLock(socket, Boolean(msg.open));
          break;
        case 'rest_stop_toggle':
          break;
      }
    } catch (err) {
      console.error('[Server] Mesaj işleme hatası:', err);
    }
  });

  socket.on('close', () => {
    rooms.handleDisconnect(socket);
  });
});

httpServer.listen(PORT, HOST, () => {
  console.log(`🚗 Chill Drive hazır: http://localhost:${PORT} (Vite Bundle + WebSocket · ${HOST}:${PORT})`);
});
