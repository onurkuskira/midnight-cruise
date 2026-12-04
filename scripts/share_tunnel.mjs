import { spawn, spawnSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync } from 'node:fs';
import { get as httpsGet } from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT || 5173);
const BIN_DIR = path.join(__dirname, '.bin');
const IS_WIN = process.platform === 'win32';
const LOCAL_CLOUDFLARED = path.join(BIN_DIR, IS_WIN ? 'cloudflared.exe' : 'cloudflared');

function findCloudflared() {
  const probe = spawnSync(IS_WIN ? 'where' : 'which', ['cloudflared'], { stdio: 'ignore' });
  if (probe.status === 0) return 'cloudflared';
  if (existsSync(LOCAL_CLOUDFLARED)) return LOCAL_CLOUDFLARED;
  return null;
}

function downloadFile(url, dest) {
  return new Promise((resolve, reject) => {
    httpsGet(url, (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        downloadFile(res.headers.location, dest).then(resolve, reject);
        return;
      }
      if (res.statusCode !== 200) {
        reject(new Error(`İndirme hatası: HTTP ${res.statusCode}`));
        return;
      }
      const file = createWriteStream(dest);
      res.pipe(file);
      file.on('finish', () => file.close(() => resolve()));
      file.on('error', reject);
    }).on('error', reject);
  });
}

async function ensureCloudflared() {
  const found = findCloudflared();
  if (found) return found;

  if (!IS_WIN) {
    throw new Error('Lütfen cloudflared kurun (brew install cloudflared veya apt install cloudflared).');
  }

  mkdirSync(BIN_DIR, { recursive: true });
  console.log('⬇️  Cloudflare Tunnel (cloudflared.exe) indiriliyor (tek seferlik, hesap gerektirmez)...');
  const url = 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe';
  await downloadFile(url, LOCAL_CLOUDFLARED);
  console.log('✅ cloudflared hazır.');
  return LOCAL_CLOUDFLARED;
}

async function main() {
  // 1. Önce güncel TypeScript kontrolü ve Vite prodüksiyon bundle derlemesini al (Windows Node 24+ EINVAL yok)
  const tscBin = path.join(PROJECT_ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
  const typecheck = spawnSync(process.execPath, [tscBin, '--noEmit'], {
    cwd: PROJECT_ROOT,
    stdio: 'inherit',
  });
  if (typecheck.status !== 0) {
    console.error('❌ TypeScript kontrolü başarısız:', typecheck.error?.message || `exit ${typecheck.status}`);
    process.exit(typecheck.status || 1);
  }

  const bundleScript = path.join(PROJECT_ROOT, 'scripts', 'build_bundle.mjs');
  const bundleBuild = spawnSync(process.execPath, [bundleScript], {
    cwd: PROJECT_ROOT,
    stdio: 'inherit',
  });
  if (bundleBuild.status !== 0) {
    console.error('❌ Prodüksiyon bundle derlemesi başarısız:', bundleBuild.error?.message || `exit ${bundleBuild.status}`);
    process.exit(bundleBuild.status || 1);
  }

  const cloudflaredBin = await ensureCloudflared();

  // 2. Yerel sunucuyu başlat (zaten açıksa /healthz kontrolüyle mevcut sunucuyu kullan)
  let serverProc = null;
  let alreadyRunning = false;
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/healthz`);
    alreadyRunning = r.ok;
  } catch {
    alreadyRunning = false;
  }

  if (!alreadyRunning) {
    serverProc = spawn(process.execPath, ['server/index.ts'], {
      cwd: PROJECT_ROOT,
      env: { ...process.env, PORT: String(PORT), HOST: '0.0.0.0' },
      stdio: 'inherit',
    });
    await new Promise((r) => setTimeout(r, 900));
  } else {
    console.log(`ℹ️  Yerel sunucu zaten :${PORT} portunda çalışıyor, ona bağlanılıyor.`);
  }

  // 3. Anlık HTTPS + WSS Cloudflare Tünelini aç
  // --protocol http2: Üniversite/kurumsal ağlarda UDP/7844 (QUIC) engelli olsa bile TCP/443 üzerinden sorunsuz bağlanır!
  console.log('🌐 Herkese açık HTTPS + WebSocket linki oluşturuluyor (HTTP/2)...');
  const tunnel = spawn(
    cloudflaredBin,
    ['tunnel', '--protocol', 'http2', '--url', `http://127.0.0.1:${PORT}`],
    {
      cwd: PROJECT_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );

  let printed = false;
  const onChunk = (chunk) => {
    const text = chunk.toString();
    const match = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
    if (match && !printed) {
      printed = true;
      const publicUrl = match[0];
      console.log('\n==============================================================');
      console.log(`🚗 CHILL DRIVE CANLI PAYLAŞIM LİNKİ HAZIR!`);
      console.log(`🔗 ${publicUrl}`);
      console.log('--------------------------------------------------------------');
      console.log('1) Bu linki tarayıcında aç -> ÇOK OYUNCULU -> YOLCULUĞU BAŞLAT');
      console.log('2) Ekrandaki "LİNKİ KOPYALA" butonuna bas ve 3 arkadaşına at!');
      console.log('3) Arkadaşların linke tıklayıp boş koltuğu seçerek anında biner.');
      console.log('==============================================================\n');
    }
  };

  tunnel.stdout.on('data', onChunk);
  tunnel.stderr.on('data', onChunk);

  const cleanup = () => {
    tunnel.kill();
    if (serverProc) serverProc.kill();
    process.exit(0);
  };
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
}

main().catch((err) => {
  console.error('❌ Paylaşım tüneli başlatılamadı:', err.message);
  process.exit(1);
});
