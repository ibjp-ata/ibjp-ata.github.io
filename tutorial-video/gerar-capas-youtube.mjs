import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(__dirname, 'capas');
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

const telaoUri = dataUri(path.join(ROOT, 'site', 'manual', 'img', '04_membro_pc_telao.png'));
const ataUri = dataUri(path.join(ROOT, 'site', 'manual', 'img', '11_sec_ata_timbrada_sha256.png'));
const finUri = dataUri(path.join(ROOT, 'site', 'manual', 'img', '09_sec_financeiro_pdf.png'));
const mob1Uri = dataUri(path.join(ROOT, 'site', 'manual', 'img', '01_membro_mob_login.png'));
const mob2Uri = dataUri(path.join(ROOT, 'site', 'manual', 'img', '02_membro_mob_presenca_voto.png'));
const govFluxoUri = dataUri(path.join(ROOT, 'site', 'manual', 'img', '16_v13_govbr_fluxo_2_assinaturas.png'));
const emailBkUri = dataUri(path.join(ROOT, 'site', 'manual', 'img', '18_v13_email_backup_drive.png'));
const ataTravUri = dataUri(path.join(ROOT, 'site', 'manual', 'img', '17_v13_ata_travada_govbr.png'));
const asmPautasUri = dataUri(path.join(ROOT, 'site', 'manual', 'img', '08_sec_assembleia_pautas.png'));
const ritoUri = dataUri(path.join(ROOT, 'site', 'manual', 'img', '10_sec_rito_batista.png'));

function buildThumbHtml({ badge, titleTop, titleHi, bullets, rightHtml }) {
  return `<!doctype html><html><head><meta charset="utf-8">
  <link href="https://fonts.googleapis.com/css2?family=Poppins:wght@600;700;800;900&display=swap" rel="stylesheet">
  <style>
    *{box-sizing:border-box;margin:0;padding:0}
    body{width:1280px;height:720px;overflow:hidden;font-family:'Poppins',sans-serif;
      background:
        radial-gradient(650px 520px at 88% 15%, rgba(223,90,43,.45), transparent 62%),
        radial-gradient(500px 400px at 8% 92%, rgba(251,191,36,.18), transparent 60%),
        linear-gradient(135deg, #2A0706 0%, #6D1411 52%, #1A0505 100%);
      color:#fff;display:flex;align-items:stretch;padding:42px 46px;gap:34px;position:relative;}
    .left{flex:0 0 570px;display:flex;flex-direction:column;justify-content:space-between;z-index:2;}
    .brand-row{display:flex;align-items:center;gap:14px;}
    .logo-box{width:64px;height:64px;background:#fff;border-radius:16px;padding:6px;display:grid;place-items:center;box-shadow:0 8px 22px rgba(0,0,0,.35);}
    .logo-box img{width:100%;height:100%;object-fit:contain;}
    .badge{display:inline-flex;align-items:center;gap:8px;background:rgba(251,191,36,.18);border:2px solid #FBBF24;color:#FEF08A;padding:7px 16px;border-radius:999px;font-size:16px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;}
    h1{font-size:54px;font-weight:900;line-height:1.06;letter-spacing:-.02em;text-shadow:0 6px 20px rgba(0,0,0,.45);}
    h1 .hi{color:#FBBF24;display:block;margin-top:4px;}
    .pills{display:flex;flex-wrap:wrap;gap:10px;margin-top:16px;}
    .pill{background:rgba(255,255,255,.13);border:1.5px solid rgba(255,255,255,.28);border-radius:12px;padding:8px 14px;font-size:17px;font-weight:700;backdrop-filter:blur(6px);}
    .foot{display:flex;align-items:center;gap:14px;margin-top:12px;}
    .avatar{width:76px;height:76px;border-radius:50%;overflow:hidden;border:3.5px solid #FBBF24;box-shadow:0 8px 22px rgba(0,0,0,.45);flex:none;}
    .avatar img{width:100%;height:100%;object-fit:cover;object-position:center top;}
    .author b{display:block;font-size:20px;font-weight:800;color:#fff;}
    .author span{font-size:15px;color:#FDE68A;font-weight:600;}
    .right{flex:1;display:flex;align-items:center;justify-content:center;position:relative;z-index:2;}
    .screen{width:100%;border-radius:20px;overflow:hidden;border:3px solid rgba(255,255,255,.32);box-shadow:0 24px 54px rgba(0,0,0,.55);background:#fff;transform:rotate(-1.2deg);}
    .screen img{display:block;width:100%;height:auto;}
    .screen-float{position:absolute;bottom:14px;left:-28px;width:72%;border-radius:16px;overflow:hidden;border:3px solid #4ADE80;box-shadow:0 18px 42px rgba(0,0,0,.6);background:#fff;transform:rotate(1.6deg);}
    .screen-float img{display:block;width:100%;height:auto;}
    .phones{display:flex;gap:22px;align-items:center;justify-content:center;}
    .phone{width:255px;background:#0F172A;border-radius:30px;padding:9px;border:3px solid #475569;box-shadow:0 22px 48px rgba(0,0,0,.55);}
    .phone img{display:block;width:100%;border-radius:22px;}
    .phone.p1{transform:rotate(-3deg) translateY(-10px);}
    .phone.p2{transform:rotate(2.5deg) translateY(14px);}
  </style></head><body>
    <div class="left">
      <div class="brand-row">
        <div class="logo-box"><img src="${logoUri}"></div>
        <div class="badge">${badge}</div>
      </div>
      <div>
        <h1>${titleTop}<span class="hi">${titleHi}</span></h1>
        <div class="pills">${bullets.map(b => `<span class="pill">${b}</span>`).join('')}</div>
      </div>
      <div class="foot">
        ${photoUri ? `<div class="avatar"><img src="${photoUri}"></div>` : ''}
        <div class="author">
          <b>Pr. Rogerinho Ramos</b>
          <span>Igreja Batista no Jardim Paulista · R$ 0/mês</span>
        </div>
      </div>
    </div>
    <div class="right">${rightHtml}</div>
  </body></html>`;
}

