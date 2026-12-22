#!/usr/bin/env node
/**
 * MOTOR GENÉRICO DE VÍDEO INTERATIVO — ESTÚDIO VOZ DO FUNDADOR
 *
 * 100% independente de projeto. Gera vídeos tutoriais/apresentações profissionais
 * em modo DESKTOP/PC (16:9 · 1920x1080) ou CELULAR/MOBILE (9:16 · 1080x1920)
 * gravando páginas reais ao vivo (cursor animado + clique + digitação real),
 * com Voz Clonada Padrão Ouro (Gemini TTS + atempo=1.08 + cache audioHash),
 * Webcam PiP + ondas sonoras FFmpeg showwaves, tarjas sincronizadas e suporte
 * opcional a Intro/Outro em vídeo real ou gerado por IA (.mp4).
 *
 * Uso:
 *   node --use-system-ca templates/motor-video-interativo.mjs exemplos/roteiro-exemplo.json
 *   node --use-system-ca templates/motor-video-interativo.mjs meu-roteiro.json --mode=mobile
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const STUDIO_ROOT = 'D:\\Projetos 2026 Antigravity\\studio-voz-fundador';
const ID_DIR = path.join(STUDIO_ROOT, 'identidade');

const FOUNDER_VOICE_STYLE =
  'warm, calm, natural, didactic Brazilian Portuguese founder speaking directly and clearly, friendly conversational rhythm, steady natural pace';

const CHROME = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium'
].find((p) => p && fs.existsSync(p));

const FFMPEG = [process.env.FFMPEG_PATH, 'D:\\ffmpeg\\bin\\ffmpeg.exe', 'C:\\ffmpeg\\bin\\ffmpeg.exe', 'ffmpeg'].find(
  (p) => p && (p === 'ffmpeg' || fs.existsSync(p))
);
const FFPROBE = [process.env.FFPROBE_PATH, 'D:\\ffmpeg\\bin\\ffprobe.exe', 'C:\\ffmpeg\\bin\\ffprobe.exe', 'ffprobe'].find(
  (p) => p && (p === 'ffprobe' || fs.existsSync(p))
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function loadEnv(configDir) {
  const map = { ...process.env };
  for (const dir of [STUDIO_ROOT, configDir].filter(Boolean)) {
    const envPath = path.join(dir, '.env');
    if (!fs.existsSync(envPath)) continue;
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/);
      if (m && !map[m[1]]) map[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
  return map;
}

function fileDataUri(filePath, mime) {
  return `data:${mime};base64,${fs.readFileSync(filePath).toString('base64')}`;
}

function getDuration(mediaPath) {
  const out = execFileSync(
    FFPROBE,
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', mediaPath],
    { encoding: 'utf8' }
  ).trim();
  return Number(out) || 0;
}

function hasAudioStream(mediaPath) {
  const out = execFileSync(
    FFPROBE,
    ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv=p=0', mediaPath],
    { encoding: 'utf8' }
  ).trim();
  return out.length > 0;
}

// ─── 1. VOZ CLONADA PADRÃO OURO (ZERO CORTES + CACHE audioHash) ───
async function synthesizeClonedVoice(apiKey, voiceId, text, outWavPath) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
        method: 'POST',
        headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'gemini-3.8-flash-tts',
          input: [
            {
              type: 'user_input',
              content: [
                {
                  type: 'text',
                  text,
                  annotations: [{ type: 'speech_metadata', style: FOUNDER_VOICE_STYLE }]
                }
              ]
            }
          ],
          response_format: { type: 'audio' },
          generation_config: { speech_config: [{ voice: voiceId }] }
        })
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error(`HTTP ${resp.status}: ${JSON.stringify(json).slice(0, 300)}`);
      let audioB64 = json.output_audio?.data || '';
      if (!audioB64 && Array.isArray(json.steps)) {
        for (const st of json.steps) {
          if (st.type === 'model_output' && Array.isArray(st.content)) {
            for (const c of st.content) if (c.type === 'audio' && c.data) audioB64 = c.data;
          }
        }
      }
      if (!audioB64 && Array.isArray(json.outputs)) {
        for (const o of json.outputs) if (o.type === 'audio' && o.data) audioB64 = o.data;
      }
      if (!audioB64) throw new Error('API não retornou áudio.');
      const rawPath = outWavPath.replace(/\.wav$/i, '.raw.wav');
      fs.writeFileSync(rawPath, Buffer.from(audioB64, 'base64'));
      // Pós-processamento Opção 4 aprovada: 1.05x suave + EQ quente + loudnorm uniforme (preserva 100% o timbre!)
      execFileSync(
        FFMPEG,
        [
          '-y', '-i', rawPath,
          '-af', 'highpass=f=70,equalizer=f=150:t=q:w=1.0:g=1.5,atempo=1.05,loudnorm=I=-15:TP=-2.0:LRA=11',
          '-ar', '44100', '-ac', '2',
          outWavPath
        ],
        { stdio: 'pipe' }
      );
      try { fs.unlinkSync(rawPath); } catch {}
      return outWavPath;
    } catch (err) {
      if (attempt === 3) throw err;
      await sleep(2000 * attempt);
    }
  }
}

async function ensureSceneAudio(apiKey, voiceId, audioDir, key, text) {
  const hash = crypto.createHash('sha1').update(`${voiceId}|v4_opt4_105|${FOUNDER_VOICE_STYLE}|${text}`).digest('hex').slice(0, 12);
  const wavPath = path.join(audioDir, `${key}.wav`);
  const hashPath = path.join(audioDir, `${key}.hash`);
  if (fs.existsSync(wavPath) && fs.existsSync(hashPath) && fs.readFileSync(hashPath, 'utf8').trim() === hash) {
    const dur = getDuration(wavPath);
    console.log(`  ↺ Áudio ${key} reutilizado do cache (${dur.toFixed(2)}s · R$ 0)`);
    return { wavPath, dur };
  }
  console.log(`  ▸ Gerando voz clonada ${key}...`);
  await synthesizeClonedVoice(apiKey, voiceId, text, wavPath);
  fs.writeFileSync(hashPath, hash, 'utf8');
  const dur = getDuration(wavPath);
  console.log(`  ✓ Áudio ${key} pronto (${dur.toFixed(2)}s)`);
  return { wavPath, dur };
}

// ─── 2. NORMALIZADOR DE INTRO / OUTRO EM VÍDEO REAL OU GERADO POR IA (.MP4) ───
function normalizeExternalClip(inputMp4, width, height, outMp4) {
  const withAudio = hasAudioStream(inputMp4);
  const scaleFilter = `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},fps=30,format=yuv420p`;
  const args = ['-y', '-i', inputMp4];
  if (!withAudio) {
    const dur = getDuration(inputMp4) || 5;
    args.push('-f', 'lavfi', '-t', dur.toFixed(3), '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100');
    args.push('-vf', scaleFilter, '-map', '0:v:0', '-map', '1:a:0');
  } else {
    args.push('-vf', scaleFilter, '-af', 'loudnorm=I=-15:TP=-1.5:LRA=9');
  }
  args.push(
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '192k', '-ar', '44100', '-ac', '2',
    '-movflags', '+faststart', outMp4
  );
  execFileSync(FFMPEG, args, { stdio: 'pipe' });
  return { path: outMp4, dur: getDuration(outMp4) };
}

// ─── 3. CLIENTE CHROME CDP (GRAVAÇÃO AO VIVO PC & CELULAR) ───
class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve);
      this.ws.addEventListener('error', reject);
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data.toString());
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }
  async send(method, params = {}) {
    await this.ready;
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async evalJs(expression) {
    const res = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (res?.exceptionDetails) throw new Error(`JS error: ${JSON.stringify(res.exceptionDetails)}`);
    return res?.result?.value;
  }
  async renderTransparentPng(html, width, height, outPath) {
    await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await this.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
    await this.send('Page.setDocumentContent', { frameId: (await this.send('Page.getFrameTree')).frameTree.frame.id, html });
    await sleep(140);
    const shot = await this.send('Page.captureScreenshot', { format: 'png', omitBackground: true });
    fs.writeFileSync(outPath, Buffer.from(shot.data, 'base64'));
    await this.send('Emulation.setDefaultBackgroundColorOverride', {});
  }
  close() { try { this.ws.close(); } catch {} }
}

const CURSOR_HELPER_JS = `(() => {
  if (!document.body) return false;
  if (!document.getElementById('svf-cursor')) {
    const st = document.createElement('style');
    st.textContent = \`
      #svf-cursor { position:fixed; left:180px; top:240px; width:30px; height:30px; z-index:999999; pointer-events:none; transform:translate(-4px,-4px); filter:drop-shadow(0 4px 10px rgba(0,0,0,0.72)); }
      #svf-ripple { position:fixed; width:46px; height:46px; border-radius:50%; border:4px solid #38bdf8; background:rgba(56,189,248,0.26); z-index:999998; pointer-events:none; opacity:0; transform:translate(-50%,-50%) scale(0.5); }
      .svf-glow { box-shadow: 0 0 0 3px #38bdf8, 0 0 22px rgba(56,189,248,0.48) !important; border-color:#38bdf8 !important; }
    \`;
    document.head.appendChild(st);
    const cur = document.createElement('div');
    cur.id = 'svf-cursor';
    cur.innerHTML = '<svg viewBox="0 0 28 28" width="30" height="30"><path d="M4 2 L24 14 L15 16 L19 25 L15 27 L11 18 L4 23 Z" fill="#fbbf24" stroke="#020617" stroke-width="2.2" stroke-linejoin="round"/></svg>';
    document.body.appendChild(cur);
    const rip = document.createElement('div');
    rip.id = 'svf-ripple';
    document.body.appendChild(rip);
  }
  window.__svf = {
    move(x, y) { const c = document.getElementById('svf-cursor'); if (c) { c.style.left = x + 'px'; c.style.top = y + 'px'; } },
    ripple(x, y, s, o) { const r = document.getElementById('svf-ripple'); if (r) { r.style.left = x + 'px'; r.style.top = y + 'px'; r.style.opacity = String(o); r.style.transform = 'translate(-50%,-50%) scale(' + s + ')'; } },
    clearGlow() { document.querySelectorAll('.svf-glow').forEach((e) => e.classList.remove('svf-glow')); },
    setInput(el, val) {
      if (!el) return;
      const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(el, val); else el.value = val;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    },
    findByLabel(needle) {
      for (const lb of Array.from(document.querySelectorAll('label'))) {
        if ((lb.textContent || '').toLowerCase().includes(needle.toLowerCase())) {
          const inp = lb.parentElement?.querySelector('input,textarea,select') || lb.closest('div')?.parentElement?.querySelector('input,textarea,select');
          if (inp) return inp;
        }
      }
      return null;
    },
    findByText(needle) {
      return Array.from(document.querySelectorAll('button,a,[role="button"]')).find((b) => (b.textContent || '').toLowerCase().includes(needle.toLowerCase()) && b.offsetParent !== null) || null;
    },
    hide(selectors = []) {
      for (const sel of selectors) {
        try { document.querySelectorAll(sel).forEach((el) => { el.style.display = 'none'; }); } catch {}
      }
    }
  };
  return true;
})()`;

async function launchChrome(port) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'svf-chrome-'));
  const proc = spawn(
    CHROME,
    ['--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars', `--remote-debugging-port=${port}`, `--user-data-dir=${userDataDir}`, 'about:blank'],
    { stdio: 'ignore' }
  );
  const start = Date.now();
  while (Date.now() - start < 20000) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (res.ok) {
        const tabs = await res.json();
        const page = tabs.find((t) => t.type === 'page');
        if (page?.webSocketDebuggerUrl) {
          const cdp = new CdpClient(page.webSocketDebuggerUrl);
          await cdp.send('Page.enable');
          await cdp.send('Runtime.enable');
          return { proc, cdp, userDataDir };
        }
      }
    } catch {}
    await sleep(250);
  }
  throw new Error('Timeout abrindo Chrome CDP.');
}

async function captureActionFrames(cdp, actions, hideSelectors, framesDir, viewport) {
  fs.rmSync(framesDir, { recursive: true, force: true });
  fs.mkdirSync(framesDir, { recursive: true });
  let frameIdx = 0;
  let cx = Math.round(viewport.width * 0.5);
  let cy = Math.round(viewport.height * 0.45);

  const snap = async (repeat = 1) => {
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    const buf = Buffer.from(shot.data, 'base64');
    for (let i = 0; i < repeat; i += 1) {
      fs.writeFileSync(path.join(framesDir, `f_${String(frameIdx++).padStart(4, '0')}.png`), buf);
    }
  };

  const moveTo = async (tx, ty, steps = 5) => {
    for (let i = 1; i <= steps; i += 1) {
      const t = i / steps;
      const nx = cx + (tx - cx) * t;
      const ny = cy + (ty - cy) * t;
      await cdp.evalJs(`window.__svf.move(${nx.toFixed(1)}, ${ny.toFixed(1)})`);
      await snap(1);
    }
    cx = tx; cy = ty;
  };

  const clickRipple = async () => {
    await cdp.evalJs(`window.__svf.ripple(${cx.toFixed(1)}, ${cy.toFixed(1)}, 0.85, 0.95)`);
    await snap(1);
    await cdp.evalJs(`window.__svf.ripple(${cx.toFixed(1)}, ${cy.toFixed(1)}, 1.45, 0)`);
    await snap(1);
  };

  const startsWithGoto = Array.isArray(actions) && actions.length > 0 && actions[0].type === 'goto';
  if (!startsWithGoto) {
    await cdp.evalJs(CURSOR_HELPER_JS);
    if (hideSelectors?.length) await cdp.evalJs(`window.__svf && window.__svf.hide(${JSON.stringify(hideSelectors)})`);
    await snap(3);
  }

  for (const act of actions || []) {
    if (act.type === 'goto') {
      await cdp.send('Page.navigate', { url: act.url });
      await sleep(act.waitMs || 1800);
      for (let t = 0; t < 20; t += 1) {
        const ok = await cdp.evalJs(CURSOR_HELPER_JS);
        if (ok) break;
        await sleep(300);
      }
      if (hideSelectors?.length) await cdp.evalJs(`window.__svf && window.__svf.hide(${JSON.stringify(hideSelectors)})`);
      await snap(3);
    } else if (act.type === 'wait') {
      await sleep(act.ms || 600);
      await snap(act.frames || 4);
    } else if (act.type === 'scroll') {
      const steps = act.steps || 5;
      const startY = await cdp.evalJs('window.scrollY');
      const targetY = act.y ?? startY + (act.deltaY || 320);
      for (let i = 1; i <= steps; i += 1) {
        const y = Math.round(startY + (targetY - startY) * (i / steps));
        await cdp.evalJs(`window.scrollTo(0, ${y})`);
        await sleep(50);
        await snap(1);
      }
      await snap(2);
    } else if (act.type === 'clickText' || act.type === 'clickSelector') {
      const rect = await cdp.evalJs(`(() => {
        const el = ${act.type === 'clickText' ? `window.__svf.findByText(${JSON.stringify(act.text)})` : `document.querySelector(${JSON.stringify(act.selector)})`};
        if (!el) return null;
        el.scrollIntoView({ behavior: 'instant', block: 'center' });
        el.classList.add('svf-glow');
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()`);
      if (rect) {
        await moveTo(rect.x, rect.y, 5);
        await clickRipple();
        await cdp.evalJs(`(() => {
          const el = ${act.type === 'clickText' ? `window.__svf.findByText(${JSON.stringify(act.text)})` : `document.querySelector(${JSON.stringify(act.selector)})`};
          el?.click();
          window.__svf.clearGlow();
        })()`);
        await sleep(act.waitMs || 450);
        await snap(act.holdFrames || 5);
      }
    } else if (act.type === 'typeByLabel' || act.type === 'typeSelector') {
      const findExpr = act.type === 'typeByLabel'
        ? `window.__svf.findByLabel(${JSON.stringify(act.label)})`
        : `document.querySelector(${JSON.stringify(act.selector)})`;
      const rect = await cdp.evalJs(`(() => {
        const el = ${findExpr};
        if (!el) return null;
        el.scrollIntoView({ behavior: 'instant', block: 'center' });
        el.classList.add('svf-glow');
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()`);
      if (rect) {
        await moveTo(rect.x, rect.y, 4);
        await clickRipple();
        const text = String(act.value || '');
        for (let i = 1; i <= text.length; i += 1) {
          await cdp.evalJs(`window.__svf.setInput(${findExpr}, ${JSON.stringify(text.slice(0, i))})`);
          await sleep(45);
          await snap(1);
        }
        await cdp.evalJs('window.__svf.clearGlow()');
        await snap(3);
      }
    } else if (act.type === 'dragDrop') {
      const info = await cdp.evalJs(`(() => {
        const src = document.querySelector(${JSON.stringify(act.sourceSelector)});
        const dst = document.querySelector(${JSON.stringify(act.targetSelector)});
        if (!src || !dst) return null;
        src.scrollIntoView({ behavior: 'instant', block: 'center' });
        const sr = src.getBoundingClientRect();
        const dr = dst.getBoundingClientRect();
        return {
          sx: sr.left + sr.width / 2, sy: sr.top + sr.height / 2,
          dx: dr.left + dr.width / 2, dy: dr.top + Math.min(48, dr.height / 2),
          html: src.outerHTML, w: sr.width
        };
      })()`);
      if (info) {
        await moveTo(info.sx, info.sy, 5);
        await clickRipple();
        await cdp.evalJs(`(() => {
          const src = document.querySelector(${JSON.stringify(act.sourceSelector)});
          if (!src) return;
          src.style.opacity = '0.35';
          const dt = new DataTransfer();
          try { dt.setData('text/plain', src.dataset.editEv || ''); } catch {}
          window.__svfDragDT = dt;
          src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
          let g = document.getElementById('svf-drag-ghost');
          if (g) g.remove();
          g = document.createElement('div');
          g.id = 'svf-drag-ghost';
          g.style.cssText = 'position:fixed;z-index:999990;pointer-events:none;width:' + Math.max(130, ${info.w}) + 'px;transform:translate(-50%,-50%) scale(1.06);box-shadow:0 14px 32px rgba(0,0,0,0.42);border-radius:8px;opacity:0.96;';
          g.innerHTML = ${JSON.stringify(info.html)};
          g.style.left = '${info.sx.toFixed(1)}px';
          g.style.top = '${info.sy.toFixed(1)}px';
          document.body.appendChild(g);
        })()`);
        await snap(2);
        const steps = act.steps || 8;
        for (let i = 1; i <= steps; i += 1) {
          const t = i / steps;
          const nx = info.sx + (info.dx - info.sx) * t;
          const ny = info.sy + (info.dy - info.sy) * t;
          await cdp.evalJs(`(() => {
            window.__svf.move(${nx.toFixed(1)}, ${ny.toFixed(1)});
            const g = document.getElementById('svf-drag-ghost');
            if (g) { g.style.left = '${nx.toFixed(1)}px'; g.style.top = '${ny.toFixed(1)}px'; }
            if (${i} >= ${steps - 2}) {
              const dst = document.querySelector(${JSON.stringify(act.targetSelector)});
              if (dst) { dst.classList.add('drop-over'); dst.classList.add('svf-glow'); }
            }
          })()`);
          await snap(1);
        }
        cx = info.dx; cy = info.dy;
        await clickRipple();
        await cdp.evalJs(`(() => {
          const g = document.getElementById('svf-drag-ghost'); if (g) g.remove();
          const dst = document.querySelector(${JSON.stringify(act.targetSelector)});
          const src = document.querySelector(${JSON.stringify(act.sourceSelector)});
          if (dst) {
            dst.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: window.__svfDragDT }));
            dst.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: window.__svfDragDT }));
            dst.classList.remove('drop-over');
          }
          if (src) src.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: window.__svfDragDT }));
          window.__svf.clearGlow();
        })()`);
        await sleep(act.waitMs || 700);
        await snap(act.holdFrames || 7);
      }
    } else if (act.type === 'eval') {
      await cdp.evalJs(act.code);
      await sleep(act.waitMs || 300);
      await snap(act.holdFrames || 4);
    }
  }
  await snap(4);
  return frameIdx;
}

function framesToMp4(framesDir, frameCount, targetDur, outMp4) {
  const fps = Math.max(1.2, frameCount / Math.max(1.0, targetDur));
  execFileSync(
    FFMPEG,
    [
      '-y', '-framerate', fps.toFixed(4), '-i', path.join(framesDir, 'f_%04d.png'),
      '-vf', `tpad=stop_mode=clone:stop_duration=35,fps=30,format=yuv420p`,
      '-t', targetDur.toFixed(3),
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p',
      outMp4
    ],
    { stdio: 'pipe' }
  );
}

// ─── 4. RENDERIZADORES VISUAIS (FUNDOS PC 16:9 / CELULAR 9:16 + PiP + TARJAS) ───
function renderHtmlPng(html, width, height, outPath) {
  const htmlPath = outPath.replace(/\.png$/i, '.html');
  fs.writeFileSync(htmlPath, html, 'utf8');
  execFileSync(
    CHROME,
    ['--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars', `--window-size=${width},${height}`, `--screenshot=${outPath}`, `file:///${htmlPath.replace(/\\/g, '/')}`],
    { stdio: 'pipe' }
  );
  try { fs.unlinkSync(htmlPath); } catch {}
}

function buildSceneBgHtml({ isMobile, isCenterIntro = false, brandName, stepIdx, totalSteps, pill, titleHtml, subtitle, accent, accent2 }) {
  const W = isMobile ? 1080 : 1920;
  const H = isMobile ? 1920 : 1080;
  const bars = Array.from({ length: totalSteps }, (_, i) => `<div class="b ${i < stepIdx ? 'd' : i === stepIdx ? 'a' : ''}"></div>`).join('');
  if (isMobile) {
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
      *{box-sizing:border-box;margin:0;padding:0}
      html,body{width:${W}px;height:${H}px;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#f8fafc;background:radial-gradient(circle at 50% 44%,${accent}${isCenterIntro ? '38' : '16'},transparent ${isCenterIntro ? '48%' : '36%'}),radial-gradient(circle at 82% 10%,${accent}30,transparent 42%),radial-gradient(circle at 18% 84%,${accent2}26,transparent 46%),linear-gradient(168deg,#060a14 0%,#0b1325 52%,#060912 100%)}
      .prog{position:absolute;top:76px;left:64px;right:64px;display:flex;gap:10px}
      .b{flex:1;height:8px;border-radius:99px;background:rgba(255,255,255,.14)}.b.d{background:${accent}}.b.a{background:linear-gradient(90deg,${accent},${accent2})}
      .top{position:absolute;top:110px;left:64px;right:64px;display:flex;align-items:center;justify-content:space-between}
      .pill{padding:11px 22px;border-radius:999px;background:${accent}24;border:2px solid ${accent}88;font-size:21px;font-weight:900;color:#fff;text-transform:uppercase}
      .brand{font-size:25px;font-weight:900;color:#e2e8f0}
      .head{position:absolute;top:${isCenterIntro ? '230px' : '192px'};left:64px;right:64px;text-align:center}
      .head h1{font-size:${isCenterIntro ? '56px' : '48px'};line-height:1.1;font-weight:900}.head p{margin-top:12px;font-size:${isCenterIntro ? '30px' : '26px'};color:#cbd5e1;font-weight:700}
      .phone{position:absolute;left:198px;top:324px;width:684px;height:1216px;border-radius:48px;padding:18px;background:linear-gradient(155deg,${accent}99,#0f172a,${accent2}88);box-shadow:0 34px 90px rgba(0,0,0,.78)}
      .slot{width:648px;height:1180px;border-radius:34px;background:#020617}
    </style></head><body><div class="prog">${bars}</div><div class="top"><div class="pill">${pill}</div><div class="brand">${brandName}</div></div><div class="head"><h1>${titleHtml}</h1><p>${subtitle || ''}</p></div>${isCenterIntro ? '' : '<div class="phone"><div class="slot"></div></div>'}</body></html>`;
  }
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box;margin:0;padding:0}
    html,body{width:${W}px;height:${H}px;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#f8fafc;background:radial-gradient(circle at 50% 48%,${accent}${isCenterIntro ? '36' : '14'},transparent ${isCenterIntro ? '46%' : '34%'}),radial-gradient(circle at 86% 10%,${accent}28,transparent 42%),radial-gradient(circle at 14% 88%,${accent2}24,transparent 46%),linear-gradient(160deg,#050914 0%,#0b1326 52%,#060a14 100%)}
    .prog{position:absolute;top:16px;left:48px;right:48px;display:flex;gap:8px}
    .b{flex:1;height:6px;border-radius:99px;background:rgba(255,255,255,.14)}.b.d{background:${accent}}.b.a{background:linear-gradient(90deg,${accent},${accent2})}
    .top{position:absolute;top:32px;left:48px;right:48px;display:flex;align-items:center;justify-content:space-between;gap:18px}
    .left{display:flex;align-items:center;gap:16px}
    .pill{padding:9px 20px;border-radius:999px;background:${accent}24;border:2px solid ${accent}88;font-size:19px;font-weight:900;color:#fff;text-transform:uppercase;white-space:nowrap}
    .title{font-size:28px;font-weight:900;color:#fff}.sub{font-size:19px;font-weight:700;color:#94a3b8;margin-left:12px}
    .brand{font-size:22px;font-weight:900;color:#e2e8f0;white-space:nowrap}
    .intro-head{position:absolute;top:116px;left:120px;right:120px;text-align:center}
    .intro-head h1{font-size:52px;line-height:1.12;font-weight:900;color:#fff}.intro-head p{margin-top:10px;font-size:24px;font-weight:700;color:#cbd5e1}
    .frame{position:absolute;left:134px;top:92px;width:1652px;height:936px;border-radius:28px;padding:12px;background:linear-gradient(155deg,${accent}99,#0f172a,${accent2}88);box-shadow:0 28px 80px rgba(0,0,0,.78)}
    .slot{width:1628px;height:912px;border-radius:18px;background:#020617}
  </style></head><body><div class="prog">${bars}</div><div class="top"><div class="left"><div class="pill">${pill}</div>${isCenterIntro ? '' : `<div class="title">${titleHtml}<span class="sub">${subtitle || ''}</span></div>`}</div><div class="brand">${brandName}</div></div>${isCenterIntro ? `<div class="intro-head"><h1>${titleHtml}</h1><p>${subtitle || ''}</p></div>` : '<div class="frame"><div class="slot"></div></div>'}</body></html>`;
}

function buildPipHtml(photoUri, presenterName, accent, accent2) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box;margin:0;padding:0}
    html,body{width:276px;height:306px;background:transparent;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
    .w{width:276px;height:306px;display:flex;flex-direction:column;align-items:center;padding-top:10px}
    .r{width:214px;height:214px;border-radius:50%;padding:6px;background:linear-gradient(135deg,${accent},${accent2});box-shadow:0 14px 36px rgba(0,0,0,.74)}
    .ri{width:100%;height:100%;border-radius:50%;overflow:hidden;background:#0f172a;border:4px solid #090d16}
    .ri img{width:100%;height:100%;object-fit:cover;object-position:center 18%}
    .t{margin-top:-18px;z-index:5;width:224px;height:66px;border-radius:20px;background:rgba(10,14,24,.96);border:2px solid ${accent};display:flex;flex-direction:column;align-items:center;padding-top:7px}
    .n{display:inline-flex;align-items:center;gap:7px;font-size:16px;font-weight:900;color:#f8fafc}
    .d{width:9px;height:9px;border-radius:50%;background:${accent2}}
  </style></head><body><div class="w"><div class="r"><div class="ri"><img src="${photoUri}"></div></div><div class="t"><div class="n"><span class="d"></span>${presenterName}</div></div></div></body></html>`;
}

function buildCaptionHtml(htmlText, accent, width, height, fontSize) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box;margin:0;padding:0}
    html,body{width:${width}px;height:${height}px;background:transparent;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;display:flex;align-items:center;justify-content:center;padding:10px 14px}
    .bar{width:100%;min-height:${height - 46}px;background:rgba(10,15,28,.96);border:2.5px solid ${accent};border-radius:24px;padding:16px 26px;display:flex;align-items:center;justify-content:center;text-align:center;font-size:${fontSize}px;line-height:1.22;font-weight:900;color:#f8fafc;box-shadow:0 14px 34px rgba(0,0,0,.68)}
    .bar strong,.bar b{color:#fbbf24}
  </style></head><body><div class="bar"><div>${htmlText}</div></div></body></html>`;
}

function composeScene({ bgPng, liveMp4, liveRect, wavPath, dur, pipPng, pipPos, wavePos, waveColor, captions, capPos, W, H, outMp4 }) {
  const inputs = ['-loop', '1', '-t', dur.toFixed(3), '-i', bgPng, '-i', wavPath];
  let idx = 2;
  let liveIdx = -1;
  if (liveMp4) { inputs.push('-i', liveMp4); liveIdx = idx++; }
  let pipIdx = -1;
  if (pipPng) { inputs.push('-loop', '1', '-t', dur.toFixed(3), '-i', pipPng); pipIdx = idx++; }
  const capMeta = captions.map((c) => { inputs.push('-loop', '1', '-t', dur.toFixed(3), '-i', c.png); return { idx: idx++, c }; });

  const chains = [`[0:v]scale=${W}:${H},fps=30,format=rgba[v0]`];
  let last = 'v0';
  if (liveIdx >= 0) {
    chains.push(`[${liveIdx}:v]scale=${liveRect.w}:${liveRect.h},fps=30,format=rgba[lv]`);
    chains.push(`[${last}][lv]overlay=${liveRect.x}:${liveRect.y}:eof_action=repeat[v1]`);
    last = 'v1';
  }
  if (pipIdx >= 0) {
    chains.push(`[${last}][${pipIdx}:v]overlay=${pipPos.x}:${pipPos.y}[v2]`);
    last = 'v2';
    chains.push(`[1:a]apad=whole_dur=${dur.toFixed(3)},aformat=channel_layouts=mono,showwaves=s=188x26:mode=cline:rate=30:colors=${waveColor}:scale=sqrt,format=rgba[wv]`);
    chains.push(`[${last}][wv]overlay=${wavePos.x}:${wavePos.y}[v3]`);
    last = 'v3';
  }
  capMeta.forEach(({ idx: ci, c }, i) => {
    chains.push(`[${last}][${ci}:v]overlay=${capPos.x}:${capPos.y}:enable='between(t,${(c.s * dur).toFixed(2)},${(c.e * dur).toFixed(2)})'[vc${i}]`);
    last = `vc${i}`;
  });
  chains.push(`[${last}]format=yuv420p[vout]`);
  chains.push(`sine=frequency=110:sample_rate=44100:duration=${dur.toFixed(3)},lowpass=f=220,volume=0.016[bed]`);
  const fadeOutStart = Math.max(0.05, dur - 0.06).toFixed(3);
  chains.push(`[1:a]adelay=80|80,apad=whole_dur=${dur.toFixed(3)},afade=t=in:st=0:d=0.04,afade=t=out:st=${fadeOutStart}:d=0.06[vo]`);
  chains.push(`[vo][bed]amix=inputs=2:duration=first:dropout_transition=0,volume=1.08[aout]`);

  execFileSync(
    FFMPEG,
    ['-y', ...inputs, '-filter_complex', chains.join(';'), '-map', '[vout]', '-map', '[aout]', '-t', dur.toFixed(3), '-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-ar', '44100', '-movflags', '+faststart', outMp4],
    { stdio: 'pipe' }
  );
}

function getVideoDuration(mediaPath) {
  const out = execFileSync(
    FFPROBE,
    ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=duration', '-of', 'default=noprint_wrappers=1:nokey=1', mediaPath],
    { encoding: 'utf8' }
  ).trim();
  return Number(out) || getDuration(mediaPath);
}

function concatXfade(clips, outMp4) {
  if (clips.length === 1) { fs.copyFileSync(clips[0].path, outMp4); return; }
  const xfadeDur = 0.30;
  const inputs = [];
  clips.forEach((c) => inputs.push('-i', c.path));
  const v = [];
  const a = [];
  const durs = clips.map((c) => Math.min(c.dur, getVideoDuration(c.path)));
  clips.forEach((_, i) => v.push(`[${i}:v]fps=30,settb=AVTB,format=yuv420p[vn${i}]`));
  let prevV = '[vn0]';
  let prevA = '[0:a]';
  let offset = durs[0] - xfadeDur;
  for (let i = 1; i < clips.length; i += 1) {
    const nv = i === clips.length - 1 ? '[vout]' : `[vx${i}]`;
    const na = i === clips.length - 1 ? '[aout]' : `[ax${i}]`;
    v.push(`${prevV}[vn${i}]xfade=transition=fade:duration=${xfadeDur}:offset=${Math.max(0.1, offset).toFixed(3)}${nv}`);
    a.push(`${prevA}[${i}:a]acrossfade=d=${xfadeDur}:c1=tri:c2=tri${na}`);
    prevV = nv; prevA = na; offset += durs[i] - xfadeDur;
  }
  execFileSync(
    FFMPEG,
    ['-y', ...inputs, '-filter_complex', `${v.join(';')};${a.join(';')}`, '-map', '[vout]', '-map', '[aout]', '-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-ar', '44100', '-movflags', '+faststart', outMp4],
    { stdio: 'pipe' }
  );
}

// ─── 5. PIPELINE PRINCIPAL ───
async function main() {
  const configArg = process.argv[2];
  if (!configArg) {
    console.error('Uso: node --use-system-ca templates/motor-video-interativo.mjs <roteiro.json> [--mode=desktop|mobile]');
    process.exit(1);
  }
  const configPath = path.resolve(configArg);
  const configDir = path.dirname(configPath);
  const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const env = loadEnv(configDir);

  if (!CHROME) throw new Error('Google Chrome/Edge não encontrado.');
  if (!FFMPEG || !FFPROBE) throw new Error('FFmpeg/FFprobe não encontrado.');

  const apiKey = env.GEMINI_API_KEY;
  const voiceId = env.FOUNDER_VOICE_ID || (fs.existsSync(path.join(ID_DIR, 'voice_id.txt')) ? fs.readFileSync(path.join(ID_DIR, 'voice_id.txt'), 'utf8').trim() : '');
  if (!apiKey || !voiceId) throw new Error('Configure GEMINI_API_KEY e FOUNDER_VOICE_ID no arquivo .env (veja .env.example).');

  const modeFlag = process.argv.find((a) => a.startsWith('--mode='))?.split('=')[1];
  const mode = (modeFlag || cfg.mode || 'desktop').toLowerCase();
  const isMobile = mode === 'mobile';
  const W = isMobile ? 1080 : 1920;
  const H = isMobile ? 1920 : 1080;
  const viewport = isMobile ? { width: 430, height: 780, deviceScaleFactor: 2, mobile: true } : { width: 1366, height: 768, deviceScaleFactor: 2, mobile: false };
  const liveRect = isMobile ? { x: 216, y: 342, w: 648, h: 1180 } : { x: 146, y: 104, w: 1628, h: 912 };

  const outDir = path.resolve(configDir, cfg.outputDir || `./saida-${mode}`);
  const audioDir = path.join(outDir, '_audio');
  const workDir = path.join(outDir, '_work');
  fs.mkdirSync(audioDir, { recursive: true });
  fs.mkdirSync(workDir, { recursive: true });

  const accent = cfg.palette?.accent || '#38bdf8';
  const accent2 = cfg.palette?.accent2 || '#34d399';
  const presenterName = cfg.presenterName || 'Rogerinho Ramos';
  const photoPath = cfg.founderPhoto ? path.resolve(configDir, cfg.founderPhoto) : path.join(ID_DIR, 'founder_photo.jpg');
  const photoUri = fs.existsSync(photoPath) ? fileDataUri(photoPath, 'image/jpeg') : '';

  const { proc, cdp, userDataDir } = await launchChrome(9339);
  try {
    const pipPng = photoUri ? path.join(workDir, 'pip.png') : '';
    if (pipPng) {
      await cdp.renderTransparentPng(buildPipHtml(photoUri, presenterName, accent, accent2), 276, 306, pipPng);
    }

    const clips = [];
    // Intro opcional em vídeo real ou gerado por IA (.mp4)
    if (cfg.introVideo) {
      const introAbs = path.resolve(configDir, cfg.introVideo);
      if (fs.existsSync(introAbs)) {
        console.log(`▸ Normalizando Intro MP4 (${path.basename(introAbs)})...`);
        clips.push(normalizeExternalClip(introAbs, W, H, path.join(workDir, 'intro_norm.mp4')));
      }
    }

    const pipSide = cfg.pipSide || 'right';
    const pipPos = isMobile
      ? { x: pipSide === 'left' ? 36 : 768, y: 1254 }
      : { x: pipSide === 'left' ? 38 : 1606, y: 746 };
    const wavePos = { x: pipPos.x + 44, y: pipPos.y + 236 };
    const capSize = isMobile ? { w: 960, h: 170, fs: 32, x: 60, y: 1620 } : { w: 1240, h: 128, fs: 28, x: 340, y: 928 };

    for (let i = 0; i < (cfg.scenes || []).length; i += 1) {
      const sc = cfg.scenes[i];
      const key = sc.id || `cena_${String(i + 1).padStart(2, '0')}`;
      console.log(`\n🎬 Cena ${i + 1}/${cfg.scenes.length}: ${key}`);

      const { wavPath, dur } = await ensureSceneAudio(apiKey, voiceId, audioDir, key, sc.voiceText);
      const sceneDur = dur + 0.42;

      let liveMp4 = '';
      if (sc.url || (sc.actions && sc.actions.length > 0)) {
        await cdp.send('Emulation.setDeviceMetricsOverride', viewport);
        const actions = sc.url ? [{ type: 'goto', url: sc.url, waitMs: sc.waitMs || 1800 }, ...(sc.actions || [])] : sc.actions;
        const framesDir = path.join(workDir, `frames_${key}`);
        const count = await captureActionFrames(cdp, actions, cfg.hideSelectors || [], framesDir, viewport);
        liveMp4 = path.join(workDir, `live_${key}.mp4`);
        framesToMp4(framesDir, count, sceneDur, liveMp4);
      }

      const isCenterIntro = Boolean(sc.centerPresenter && !liveMp4);
      const bgPng = path.join(workDir, `bg_${key}.png`);
      renderHtmlPng(
        buildSceneBgHtml({
          isMobile,
          isCenterIntro,
          brandName: cfg.brandName || 'Projeto',
          stepIdx: i,
          totalSteps: cfg.scenes.length,
          pill: sc.pill || `Etapa ${i + 1}`,
          titleHtml: sc.titleHtml || sc.title || '',
          subtitle: sc.subtitle || '',
          accent,
          accent2
        }),
        W, H, bgPng
      );

      const capList = [];
      for (let ci = 0; ci < (sc.captions || []).length; ci += 1) {
        const cap = sc.captions[ci];
        const cPng = path.join(workDir, `cap_${key}_${ci}.png`);
        await cdp.renderTransparentPng(buildCaptionHtml(cap.text, accent, capSize.w, capSize.h, capSize.fs), capSize.w, capSize.h, cPng);
        capList.push({ ...cap, png: cPng });
      }

      const sceneMp4 = path.join(workDir, `scene_${key}.mp4`);
      // Abertura com foto maior e centralizada (centerPresenter: true) sem duplicar o PiP no canto!
      let scenePip = pipPng;
      let scenePipPos = pipPos;
      let sceneWavePos = wavePos;
      if (sc.centerPresenter && photoUri) {
        const bigW = isMobile ? 480 : 460;
        const bigH = isMobile ? 530 : 500;
        const bigPipPng = path.join(workDir, `pip_center_${key}.png`);
        const bigHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
          *{box-sizing:border-box;margin:0;padding:0}
          html,body{width:${bigW}px;height:${bigH}px;background:transparent;font-family:'Segoe UI',system-ui,sans-serif;overflow:hidden}
          .wrap{width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px}
          .ring{width:${isMobile ? 380 : 340}px;height:${isMobile ? 380 : 340}px;border-radius:50%;padding:7px;background:linear-gradient(135deg,${accent},${accent2});box-shadow:0 22px 54px rgba(0,0,0,0.65)}
          .ring img{width:100%;height:100%;object-fit:cover;object-position:center 16%;border-radius:50%;display:block;border:4px solid #020617}
          .tag{padding:12px 28px;border-radius:16px;background:rgba(2,6,23,0.92);border:1.5px solid ${accent};box-shadow:0 12px 30px rgba(0,0,0,0.55);color:#f8fafc;font-size:24px;font-weight:800;display:flex;align-items:center;gap:10px}
          .dot{width:11px;height:11px;border-radius:50%;background:${accent2};box-shadow:0 0 12px ${accent2}}
        </style></head><body><div class="wrap"><div class="ring"><img src="${photoUri}"/></div><div class="tag"><span class="dot"></span>${presenterName}</div></div></body></html>`;
        await cdp.renderTransparentPng(bigHtml, bigW, bigH, bigPipPng);
        scenePip = bigPipPng;
        scenePipPos = { x: Math.round((W - bigW) / 2), y: Math.round((H - bigH) / 2) + (isCenterIntro ? (isMobile ? 10 : 36) : (isMobile ? -40 : -20)) };
        sceneWavePos = { x: Math.round((W - 188) / 2), y: scenePipPos.y + bigH + 6 };
      }
      composeScene({
        bgPng,
        liveMp4,
        liveRect,
        wavPath,
        dur: sceneDur,
        pipPng: scenePip,
        pipPos: scenePipPos,
        wavePos: sceneWavePos,
        waveColor: accent2,
        captions: capList,
        capPos: { x: capSize.x, y: capSize.y },
        W, H,
        outMp4: sceneMp4
      });
      clips.push({ path: sceneMp4, dur: sceneDur });
    }

    // Outro opcional (.mp4)
    if (cfg.outroVideo) {
      const outroAbs = path.resolve(configDir, cfg.outroVideo);
      if (fs.existsSync(outroAbs)) {
        console.log(`▸ Normalizando Outro MP4 (${path.basename(outroAbs)})...`);
        clips.push(normalizeExternalClip(outroAbs, W, H, path.join(workDir, 'outro_norm.mp4')));
      }
    }

    const finalMp4 = path.join(outDir, cfg.outputFileName || `Tutorial_${mode}.mp4`);
    concatXfade(clips, finalMp4);
    const totalDur = getDuration(finalMp4);
    const sizeMb = (fs.statSync(finalMp4).size / 1048576).toFixed(2);
    console.log(`\n✅ Vídeo pronto: ${finalMp4} (${totalDur.toFixed(1)}s · ${sizeMb} MB · ${W}x${H})`);
  } finally {
    cdp.close();
    try { proc.kill('SIGKILL'); } catch {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => {
  console.error('❌ Erro no motor de vídeo:', err.message || err);
  process.exit(1);
});
