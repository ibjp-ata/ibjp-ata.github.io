import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(__dirname, 'prontos-youtube');
fs.mkdirSync(OUT, { recursive: true });

const CHROME = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
].find(p => p && fs.existsSync(p));

const dataUri = (p, mime = 'image/png') => `data:${mime};base64,${fs.readFileSync(p).toString('base64')}`;
const logoUri = dataUri(path.join(ROOT, 'site', 'assets', 'logo-claro.png'), 'image/png');
const photoPath = 'D:\\Projetos 2026 Antigravity\\studio-voz-fundador\\identidade\\founder_photo.jpg';
const photoUri = fs.existsSync(photoPath) ? dataUri(photoPath, 'image/jpeg') : '';

const mob1Uri = dataUri(path.join(ROOT, 'site', 'manual', 'img', '01_membro_mob_login.png'));
const mob2Uri = dataUri(path.join(ROOT, 'site', 'manual', 'img', '02_membro_mob_presenca_voto.png'));
const govFluxoUri = dataUri(path.join(ROOT, 'site', 'manual', 'img', '16_v13_govbr_fluxo_2_assinaturas.png'));
const ataTravUri = dataUri(path.join(ROOT, 'site', 'manual', 'img', '17_v13_ata_travada_govbr.png'));

function buildVerticalThumb({ badge, titleTop, titleHi, pills, bodyHtml }) {
  return `<!doctype html><html><head><meta charset="utf-8">
  <link href="https://fonts.googleapis.com/css2?family=Poppins:wght@600;700;800;900&display=swap" rel="stylesheet">
  <style>
    *{box-sizing:border-box;margin:0;padding:0}
    body{width:1080px;height:1920px;overflow:hidden;font-family:'Poppins',sans-serif;
      background:
        radial-gradient(760px 620px at 85% 12%, rgba(223,90,43,.45), transparent 62%),
        radial-gradient(640px 540px at 15% 88%, rgba(251,191,36,.20), transparent 60%),
        linear-gradient(155deg, #2A0706 0%, #6D1411 52%, #1A0505 100%);
      color:#fff;display:flex;flex-direction:column;justify-content:space-between;padding:74px 62px;}
    .top{display:flex;align-items:center;gap:20px}
    .logo-box{width:92px;height:92px;background:#fff;border-radius:22px;padding:8px;display:grid;place-items:center;box-shadow:0 12px 30px rgba(0,0,0,.38);flex:none}
    .logo-box img{width:100%;height:100%;object-fit:contain}
    .badge{display:inline-flex;align-items:center;background:rgba(251,191,36,.18);border:2.5px solid #FBBF24;color:#FEF08A;padding:10px 24px;border-radius:999px;font-size:24px;font-weight:800;letter-spacing:.04em;text-transform:uppercase}
    .hero{margin-top:26px}
    h1{font-size:86px;font-weight:900;line-height:1.05;letter-spacing:-.02em;text-shadow:0 8px 24px rgba(0,0,0,.45)}
    h1 .hi{color:#FBBF24;display:block;margin-top:6px}
    .pills{display:flex;flex-wrap:wrap;gap:14px;margin-top:26px}
    .pill{background:rgba(255,255,255,.14);border:2px solid rgba(255,255,255,.3);border-radius:16px;padding:12px 22px;font-size:26px;font-weight:700}
    .mid{flex:1;display:flex;align-items:center;justify-content:center;position:relative;margin:28px 0}
    .phones{display:flex;gap:28px;align-items:center;justify-content:center}
    .phone{width:430px;background:#0F172A;border-radius:42px;padding:13px;border:4px solid #475569;box-shadow:0 28px 60px rgba(0,0,0,.55)}
    .phone img{display:block;width:100%;border-radius:30px}
    .phone.p1{transform:rotate(-3deg) translateY(-18px)}
    .phone.p2{transform:rotate(2.6deg) translateY(22px)}
    .stack{width:100%;display:flex;flex-direction:column;gap:26px;align-items:center}
    .card-img{width:95%;border-radius:26px;overflow:hidden;border:4px solid rgba(255,255,255,.35);box-shadow:0 26px 56px rgba(0,0,0,.55);background:#fff}
    .card-img.green{border-color:#4ADE80;width:92%}
    .card-img img{display:block;width:100%;height:auto}
    .foot{display:flex;align-items:center;gap:22px;padding-top:16px;border-top:2px solid rgba(255,255,255,.18)}
    .avatar{width:108px;height:108px;border-radius:50%;overflow:hidden;border:4px solid #FBBF24;box-shadow:0 10px 26px rgba(0,0,0,.45);flex:none}
    .avatar img{width:100%;height:100%;object-fit:cover;object-position:center top}
    .author b{display:block;font-size:32px;font-weight:800}
    .author span{font-size:23px;color:#FDE68A;font-weight:600}
  </style></head><body>
    <div>
      <div class="top">
        <div class="logo-box"><img src="${logoUri}"></div>
        <div class="badge">${badge}</div>
      </div>
      <div class="hero">
        <h1>${titleTop}<span class="hi">${titleHi}</span></h1>
        <div class="pills">${pills.map(p => `<span class="pill">${p}</span>`).join('')}</div>
      </div>
    </div>
    <div class="mid">${bodyHtml}</div>
    <div class="foot">
      ${photoUri ? `<div class="avatar"><img src="${photoUri}"></div>` : ''}
      <div class="author">
        <b>Pr. Rogerinho Ramos</b>
        <span>Igreja Batista no Jardim Paulista · R$ 0/mês</span>
      </div>
    </div>
  </body></html>`;
}

