/**
 * Motor compartilhado — Sistema de Assembleias e Atas IBJP
 * - Cliente API compatível com Simulador Local (/api) e Google Apps Script (/exec via text/plain)
 * - Retry automático com jitter para suportar 60-100 membros simultâneos (LockService)
 * - Utilitários de CPF, extensos em pt-BR (moeda, datas, horários), maioridade civil (Art. 10) e branding
 */
(function (global) {
  'use strict';

  const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const MESES_CAP = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

  function pad(n) { return String(n).padStart(2, '0'); }

  function escH(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function onlyDigits(s) {
    return String(s == null ? '' : s).replace(/\D+/g, '');
  }

  function formatCPF(raw) {
    const d = onlyDigits(raw).slice(0, 11);
    if (d.length <= 3) return d;
    if (d.length <= 6) return d.slice(0, 3) + '.' + d.slice(3);
    if (d.length <= 9) return d.slice(0, 3) + '.' + d.slice(3, 6) + '.' + d.slice(6);
    return d.slice(0, 3) + '.' + d.slice(3, 6) + '.' + d.slice(6, 9) + '-' + d.slice(9);
  }

  function maskCPF(raw) {
    const d = onlyDigits(raw);
    if (d.length !== 11) return '***.***.***-**';
    return `***.${d.slice(3, 6)}.***-${d.slice(9)}`;
  }

  function validateCPF(raw) {
    const d = onlyDigits(raw);
    if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
    let sum = 0;
    for (let i = 0; i < 9; i++) sum += Number(d[i]) * (10 - i);
    let r1 = (sum * 10) % 11;
    if (r1 === 10) r1 = 0;
    if (r1 !== Number(d[9])) return false;
    sum = 0;
    for (let i = 0; i < 10; i++) sum += Number(d[i]) * (11 - i);
    let r2 = (sum * 10) % 11;
    if (r2 === 10) r2 = 0;
    return r2 === Number(d[10]);
  }

  function calcAge(birthISO, refDate) {
    if (!birthISO) return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(birthISO));
    if (!m) return null;
    const ref = refDate ? new Date(refDate) : new Date();
    let age = ref.getFullYear() - Number(m[1]);
    const mo = ref.getMonth() + 1 - Number(m[2]);
    if (mo < 0 || (mo === 0 && ref.getDate() < Number(m[3]))) age--;
    return age;
  }

  function fmtDateBR(iso) {
    if (!iso) return '';
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso));
    return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso);
  }

  function fmtMoneyBR(val) {
    const num = Number(val) || 0;
    return 'R$ ' + num.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  // ── CONVERSORES POR EXTENSO (PADRÃO DAS ATAS DA IBJP) ──
  const UNID = ['', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez', 'onze', 'doze', 'treze', 'catorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove'];
  const DEZ = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];
  const CENT = ['', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos', 'setecentos', 'oitocentos', 'novecentos'];

  function trioPorExtenso(n) {
    n = Math.floor(Math.abs(n)) % 1000;
    if (n === 0) return '';
    if (n === 100) return 'cem';
    const c = Math.floor(n / 100);
    const r = n % 100;
    const parts = [];
    if (c) parts.push(CENT[c]);
    if (r > 0 && r < 20) parts.push(UNID[r]);
    else if (r >= 20) {
      const d = Math.floor(r / 10);
      const u = r % 10;
      parts.push(u ? `${DEZ[d]} e ${UNID[u]}` : DEZ[d]);
    }
    return parts.join(' e ');
  }

  function inteiroPorExtenso(n) {
    n = Math.floor(Math.abs(Number(n) || 0));
    if (n === 0) return 'zero';
    const milhoes = Math.floor(n / 1000000);
    const milhares = Math.floor((n % 1000000) / 1000);
    const resto = n % 1000;
    const parts = [];
    if (milhoes) parts.push(milhoes === 1 ? 'um milhão' : `${trioPorExtenso(milhoes)} milhões`);
    if (milhares) parts.push(milhares === 1 ? 'mil' : `${trioPorExtenso(milhares)} mil`);
    if (resto) parts.push(trioPorExtenso(resto));
    if (parts.length > 1 && resto > 0 && (resto < 100 || resto % 100 === 0)) {
      const last = parts.pop();
      return parts.join(', ') + ' e ' + last;
    }
    return parts.join(', ');
  }

  function valorPorExtenso(val) {
    const num = Math.round((Number(val) || 0) * 100);
    const neg = num < 0;
    const abs = Math.abs(num);
    const reais = Math.floor(abs / 100);
    const centavos = abs % 100;
    const parts = [];
    if (reais > 0) parts.push(`${inteiroPorExtenso(reais)} ${reais === 1 ? 'real' : 'reais'}`);
    if (centavos > 0) parts.push(`${inteiroPorExtenso(centavos)} ${centavos === 1 ? 'centavo' : 'centavos'}`);
    if (!parts.length) return 'zero reais';
    return (neg ? 'menos ' : '') + parts.join(' e ');
  }

  function dataPorExtenso(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    if (!m) return String(iso || '');
    const ano = Number(m[1]);
    const mes = Number(m[2]);
    const dia = Number(m[3]);
    const diaTxt = dia === 1 ? 'primeiro' : inteiroPorExtenso(dia);
    return `dia ${diaTxt} do mês de ${MESES[mes - 1] || ''} do ano de ${inteiroPorExtenso(ano)}`;
  }

  function horaPorExtenso(hhmm) {
    const m = /^(\d{1,2}):(\d{2})/.exec(String(hhmm || ''));
    if (!m) return String(hhmm || '');
    const h = Number(m[1]);
    const min = Number(m[2]);
    const hTxt = h === 1 ? 'uma hora' : h === 2 ? 'duas horas' : `${inteiroPorExtenso(h)} horas`;
    if (min === 0) return hTxt;
    const mTxt = min === 1 ? 'um minuto' : `${inteiroPorExtenso(min)} minutos`;
    return `${hTxt} e ${mTxt}`;
  }

  // ── BRANDING DINÂMICO ──
  function hexToRgb(hex) {
    const h = String(hex || '#8B1E1A').replace('#', '');
    const full = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
    const n = parseInt(full, 16);
    if (Number.isNaN(n)) return [139, 30, 26];
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function darkenHex(hex, ratio) {
    const [r, g, b] = hexToRgb(hex);
    const f = Math.max(0, 1 - ratio);
    return '#' + [r, g, b].map(v => pad(Math.round(v * f).toString(16))).join('');
  }

  function applyBranding(cfg) {
    if (!cfg) return;
    const root = document.documentElement;
    const pri = cfg.primaryColor || '#8B1E1A';
    const dark = cfg.primaryDark || darkenHex(pri, 0.36);
    const acc = cfg.accentColor || '#DF5A2B';
    root.style.setProperty('--brand', pri);
    root.style.setProperty('--brand-dark', dark);
    root.style.setProperty('--brand-accent', acc);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', pri);
  }

  // ── API TRANSPORT (SIMULADOR LOCAL OU GAS /exec SEM PREFLIGHT CORS) ──
  function resolveApiBase() {
    const cfg = global.ATA_IBJP_CONFIG || {};
    const isLocal = location.hostname === '127.0.0.1' || location.hostname === 'localhost';
    if (isLocal && !cfg.FORCE_GAS_IN_LOCAL) return '/api';
    if (cfg.GAS_EXEC_URL) return cfg.GAS_EXEC_URL;
    const params = new URLSearchParams(location.search);
    if (params.get('api')) return params.get('api');
    return '/api';
  }

  function isGasUrl(url) {
    return /^https:\/\/script\.google(usercontent)?\.com\//i.test(String(url || ''));
  }

  const ADMIN_TOKEN_KEY = 'ata-ibjp-admin-token';
  const MEMBER_SESSION_KEY = 'ata-ibjp-member-session';

  function getAdminToken() {
    return sessionStorage.getItem(ADMIN_TOKEN_KEY) || localStorage.getItem(ADMIN_TOKEN_KEY) || '';
  }

  function setAdminToken(token, remember) {
    sessionStorage.removeItem(ADMIN_TOKEN_KEY);
    localStorage.removeItem(ADMIN_TOKEN_KEY);
    if (!token) return;
    if (remember) localStorage.setItem(ADMIN_TOKEN_KEY, token);
    else sessionStorage.setItem(ADMIN_TOKEN_KEY, token);
  }

  function getMemberSession() {
    try {
      return JSON.parse(sessionStorage.getItem(MEMBER_SESSION_KEY) || localStorage.getItem(MEMBER_SESSION_KEY) || 'null');
    } catch (_) {
      return null;
    }
  }

  function setMemberSession(sess) {
    sessionStorage.removeItem(MEMBER_SESSION_KEY);
    localStorage.removeItem(MEMBER_SESSION_KEY);
    if (!sess) return;
    sessionStorage.setItem(MEMBER_SESSION_KEY, JSON.stringify(sess));
  }

  // ── INDICADOR GLOBAL DE CARREGAMENTO NA NUVEM ──
  const ACTION_LABELS = {
    login: 'Autenticando na secretaria...',
    admin_bootstrap: 'Carregando painel da assembleia...',
    member_auth: 'Validando cadastro do membro...',
    registrar_presenca: 'Registrando presença com auditoria...',
    registrar_voto: 'Computando voto com sigilo...',
    mesario_presenca: 'Registrando presença via Modo Mesário...',
    mesario_voto: 'Registrando voto assistido...',
    save_membro: 'Salvando membro na planilha...',
    import_membros: 'Importando lista de membros...',
    save_assembleia: 'Salvando dados da assembleia...',
    set_assembleia_status: 'Atualizando status da assembleia...',
    save_pauta: 'Salvando pauta...',
    set_pauta_status: 'Atualizando votação da pauta...',
    save_config: 'Salvando configurações...',
    gerar_rascunho_ata: 'Gerando rascunho oficial da Ata...',
    revisar_ata_ia: 'Revisando texto da Ata com Gemini IA...',
    gerar_pdf_ata: 'Gerando PDF oficial com Hash SHA-256...'
  };

  let _busyCount = 0;
  function setGlobalBusy(active, label) {
    try {
      let bar = document.getElementById('globalCloudBar');
      let pill = document.getElementById('globalCloudPill');
      if (!bar && document.body) {
        bar = document.createElement('div');
        bar.id = 'globalCloudBar';
        bar.className = 'cloud-bar';
        document.body.appendChild(bar);
      }
      if (!pill && document.body) {
        pill = document.createElement('div');
        pill.id = 'globalCloudPill';
        pill.className = 'cloud-pill';
        pill.innerHTML = '<span class="cloud-spin"></span><span id="globalCloudTxt">Processando...</span>';
        document.body.appendChild(pill);
      }
      if (active) {
        _busyCount++;
        const txt = document.getElementById('globalCloudTxt');
        if (txt && label) txt.textContent = label;
        if (bar) bar.classList.add('on');
        if (pill) pill.classList.add('on');
      } else {
        _busyCount = Math.max(0, _busyCount - 1);
        if (_busyCount === 0) {
          if (bar) bar.classList.remove('on');
          if (pill) pill.classList.remove('on');
        }
      }
    } catch (_) {}
  }

  function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

  async function apiGet(action, params, opts) {
    const base = resolveApiBase();
    const qs = new URLSearchParams(Object.assign({ action: action || 'public_state' }, params || {}));
    const url = base + (base.includes('?') ? '&' : '?') + qs.toString();
    const silent = opts && opts.silent;
    if (!silent) setGlobalBusy(true, 'Sincronizando assembleia...');
    try {
      const res = await fetch(url, { method: 'GET', cache: 'no-store' });
      if (!res.ok) throw new Error(`Erro HTTP ${res.status}`);
      const data = await res.json();
      if (data && data.ok === false) throw new Error(data.error || 'Erro ao consultar dados');
      return data;
    } finally {
      if (!silent) setGlobalBusy(false);
    }
  }

  async function apiPost(action, payload, opts) {
    const base = resolveApiBase();
    const token = (opts && opts.token) || getAdminToken();
    const maxRetries = (opts && opts.retries != null) ? opts.retries : 5;
    const silent = opts && opts.silent;
    const body = JSON.stringify({ action, token, payload: payload || {} });
    if (!silent) setGlobalBusy(true, ACTION_LABELS[action] || 'Processando na nuvem...');

    try {
      let attempt = 0;
      while (true) {
        attempt++;
        let res;
        try {
          res = await fetch(base, {
            method: 'POST',
            headers: { 'Content-Type': isGasUrl(base) ? 'text/plain;charset=utf-8' : 'application/json' },
            body
          });
        } catch (netErr) {
          if (attempt <= maxRetries) {
            await sleep(500 * attempt + Math.floor(Math.random() * 600));
            continue;
          }
          throw netErr;
        }
        if ((res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504) && attempt <= maxRetries) {
          await sleep(550 * attempt + Math.floor(Math.random() * 650));
          continue;
        }
        if (!res.ok) throw new Error(`Erro HTTP ${res.status}`);
        const data = await res.json();
        if (data && data.ok === false) {
          // Retry automático com jitter se o LockService estiver em pico (60-100 membros clicando juntos)
          if (data.retryable && attempt <= maxRetries) {
            await sleep(450 * attempt + Math.floor(Math.random() * 550));
            continue;
          }
          throw new Error(data.error || 'Erro na operação');
        }
        return data;
      }
    } finally {
      if (!silent) setGlobalBusy(false);
    }
  }

  // Captura opcional de IP público (para trilha de auditoria MP 2.200-2/2001 no GAS)
  let _cachedIp = null;
  async function detectPublicIp() {
    if (_cachedIp) return _cachedIp;
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const tid = ctrl ? setTimeout(() => ctrl.abort(), 2200) : null;
    try {
      const r = await fetch('https://api.ipify.org?format=json', { signal: ctrl ? ctrl.signal : undefined });
      const j = await r.json();
      if (j && j.ip) _cachedIp = String(j.ip);
    } catch (_) {
      _cachedIp = '';
    } finally {
      if (tid) clearTimeout(tid);
    }
    return _cachedIp || '';
  }

  function requestGeoLocation(timeoutMs) {
    return new Promise(resolve => {
      if (!navigator.geolocation) return resolve({ latitude: '', longitude: '' });
      navigator.geolocation.getCurrentPosition(
        pos => resolve({
          latitude: Number(pos.coords.latitude.toFixed(6)),
          longitude: Number(pos.coords.longitude.toFixed(6))
        }),
        () => resolve({ latitude: '', longitude: '' }),
        { enableHighAccuracy: false, timeout: timeoutMs || 3500, maximumAge: 60000 }
      );
    });
  }

  function toast(message, type, duration) {
    let wrap = document.querySelector('.toast-wrap');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.className = 'toast-wrap';
      document.body.appendChild(wrap);
    }
    const el = document.createElement('div');
    el.className = `toast ${type || 'ok'}`;
    el.textContent = message;
    wrap.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity .22s';
      setTimeout(() => el.remove(), 240);
    }, duration || 3600);
  }

  function openWhatsApp(text) {
    // Mantém TODOS os emojis oficiais do WhatsApp e todas as quebras de linha (\n) 100% íntegros!
    const msg = String(text || '').replace(/\r\n/g, '\n').trim();
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(msg).catch(() => {});
      }
    } catch (_) {}
    const isMobile = /Android|iPhone|iPad|iPod|Windows Phone/i.test(navigator.userAgent || '');
    // No computador, abrir direto em web.whatsapp.com/send evita a página intermediária do api.whatsapp.com
    // que pode corromper emojis ou quebras de linha no redirecionamento do Windows.
    const base = isMobile ? 'https://api.whatsapp.com/send?text=' : 'https://web.whatsapp.com/send?text=';
    window.open(base + encodeURIComponent(msg), '_blank', 'noopener');
    toast('WhatsApp aberto! Mensagem com ícones e quebras também copiada (Ctrl+V).', 'ok', 4200);
  }

  global.ATA = {
    MESES, MESES_CAP,
    pad, escH, onlyDigits, formatCPF, maskCPF, validateCPF, calcAge,
    fmtDateBR, fmtMoneyBR,
    inteiroPorExtenso, valorPorExtenso, dataPorExtenso, horaPorExtenso,
    applyBranding, darkenHex,
    resolveApiBase, isGasUrl,
    getAdminToken, setAdminToken, getMemberSession, setMemberSession,
    apiGet, apiPost, detectPublicIp, requestGeoLocation, toast, openWhatsApp
  };
})(window);