const covers = [
  {
    file: 'capa_01_apresentacao_sistema.png',
    html: buildThumbHtml({
      badge: 'Sistema Completo · Custo Zero',
      titleTop: 'ASSEMBLEIAS & ATAS',
      titleHi: 'DIGITAIS IBJP',
      bullets: ['📺 Telão 16:9 + QR', '🔒 Voto Secreto', '📄 PDF SHA-256'],
      rightHtml: `<div class="screen"><img src="${telaoUri}"></div>`
    })
  },
  {
    file: 'capa_02_treinamento_secretaria.png',
    html: buildThumbHtml({
      badge: 'Treinamento Secretaria',
      titleTop: 'PASSO A PASSO',
      titleHi: 'ATA + TESOURARIA',
      bullets: ['📊 PDF 1-Clique', '🏛️ Papel Timbrado', '📲 Apreciação Zap'],
      rightHtml: `<div class="screen" style="transform:rotate(1.4deg) translateY(-28px)"><img src="${ataUri}"></div><div class="screen-float"><img src="${finUri}"></div>`
    })
  },
  {
    file: 'capa_03_membro_celular.png',
    html: buildThumbHtml({
      badge: 'Tutorial Celular · 1 Min',
      titleTop: 'COMO VOTAR',
      titleHi: 'PELO CELULAR',
      bullets: ['📷 Só QR Code', '✅ Sem Baixar App', '🔒 Sigilo Total'],
      rightHtml: `<div class="phones"><div class="phone p1"><img src="${mob1Uri}"></div><div class="phone p2"><img src="${mob2Uri}"></div></div>`
    })
  },
  {
    file: '04_capa_assinatura_govbr_pc.png',
    html: buildThumbHtml({
      badge: 'Assinatura Gov.br · R$ 0/mês',
      titleTop: 'ASSINAR ATA',
      titleHi: 'NO GOV.BR + BACKUP',
      bullets: ['✍️ 2 Assinaturas', '🔒 Trava Imutável', '📧 Backup Drive'],
      rightHtml: `<div class="screen" style="transform:rotate(1.2deg) translateY(-24px)"><img src="${govFluxoUri}"></div><div class="screen-float"><img src="${emailBkUri}"></div>`
    })
  },
  {
    file: '05_capa_assinatura_govbr_celular.png',
    html: buildThumbHtml({
      badge: 'Guia Celular · 1m18s',
      titleTop: 'GOV.BR FÁCIL',
      titleHi: 'RENOMEAR PODE!',
      bullets: ['✍️ Mesmo PDF', '✅ Nome Livre', '🔒 Trava & Backup'],
      rightHtml: `<div class="screen" style="transform:rotate(-1.2deg) translateY(-20px)"><img src="${ataTravUri}"></div><div class="screen-float"><img src="${govFluxoUri}"></div>`
    })
  },
  {
    file: '06_capa_dinamica_ao_vivo_secretaria.png',
    html: buildThumbHtml({
      badge: 'Colinha Ao Vivo · 1m42s',
      titleTop: 'DINÂMICA',
      titleHi: 'NA MESA DA ATA',
      bullets: ['📝 Só 3 Linhas', '🧪 Modo Teste', '🏠 Finaliza em Casa'],
      rightHtml: `<div class="screen" style="transform:rotate(1.3deg) translateY(-24px)"><img src="${asmPautasUri}"></div><div class="screen-float"><img src="${ritoUri}"></div>`
    })
  }
];

async function main() {
  const port = 9365;
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-capas-'));
  const proc = spawn(CHROME, [
    '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${userDir}`,
    '--no-first-run', '--disable-gpu', '--hide-scrollbars', '--window-size=1280,720', 'about:blank'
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
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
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
