/**
 * Leitor Inteligente do Relatório Financeiro da Tesouraria IBJP (PDF/Imagem)
 * - 1º tenta leitura direta do texto do PDF no navegador via pdf.js (0 tokens IA, instantâneo, 100% grátis)
 * - Extrai SOMENTE os totais consolidados da Página 2 (ignora lista individual/CPFs da Página 1)
 * - Faz prova real matemática automática: (Entradas + Saldo Anterior - Saídas) == Saldo p/ Próximo Mês
 * - Fallback automático para Gemini IA (auto-discovery free-tier) caso seja PDF escaneado ou foto!
 */
(function (global) {
  'use strict';

  const PDFJS_CDN = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js';
  const PDFJS_WORKER = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';

  function loadPdfJs() {
    if (global.pdfjsLib) return Promise.resolve(global.pdfjsLib);
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = PDFJS_CDN;
      s.onload = () => {
        if (!global.pdfjsLib) return reject(new Error('pdf.js não carregou.'));
        global.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
        resolve(global.pdfjsLib);
      };
      s.onerror = () => reject(new Error('Falha ao carregar leitor de PDF.'));
      document.head.appendChild(s);
    });
  }

  function parseBRL(str) {
    if (str == null) return null;
    const clean = String(str).replace(/[^\d.,-]/g, '').trim();
    if (!clean) return null;
    const norm = clean.replace(/\./g, '').replace(',', '.');
    const n = Number(norm);
    return Number.isFinite(n) ? +n.toFixed(2) : null;
  }

  function parseTreasuryText(fullText) {
    const txt = String(fullText || '').replace(/\u00A0/g, ' ');
    // Pega o último bloco (Página 2: Movimentação Financeira consolidada)
    const idxMov = txt.lastIndexOf('Movimentação Financeira');
    const sec = idxMov >= 0 ? txt.slice(idxMov) : txt;

    let mesRef = '';
    const mMes = /Movimenta[çc][aã]o\s+Financeira\s*[–—-]\s*([A-Za-zçÇáéíóúâêôãõ]+)\s*\/\s*(\d{2,4})/i.exec(txt);
    if (mMes) {
      const ano = mMes[2].length === 2 ? ('20' + mMes[2]) : mMes[2];
      mesRef = mMes[1].toLowerCase() + ' de ' + ano;
    }

    const extractAfter = (regex, source) => {
      const matches = [...source.matchAll(regex)];
      if (!matches.length) return null;
      return parseBRL(matches[matches.length - 1][1]);
    };

    const entradas = extractAfter(/Total\s+de\s+Entradas[^\d-]*R?\$?\s*(-?[\d.]+,\d{2})/gi, sec)
      ?? extractAfter(/Total\s+de\s+Entradas[^\d-]*R?\$?\s*(-?[\d.]+,\d{2})/gi, txt);
    const saidas = extractAfter(/Total\s+de\s+Sa[ií]das[^\d-]*R?\$?\s*(-?[\d.]+,\d{2})/gi, sec)
      ?? extractAfter(/Total\s+de\s+Sa[ií]das[^\d-]*R?\$?\s*(-?[\d.]+,\d{2})/gi, txt);
    const saldoAnterior = extractAfter(/Saldo\s+Anterior[^\d-]*R?\$?\s*(-?[\d.]+,\d{2})/gi, sec)
      ?? extractAfter(/Saldo\s+Anterior[^\d-]*R?\$?\s*(-?[\d.]+,\d{2})/gi, txt);
    const saldoProximo = extractAfter(/Saldo\s+para\s+o\s+pr[oó]ximo\s+m[eê]s.{0,40}?R\$\s*(-?[\d.]+,\d{2})/gi, sec)
      ?? extractAfter(/Saldo\s+para\s+o\s+pr[oó]ximo\s+m[eê]s.{0,40}?R\$\s*(-?[\d.]+,\d{2})/gi, txt)
      ?? extractAfter(/Saldo\s+a\s+transportar.{0,20}?R?\$?\s*(-?[\d.]+,\d{2})/gi, txt);

    if (entradas === null && saidas === null && saldoAnterior === null) return null;

    const ent = entradas ?? 0;
    const salAnt = saldoAnterior ?? 0;
    const sai = saidas ?? 0;
    const totEnt = +(ent + salAnt).toFixed(2);
    const salCalc = +(totEnt - sai).toFixed(2);
    const confOk = saldoProximo !== null ? Math.abs(salCalc - saldoProximo) <= 0.02 : null;

    return {
      mesReferencia: mesRef,
      entradas: ent,
      saldoAnterior: salAnt,
      totalEntradas: totEnt,
      saidas: sai,
      saldoTransportar: saldoProximo !== null ? saldoProximo : salCalc,
      saldoCalculado: salCalc,
      conferenciaOk: confOk
    };
  }

  async function extractTextFromPdfFile(file) {
    const pdfjs = await loadPdfJs();
    const buf = await file.arrayBuffer();
    const doc = await pdfjs.getDocument({ data: buf }).promise;
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      pages.push(tc.items.map(it => it.str || '').join(' '));
    }
    return pages.join('\n---PAGE---\n');
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const rd = new FileReader();
      rd.onload = () => {
        const res = String(rd.result || '');
        const idx = res.indexOf(',');
        resolve(idx >= 0 ? res.slice(idx + 1) : res);
      };
      rd.onerror = reject;
      rd.readAsDataURL(file);
    });
  }

  async function importTreasuryFile(file) {
    if (!file) throw new Error('Selecione um arquivo PDF ou imagem do relatório financeiro.');
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);

    // 1. Tentativa direta zero-tokens (PDF texto)
    if (isPdf) {
      try {
        const text = await extractTextFromPdfFile(file);
        const parsed = parseTreasuryText(text);
        if (parsed && (parsed.entradas > 0 || parsed.saldoAnterior > 0 || parsed.saidas > 0)) {
          return { ok: true, engine: 'Leitura direta PDF (0 tokens IA)', dados: parsed };
        }
      } catch (_) {}
    }

    // 2. Fallback automático para Gemini IA (PDF escaneado ou foto)
    const b64 = await fileToBase64(file);
    const res = await global.ATA.apiPost('extrair_financeiro_ia', {
      fileBase64: b64,
      mimeType: file.type || (isPdf ? 'application/pdf' : 'image/jpeg')
    });
    const d = res.dados || {};
    const ent = Number(d.entradas) || 0;
    const salAnt = Number(d.saldoAnterior) || 0;
    const sai = Number(d.saidas) || 0;
    const totEnt = +(ent + salAnt).toFixed(2);
    const salCalc = +(totEnt - sai).toFixed(2);
    const salInf = d.saldoTransportar != null ? Number(d.saldoTransportar) : salCalc;
    return {
      ok: true,
      engine: 'Gemini IA (' + (res.engine || 'auto') + ')',
      dados: {
        mesReferencia: d.mesReferencia || '',
        entradas: ent,
        saldoAnterior: salAnt,
        totalEntradas: totEnt,
        saidas: sai,
        saldoTransportar: salInf,
        saldoCalculado: salCalc,
        conferenciaOk: Math.abs(salCalc - salInf) <= 0.02
      }
    };
  }

  global.ATAFinanceiro = { parseTreasuryText, importTreasuryFile };
})(window);
