/**
 * Captura 14 telas reais em alta resolução (2x Retina PNG — ZERO quadriculado)
 * para o Manual Visual Passo a Passo (site/manual/img/) e exporta 4 PDFs A4
 * vetoriais prontos para WhatsApp e impressão em manuais/.
 *
 * Usa o simulador local isolado (100% dados fictícios, sem tocar em produção)
 * + Google Chrome Headless via CDP nativo (zero dependências externas).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const IMG_DIR = path.join(ROOT, 'site', 'manual', 'img');
const PDF_DIR = path.join(ROOT, 'manuais');
const TMP_DATA = path.join(ROOT, 'data', '_tmp_manual_demo');
const DEMO_PDF_SRC = path.join(ROOT, 'tutorial-video', 'Relatorio_Tesouraria_Exemplo.pdf');
const DEMO_PDF_STAGE = path.join(ROOT, 'site', 'assets', 'demo-relatorio-tesouraria.pdf');

fs.mkdirSync(IMG_DIR, { recursive: true });
fs.mkdirSync(PDF_DIR, { recursive: true });

const SIM_PORT = 3061;
const CDP_PORT = 9361;

const CHROME = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
].find((p) => p && fs.existsSync(p));

if (!CHROME) throw new Error('Chrome/Edge não encontrado.');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  close() { try { this.ws.close(); } catch {} }
}

async function waitForUrl(url, tries = 40) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return r;
    } catch {}
    await sleep(250);
  }
  throw new Error('Timeout aguardando ' + url);
}

async function main() {
  // Garante o PDF fictício de Tesouraria disponível temporariamente para o print 09
  if (!fs.existsSync(DEMO_PDF_SRC)) {
    execFileSync(process.execPath, [path.join(ROOT, 'tutorial-video', 'gerar-pdf-tesouraria-demo.mjs')], { cwd: ROOT, stdio: 'inherit' });
  }
  fs.copyFileSync(DEMO_PDF_SRC, DEMO_PDF_STAGE);

  fs.rmSync(TMP_DATA, { recursive: true, force: true });
  fs.mkdirSync(TMP_DATA, { recursive: true });

  const sim = spawn(process.execPath, [path.join(ROOT, 'server', 'simulador.js')], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(SIM_PORT),
      HOST: '127.0.0.1',
      DATA_DIR: TMP_DATA,
      SEED_PATH: path.join(ROOT, 'tutorial-video', 'demo-seed.json')
    },
    stdio: 'pipe'
  });

  const baseUrl = `http://127.0.0.1:${SIM_PORT}`;
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-manual-cdp-'));
  let chromeProc = null;
  let cdp = null;

  try {
    await waitForUrl(`${baseUrl}/api?action=public_state`);
    console.log('✓ Simulador isolado pronto em', baseUrl);

    chromeProc = spawn(CHROME, [
      '--headless=new',
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${userDataDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--hide-scrollbars',
      '--window-size=1280,820',
      'about:blank'
    ], { stdio: 'ignore' });

    const listResp = await waitForUrl(`http://127.0.0.1:${CDP_PORT}/json/list`);
    const targets = await listResp.json();
    const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
    cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');

    async function setViewport(width, height, mobile = false, scale = 2) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile });
    }

    async function evalJS(expression) {
      const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) {
        const msg = (r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text || JSON.stringify(r.exceptionDetails);
        throw new Error(msg);
      }
      return r.result ? r.result.value : undefined;
    }

    async function goto(url, waitMs = 1100) {
      await cdp.send('Page.navigate', { url });
      await sleep(waitMs);
      await evalJS('document.fonts ? document.fonts.ready : Promise.resolve()');
      await sleep(280);
    }

    async function snap(filename, fullPage = false) {
      await evalJS(`(() => {
        document.querySelectorAll('.toast-wrap, #boxDemoAdmin, #boxDemoLocal').forEach(el => { el.style.display = 'none'; });
      })()`);
      await sleep(140);
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: fullPage });
      const outPath = path.join(IMG_DIR, filename);
      fs.writeFileSync(outPath, Buffer.from(data, 'base64'));
      console.log(`  ✓ ${filename} (${Math.round(fs.statSync(outPath).size / 1024)} KB)`);
    }

    async function loginAdmin(user = 'admin', pass = 'ibjp2026') {
      await goto(`${baseUrl}/admin/`, 1000);
      await evalJS(`(() => {
        sessionStorage.clear(); localStorage.clear();
        localStorage.setItem('ata-ibjp-admin-tema', 'claro');
        localStorage.setItem('ata-ibjp-sb', 'aberta');
      })()`);
      await goto(`${baseUrl}/admin/`, 900);
      await evalJS(`(() => {
        document.getElementById('inpLogin').value = ${JSON.stringify(user)};
        document.getElementById('inpPass').value = ${JSON.stringify(pass)};
        document.getElementById('frmLogin').requestSubmit();
      })()`);
      await sleep(1300);
    }

    const pdfsOnly = process.argv.includes('--pdfs-only');
    const cap4Only = process.argv.includes('--cap4');
    if (!pdfsOnly && !cap4Only) {
      console.log('\n📸 Capturando 14 telas reais em 2x Retina PNG...');

      // Pré-prepara Ata + Apreciação Prévia via API para os prints de apreciação e papel timbrado ficarem ricos
      const postApi = (action, payload, token) => fetch(`${baseUrl}/api`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action, payload, token })
      }).then(r => r.json());
      const lg = await postApi('login', { login: 'admin', password: 'ibjp2026' });
      const boot = await postApi('admin_bootstrap', {}, lg.token);
      const asm = boot.assembleias[0];
      const rasc = await postApi('gerar_rascunho_ata', { assembleia_id: asm.id }, lg.token);
      await postApi('gerar_pdf_ata', { assembleia_id: asm.id, ata_texto_final: rasc.texto }, lg.token);
      await postApi('publicar_apreciacao', {
        assembleia_id: asm.id,
        aberta: true,
        prazo: 'até sábado às 21h',
        resumo: '• Aprovação da Ata nº 290\n• Relatório Financeiro de Novembro (Saldo R$ 42.300,00)\n• Aprovação da Comissão de Eventos (Voto Secreto)',
        ata_texto_final: rasc.texto
      }, lg.token);
      // Registra 1 leitura e 1 parecer fictício para enriquecer a tabela do painel
      await postApi('registrar_apreciacao', { numero_ata: asm.numero_ata, cpf: '11144477735', tipo: 'concordo', comentario: '' });
      await postApi('registrar_apreciacao', { numero_ata: asm.numero_ata, cpf: '52998224725', tipo: 'parecer', comentario: 'Favor grafar "hino 32 do HCC" por extenso no cabeçalho.' });

      // ── 1. MEMBRESIA: CELULAR (390×780 @2x) ──
      await setViewport(390, 780, true, 2);
      await goto(`${baseUrl}/?pin=${asm.codigo_sessao_pin}`, 1200);
      await evalJS(`(() => {
        const b = document.getElementById('boxDemoLocal'); if (b) b.style.display = 'none';
        document.getElementById('inpCpf').value = '390.533.447-05';
        document.getElementById('inpNasc').value = '1988-07-19';
        window.scrollTo(0, 0);
      })()`);
      await sleep(300);
      await snap('01_membro_mob_login.png');

      // Autentica membro e confirma presença -> mostra votação ao vivo
      await evalJS(`(() => { document.getElementById('frmMembro').requestSubmit(); })()`);
      await sleep(1100);
      await evalJS(`(() => {
        const btnP = document.getElementById('btnConfirmarPresenca');
        if (btnP && btnP.offsetParent !== null) btnP.click();
      })()`);
      await sleep(900);
      await evalJS(`window.scrollTo(0, 120);`);
      await sleep(300);
      await snap('02_membro_mob_presenca_voto.png');

      // Apreciação Prévia no Celular (?apreciar=291)
      await goto(`${baseUrl}/?apreciar=${asm.numero_ata}`, 1200);
      await evalJS(`window.scrollTo(0, 260);`);
      await sleep(300);
      await snap('03_membro_mob_apreciacao.png');

      // ── 2. TELÃO 16:9 AO VIVO (1280×720 @2x) ──
      await setViewport(1280, 720, false, 2);
      await goto(`${baseUrl}/telao/?pin=${asm.codigo_sessao_pin}`, 1300);
      await snap('04_membro_pc_telao.png');

      // ── 3. LOGIN ADMIN & MODO MESÁRIO (1280×760 @2x) ──
      await setViewport(1280, 760, false, 2);
      await goto(`${baseUrl}/admin/`, 1000);
      await evalJS(`(() => {
        sessionStorage.clear(); localStorage.clear();
        const b = document.getElementById('boxDemoAdmin'); if (b) b.style.display = 'none';
        document.getElementById('inpLogin').value = 'mesario';
      })()`);
      await sleep(250);
      await snap('05_admin_login.png');

      await loginAdmin('admin', 'ibjp2026');
      await evalJS(`document.querySelector('.sb-item[data-tab="mesario"]').click();`);
      await sleep(600);
      await snap('06_mesario_registro.png');

      // ── 4. SECRETARIA: ROL DE MEMBROS, ASSEMBLEIA, FINANCEIRO PDF, RITO, ATA TIMBRADA, APRECIAÇÃO, CONFIG, SENHA TEMP ──
      await evalJS(`document.querySelector('.sb-item[data-tab="membros"]').click();`);
      await sleep(600);
      await snap('07_sec_membros_excel.png');

      await evalJS(`document.querySelector('.sb-item[data-tab="assembleia"]').click(); window.scrollTo(0, 0);`);
      await sleep(650);
      await snap('08_sec_assembleia_pautas.png');

      // 09. Importador PDF da Tesouraria em 1 Clique (ao vivo!)
      await evalJS(`(() => {
        document.getElementById('btnNovaPauta').click();
      })()`);
      await sleep(450);
      await evalJS(`(() => {
        const s = document.getElementById('mpCat');
        s.value = 'financeiro';
        s.dispatchEvent(new Event('change'));
      })()`);
      await sleep(350);
      await evalJS(`(async () => {
        const r = await fetch('/assets/demo-relatorio-tesouraria.pdf');
        const b = await r.blob();
        const f = new File([b], 'Fechamento_Novembro26_Exemplo.pdf', { type: 'application/pdf' });
        const dt = new DataTransfer(); dt.items.add(f);
        const inp = document.getElementById('finPdfFile');
        inp.files = dt.files;
        inp.dispatchEvent(new Event('change'));
      })()`);
      await sleep(3200);
      await evalJS(`(() => {
        ['#modalAdm .folha', '#maCorpo'].forEach(sel => {
          const el = document.querySelector(sel); if (el) el.scrollTop = 270;
        });
      })()`);
      await sleep(350);
      await snap('09_sec_financeiro_pdf.png');
      await evalJS(`document.getElementById('mpCancel').click();`);
      await sleep(350);

      // 10. Rito Parlamentar Batista na Pauta #3
      await evalJS(`(() => {
        const btn = document.querySelector('[data-pedit="pau-291-3"]');
        if (btn) btn.click();
      })()`);
      await sleep(450);
      await evalJS(`(() => {
        ['#modalAdm .folha', '#maCorpo'].forEach(sel => {
          const el = document.querySelector(sel); if (el) el.scrollTop = 340;
        });
        document.getElementById('mpProp').value = 'Diretoria da Igreja';
        document.getElementById('mpApoio').value = 'apoiado em plenário';
        document.getElementById('mpNotas').value = 'O presidente esclareceu o cronograma da comissão e não houve objeções.';
      })()`);
      await sleep(300);
      await snap('10_sec_rito_batista.png');
      await evalJS(`document.getElementById('mpCancel').click();`);
      await sleep(350);

      // 11. Ata Oficial em Papel Timbrado com Logo + Assinaturas + Anexos + SHA-256
      await setViewport(1280, 920, false, 2);
      await evalJS(`(() => {
        document.querySelector('.sb-item[data-tab="ata"]').click();
      })()`);
      await sleep(750);
      await evalJS(`(() => {
        const p = document.getElementById('boxPreviewAta');
        if (p) p.scrollIntoView({ behavior: 'instant', block: 'start' });
        window.scrollBy(0, -68);
      })()`);
      await sleep(400);
      await snap('11_sec_ata_timbrada_sha256.png');

      // 12. Bloco Apreciação Prévia & Pareceres no Painel
      await setViewport(1280, 760, false, 2);
      await evalJS(`(() => {
        const c = document.getElementById('cardApreciacaoAdm');
        if (c) c.scrollIntoView({ behavior: 'instant', block: 'start' });
        window.scrollBy(0, -72);
      })()`);
      await sleep(350);
      await snap('12_sec_apreciacao_painel.png');

      // 13. Configurações -> Perfis & Operadores
      await evalJS(`(() => {
        document.querySelector('.sb-item[data-tab="config"]').click();
      })()`);
      await sleep(600);
      await evalJS(`(() => {
        const c = document.getElementById('cardPerfis');
        if (c) c.scrollIntoView({ behavior: 'instant', block: 'start' });
        window.scrollBy(0, -70);
      })()`);
      await sleep(350);
      await snap('13_sec_config_perfis.png');

      // 14. Modal Convite Pronto com Senha Temporária + WhatsApp Oficial + Copiar (para Mesário)
      await evalJS(`(() => {
        const btns = Array.from(document.querySelectorAll('[data-opreset]'));
        const target = btns[1] || btns[0];
        if (target) target.click();
      })()`);
      await sleep(450);
      await evalJS(`(() => {
        document.getElementById('ruPwd').value = 'IBJP-7K9M4P';
        document.getElementById('frmRstOp').requestSubmit();
      })()`);
      await sleep(900);
      await snap('14_sec_senha_temp_whatsapp.png');

      console.log('\n✅ Todas as 14 capturas 2x Retina PNG foram salvas em:', IMG_DIR);
    }

    if (!pdfsOnly) {
      console.log('\n📸 Capturando 4 telas novas v1.3.0 (Checklist, Gov.br, Trava e Backup HTML)...');
      const postApi = (action, payload, token) => fetch(`${baseUrl}/api`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action, payload, token })
      }).then(r => r.json());
      const lg = await postApi('login', { login: 'admin', password: 'ibjp2026' });
      const boot = await postApi('admin_bootstrap', {}, lg.token);
      const asm = boot.assembleias[0];
      const rasc = await postApi('gerar_rascunho_ata', { assembleia_id: asm.id }, lg.token);
      await postApi('publicar_apreciacao', {
        assembleia_id: asm.id, aberta: true, prazo: 'até sábado às 21h',
        resumo: '• Aprovação da Ata nº 290\n• Relatório Financeiro de Novembro',
        ata_texto_final: rasc.texto
      }, lg.token);
      await postApi('registrar_apreciacao', { assembleia_id: asm.id, cpf: '11144477735', tipo: 'concordancia', comentario: '' });
      await postApi('registrar_apreciacao', { assembleia_id: asm.id, cpf: '52998224725', tipo: 'concordancia', comentario: '' });
      await postApi('registrar_apreciacao', { assembleia_id: asm.id, cpf: '39053344705', tipo: 'concordancia', comentario: '' });

      await setViewport(1280, 760, false, 2);
      await loginAdmin('admin', 'ibjp2026');
      await evalJS(`document.querySelector('.sb-item[data-tab="ata"]').click();`);
      await sleep(700);
      await evalJS(`document.getElementById('btnEmitirPdf').click();`);
      await sleep(500);
      await snap('15_v13_checklist_pre_emissao.png');

      // Emite PDF Oficial e sobe PDF final assinado para mostrar a Ata TRAVADA!
      await evalJS(`document.getElementById('btnConfPdfOficial').click();`);
      await sleep(1000);
      const fakePdfB64 = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF').toString('base64');
      await postApi('upload_pdf_assinado', { assembleia_id: asm.id, etapa: 'secretaria', file_base64: fakePdfB64 }, lg.token);
      await postApi('upload_pdf_assinado', { assembleia_id: asm.id, etapa: 'final', file_base64: fakePdfB64 }, lg.token);
      await goto(`${baseUrl}/admin/`, 1000);
      await evalJS(`document.querySelector('.sb-item[data-tab="ata"]').click();`);
      await sleep(750);
      await evalJS(`(() => {
        const c = document.getElementById('boxAtaTravada');
        if (c) c.scrollIntoView({ behavior: 'instant', block: 'start' });
        window.scrollBy(0, -70);
      })()`);
      await sleep(300);
      // Rola suavemente para mostrar tanto o banner TRAVADA quanto o cartão Assinatura Digital Fácil!
      await setViewport(1280, 880, false, 2);
      await evalJS(`(() => {
        const card = document.getElementById('cardAssinaturaGov');
        if (card) card.scrollIntoView({ behavior: 'instant', block: 'center' });
      })()`);
      await sleep(350);
      await snap('17_v13_ata_travada_govbr.png');

      // 16. Fluxo Visual 2 Assinaturas Gov.br
      await setViewport(1280, 720, false, 2);
      const govFileUrl = 'file:///' + path.join(ROOT, 'tutorial-video', 'demo-govbr-fluxo.html').replace(/\\/g, '/');
      await goto(govFileUrl, 1000);
      await snap('16_v13_govbr_fluxo_2_assinaturas.png');

      // 18. Prévia real do E-mail HTML Institucional de Backup + Pastas no Drive
      await setViewport(1280, 740, false, 2);
      const mailFileUrl = 'file:///' + path.join(ROOT, 'tutorial-video', 'demo-email-backup.html').replace(/\\/g, '/');
      await goto(mailFileUrl, 1000);
      await snap('18_v13_email_backup_drive.png');
    }

    // ── 5. GERAR 6 PDFs A4 VETORIAIS EM manuais/ ──
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    const pdfJobs = cap4Only
      ? [
          { guia: 'assinatura', file: '04_Guia_Assinatura_GovBr_e_Backup.pdf' },
          { guia: 'dinamica', file: '05_Colinha_Dinamica_Ao_Vivo_Secretaria.pdf' },
          { guia: 'todos', file: 'Manual_Completo_Assembleias_IBJP.pdf' }
        ]
      : [
          { guia: 'membresia', file: '01_Guia_Membresia_Celular_e_PC.pdf' },
          { guia: 'mesario', file: '02_Guia_Mesario_Apoio_Presencial.pdf' },
          { guia: 'secretaria', file: '03_Guia_Secretaria_Diretoria_Admin.pdf' },
          { guia: 'assinatura', file: '04_Guia_Assinatura_GovBr_e_Backup.pdf' },
          { guia: 'dinamica', file: '05_Colinha_Dinamica_Ao_Vivo_Secretaria.pdf' },
          { guia: 'todos', file: 'Manual_Completo_Assembleias_IBJP.pdf' }
        ];

    console.log('\n📄 Gerando PDFs A4 vetoriais em:', PDF_DIR);
    for (const job of pdfJobs) {
      const q = job.guia === 'todos' ? '' : `?guia=${job.guia}`;
      await goto(`${baseUrl}/manual/${q}`, 1200);
      await evalJS(`(async () => {
        const imgs = Array.from(document.querySelectorAll('img')).filter(img => {
          const s = img.getAttribute('src');
          return Boolean(s) && !img.closest('.hidden-sec') && !img.closest('.zoom-overlay');
        });
        await Promise.all(imgs.map(img => img.complete ? Promise.resolve() : new Promise(res => { img.onload = res; img.onerror = res; })));
      })()`);
      await sleep(500);
      const res = await cdp.send('Page.printToPDF', {
        printBackground: true,
        preferCSSPageSize: true,
        displayHeaderFooter: false,
        transferMode: 'ReturnAsStream'
      });
      const outPdf = path.join(PDF_DIR, job.file);
      const chunks = [];
      let eof = false;
      while (!eof) {
        const chunk = await cdp.send('IO.read', { handle: res.stream, size: 512 * 1024 });
        if (chunk.data) chunks.push(chunk.base64Encoded ? Buffer.from(chunk.data, 'base64') : Buffer.from(chunk.data, 'utf8'));
        eof = Boolean(chunk.eof);
      }
      await cdp.send('IO.close', { handle: res.stream });
      fs.writeFileSync(outPdf, Buffer.concat(chunks));
      console.log(`  ✓ ${job.file} (${Math.round(fs.statSync(outPdf).size / 1024)} KB)`);
    }
  } finally {
    if (cdp) cdp.close();
    if (chromeProc) { try { chromeProc.kill(); } catch {} }
    try { sim.kill(); } catch {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(TMP_DATA, { recursive: true, force: true }); } catch {}
    try { fs.unlinkSync(DEMO_PDF_STAGE); } catch {}
  }
}

main().catch((err) => {
  console.error('❌ Erro ao gerar manual PDF:', err);
  process.exit(1);
});