const covers = [
  {
    file: '03_capa_membro_celular_9x16.png',
    html: buildVerticalThumb({
      badge: 'Tutorial Celular · 1 Min',
      titleTop: 'COMO VOTAR',
      titleHi: 'PELO CELULAR',
      pills: ['📷 Só QR Code', '✅ Sem App', '🔒 Sigilo Total'],
      bodyHtml: `<div class="phones"><div class="phone p1"><img src="${mob1Uri}"></div><div class="phone p2"><img src="${mob2Uri}"></div></div>`
    })
  },
  {
    file: '05_capa_assinatura_govbr_celular_9x16.png',
    html: buildVerticalThumb({
      badge: 'Guia Celular · Gov.br',
      titleTop: 'ASSINAR ATA',
      titleHi: 'RENOMEAR PODE!',
      pills: ['✍️ Mesmo PDF', '✅ Nome Livre', '🔒 Trava & Backup'],
      bodyHtml: `<div class="stack"><div class="card-img"><img src="${govFluxoUri}"></div><div class="card-img green"><img src="${ataTravUri}"></div></div>`
    })
  }
];

async function main() {
  const port = 9367;
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-capas-9x16-'));
  const proc = spawn(CHROME, [
    '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${userDir}`,
    '--no-first-run', '--disable-gpu', '--hide-scrollbars', '--window-size=1080,1920', 'about:blank'
  ], { stdio: 'ignore' });
  try {
    let wsUrl = '';
    for (let i = 0; i < 40; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/json/list`);
        const list = await r.json();
        const t = list.find(x => x.type === 'page') || list[0];
        if (t?.webSocketDebuggerUrl) { wsUrl = t.webSocketDebuggerUrl; break; }
      } catch {}
      await new Promise(r => setTimeout(r, 200));
    }
    const ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let id = 0;
    const pending = new Map();
    ws.onmessage = ev => {
      const m = JSON.parse(ev.data.toString());
      if (m.id && pending.has(m.id)) {
        const { res, rej } = pending.get(m.id);
        pending.delete(m.id);
        m.error ? rej(new Error(m.error.message)) : res(m.result);
      }
    };
    const send = (method, params = {}) => new Promise((res, rej) => {
      const cid = ++id;
      pending.set(cid, { res, rej });
      ws.send(JSON.stringify({ id: cid, method, params }));
    });
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1080, height: 1920, deviceScaleFactor: 1, mobile: false });
    const frameId = (await send('Page.getFrameTree')).frameTree.frame.id;
    for (const c of covers) {
      await send('Page.setDocumentContent', { frameId, html: c.html });
      await new Promise(r => setTimeout(r, 900));
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      const outPath = path.join(OUT, c.file);
      fs.writeFileSync(outPath, Buffer.from(data, 'base64'));
      console.log('✓', c.file, Math.round(fs.statSync(outPath).size / 1024), 'KB');
    }
    ws.close();
  } finally {
    try { proc.kill(); } catch {}
    try { fs.rmSync(userDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch(e => { console.error(e); process.exit(1); });
