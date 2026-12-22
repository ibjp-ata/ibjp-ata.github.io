/**
 * Simulador Local — Sistema de Assembleias e Atas IBJP
 * - Zero dependências externas (Node.js >= 18 nativo)
 * - Espelha 100% da API do Google Apps Script (gas/Codigo.gs) em http://127.0.0.1:3040
 * - Persiste dados localmente em data/db-local.json
 * - Implementa fila de Lock (equivalente ao LockService), HMAC-SHA256 e Hash SHA-256 nativo
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || 3040);
const ROOT_DIR = path.resolve(__dirname, '..');
const SITE_DIR = path.join(ROOT_DIR, 'site');
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT_DIR, 'data');
const SEED_PATH = process.env.SEED_PATH ? path.resolve(process.env.SEED_PATH) : path.join(DATA_DIR, 'seed-inicial.json');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_PATH = path.join(DATA_DIR, 'db-local.json');
const SECRETS_PATH = path.join(DATA_DIR, 'secrets-local.json');

const HASH_ITER = 2000;
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf'
};

// ── SECRETS (ESPELHO DE ScriptProperties — NUNCA EXPOSTO NO DB/PLANILHA) ─────
function loadSecrets() {
  if (fs.existsSync(SECRETS_PATH)) {
    try { return JSON.parse(fs.readFileSync(SECRETS_PATH, 'utf8')); } catch (_) {}
  }
  const s = {
    pepper: crypto.randomBytes(32).toString('hex'),
    pautaSalts: {},
    geminiApiKey: '',
    geminiModel: 'auto'
  };
  fs.writeFileSync(SECRETS_PATH, JSON.stringify(s, null, 2), 'utf8');
  return s;
}

function saveSecrets(s) {
  fs.writeFileSync(SECRETS_PATH, JSON.stringify(s, null, 2), 'utf8');
}

const secrets = loadSecrets();

// ── CRIPTOGRAFIA (SHA-256 & HMAC-SHA256 IDÊNTICOS AO GAS) ────────────────────
function sha256Hex(txt) {
  return crypto.createHash('sha256').update(String(txt || ''), 'utf8').digest('hex');
}

function hashSenha(plain) {
  const salt = crypto.randomBytes(8).toString('hex');
  let cur = salt + ':' + plain;
  for (let i = 0; i < HASH_ITER; i++) {
    cur = crypto.createHmac('sha256', secrets.pepper).update(cur, 'utf8').digest('hex');
  }
  return 'HMACv2$' + salt + '$' + cur;
}

function verificarSenha(plain, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'HMACv2') return false;
  let cur = parts[1] + ':' + plain;
  for (let i = 0; i < HASH_ITER; i++) {
    cur = crypto.createHmac('sha256', secrets.pepper).update(cur, 'utf8').digest('hex');
  }
  return cur === parts[2];
}

function getPautaSalt(pautaId) {
  if (!secrets.pautaSalts[pautaId]) {
    secrets.pautaSalts[pautaId] = crypto.randomBytes(24).toString('hex');
    saveSecrets(secrets);
  }
  return secrets.pautaSalts[pautaId];
}

function gerarTokenVotoUnico(assembleiaId, pautaId, membroId) {
  return sha256Hex(`${assembleiaId}|${pautaId}|${membroId}|${getPautaSalt(pautaId)}`);
}

const PERMISSOES_LISTA = [
  'gerir_assembleias', 'gerir_membros', 'modo_mesario', 'gerir_ata_pdf',
  'gerir_config', 'gerir_operadores', 'ver_auditoria', 'receber_email_otp'
];

function defaultPerfis() {
  return [
    {
      id: 'admin', nome: 'Administrador',
      descricao: 'Acesso total ao sistema, configurações, perfis, operadores e e-mails OTP.',
      sistema: true,
      perms: { gerir_assembleias: true, gerir_membros: true, modo_mesario: true, gerir_ata_pdf: true, gerir_config: true, gerir_operadores: true, ver_auditoria: true, receber_email_otp: true }
    },
    {
      id: 'secretaria', nome: 'Secretaria',
      descricao: 'Gerencia membros, assembleias, pautas, atas/PDF e configurações da igreja.',
      sistema: true,
      perms: { gerir_assembleias: true, gerir_membros: true, modo_mesario: true, gerir_ata_pdf: true, gerir_config: true, gerir_operadores: false, ver_auditoria: true, receber_email_otp: true }
    },
    {
      id: 'mesario', nome: 'Mesário (Apoio Presencial)',
      descricao: 'Acesso simplificado para presença e voto assistido (sem disparo de e-mail automático).',
      sistema: true,
      perms: { gerir_assembleias: false, gerir_membros: false, modo_mesario: true, gerir_ata_pdf: false, gerir_config: false, gerir_operadores: false, ver_auditoria: false, receber_email_otp: false }
    }
  ];
}

function normalizarPerms(raw) {
  const out = {};
  PERMISSOES_LISTA.forEach(k => { out[k] = Boolean(raw && raw[k]); });
  return out;
}

function getPerfis() {
  if (!Array.isArray(db.perfis) || !db.perfis.length) {
    db.perfis = defaultPerfis();
    saveDb(db);
  }
  return db.perfis;
}

function resolverPerfil(perfilId) {
  const pid = String(perfilId || '').trim().toLowerCase();
  const found = getPerfis().find(p => p.id.toLowerCase() === pid);
  if (found) {
    if (found.id === 'admin') return Object.assign({}, found, { perms: defaultPerfis()[0].perms });
    return Object.assign({}, found, { perms: normalizarPerms(found.perms) });
  }
  return defaultPerfis()[2];
}

function temPermissao(sess, perm) {
  if (!sess) return false;
  if (sess.perfil === 'admin') return true;
  const p = resolverPerfil(sess.perfil);
  return Boolean(p && p.perms && p.perms[perm]);
}

// ── PERSISTÊNCIA LOCAL (ESPELHO DAS 9 ABAS DO GOOGLE SHEETS) ─────────────────
function initDb() {
  if (fs.existsSync(DB_PATH)) {
    try { return JSON.parse(fs.readFileSync(DB_PATH, 'utf8')); } catch (_) {}
  }
  const seed = JSON.parse(fs.readFileSync(SEED_PATH, 'utf8'));
  const db = {
    config: seed.config,
    usuarios_admin: (seed.usuarios_admin || []).map(u => {
      const copy = Object.assign({}, u);
      const plain = copy.password_plain_seed || 'ibjp2026';
      delete copy.password_plain_seed;
      copy.password_hash = hashSenha(plain);
      return copy;
    }),
    membros: seed.membros || [],
    assembleias: seed.assembleias || [],
    pautas: seed.pautas || [],
    presencas: seed.presencas || [],
    votos: seed.votos || [],
    apreciacoes: seed.apreciacoes || [],
    auditoria: seed.auditoria || []
  };
  saveDb(db);
  return db;
}

function saveDb(db) {
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2), 'utf8');
}

const db = initDb();

// ── MUTEX ASYNC (ESPELHO DE LockService.getScriptLock) ───────────────────────
let lockChain = Promise.resolve();
function withLock(fn) {
  const next = lockChain.then(() => fn());
  lockChain = next.catch(() => {});
  return next;
}

// ── SESSÕES E OTP EM MEMÓRIA (ESPELHO DE CacheService) ───────────────────────
const adminSessions = new Map();
const adminOtps = new Map();
const memberSessions = new Map();
const memberOtps = new Map();
const loginAttempts = new Map();

// ── UTILITÁRIOS DE DATA/HORA BRASÍLIA E EXTENSOS ─────────────────────────────
function agoraBrasiliaISO() {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
  });
  return fmt.format(now).replace(' ', 'T') + '-03:00';
}

function horaBrasiliaHHMM() {
  return agoraBrasiliaISO().slice(11, 16);
}

function onlyDigits(s) { return String(s == null ? '' : s).replace(/\D+/g, ''); }
function maskCpf(raw) { const d = onlyDigits(raw); return d.length === 11 ? `***.${d.slice(3, 6)}.***-${d.slice(9)}` : '***.***.***-**'; }
function parseJsonSafe(s, fb) { try { return typeof s === 'string' ? JSON.parse(s) : (s || fb); } catch (_) { return fb; } }

function calcAge(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  if (!m) return null;
  const now = new Date();
  let age = now.getFullYear() - Number(m[1]);
  const mo = now.getMonth() + 1 - Number(m[2]);
  if (mo < 0 || (mo === 0 && now.getDate() < Number(m[3]))) age--;
  return age;
}

function mergeDeep(target, source) {
  const out = JSON.parse(JSON.stringify(target || {}));
  Object.keys(source || {}).forEach(k => {
    if (source[k] && typeof source[k] === 'object' && !Array.isArray(source[k]) && out[k] && typeof out[k] === 'object') {
      out[k] = mergeDeep(out[k], source[k]);
    } else if (source[k] !== undefined) {
      out[k] = source[k];
    }
  });
  return out;
}

function fmtMoney(v) {
  const n = (Number(v) || 0).toFixed(2).split('.');
  return 'R$ ' + n[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + n[1];
}

function inteiroPorExtenso(n) {
  const U = ['', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez', 'onze', 'doze', 'treze', 'catorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove'];
  const D = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];
  const C = ['', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos', 'setecentos', 'oitocentos', 'novecentos'];
  function trio(x) {
    x = Math.floor(Math.abs(x)) % 1000;
    if (!x) return '';
    if (x === 100) return 'cem';
    const c = Math.floor(x / 100), r = x % 100, arr = [];
    if (c) arr.push(C[c]);
    if (r > 0 && r < 20) arr.push(U[r]);
    else if (r >= 20) { const d = Math.floor(r / 10), u = r % 10; arr.push(u ? `${D[d]} e ${U[u]}` : D[d]); }
    return arr.join(' e ');
  }
  n = Math.floor(Math.abs(Number(n) || 0));
  if (!n) return 'zero';
  const mi = Math.floor(n / 1000000), mil = Math.floor((n % 1000000) / 1000), r = n % 1000, parts = [];
  if (mi) parts.push(mi === 1 ? 'um milhão' : `${trio(mi)} milhões`);
  if (mil) parts.push(mil === 1 ? 'mil' : `${trio(mil)} mil`);
  if (r) parts.push(trio(r));
  if (parts.length > 1 && r > 0 && (r < 100 || r % 100 === 0)) { const last = parts.pop(); return parts.join(', ') + ' e ' + last; }
  return parts.join(', ');
}

function valorPorExtenso(v) {
  const tot = Math.round((Number(v) || 0) * 100);
  const abs = Math.abs(tot), r = Math.floor(abs / 100), c = abs % 100, p = [];
  if (r > 0) p.push(`${inteiroPorExtenso(r)} ${r === 1 ? 'real' : 'reais'}`);
  if (c > 0) p.push(`${inteiroPorExtenso(c)} ${c === 1 ? 'centavo' : 'centavos'}`);
  return !p.length ? 'zero reais' : `${tot < 0 ? 'menos ' : ''}${p.join(' e ')}`;
}

function dataPorExtenso(iso) {
  const M = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  if (!m) return String(iso || '');
  const dia = Number(m[3]);
  return `dia ${dia === 1 ? 'primeiro' : inteiroPorExtenso(dia)} do mês de ${M[Number(m[2]) - 1] || ''} do ano de ${inteiroPorExtenso(Number(m[1]))}`;
}

function horaPorExtenso(hhmm) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(hhmm || ''));
  if (!m) return String(hhmm || '');
  const h = Number(m[1]), min = Number(m[2]);
  const ht = h === 1 ? 'uma hora' : h === 2 ? 'duas horas' : `${inteiroPorExtenso(h)} horas`;
  if (!min) return ht;
  return `${ht} e ${min === 1 ? 'um minuto' : `${inteiroPorExtenso(min)} minutos`}`;
}

function addAudit(ator, perfil, categoria, acao, alvo, status, detalhe, ip) {
  db.auditoria.push({
    timestamp_brasilia: agoraBrasiliaISO(),
    ator, perfil, categoria, acao, alvo, status,
    detalhe: String(detalhe || '').slice(0, 300),
    ip_address: String(ip || '')
  });
  if (db.auditoria.length > 500) db.auditoria = db.auditoria.slice(-500);
}

// ── HANDLERS DA API (100% PARIDADE COM gas/Codigo.gs) ────────────────────────
function getPublicState() {
  const cfg = db.config;
  const ativos = db.membros.filter(m => m.status_ativo !== false);
  const ativa = db.assembleias.find(a => a.status === 'aberta')
    || db.assembleias.find(a => a.status === 'agendada')
    || db.assembleias[db.assembleias.length - 1]
    || null;

  let presencasCount = 0;
  let pautasPub = [];
  if (ativa) {
    presencasCount = db.presencas.filter(p => p.assembleia_id === ativa.id).length;
    const votosAll = db.votos.filter(v => v.assembleia_id === ativa.id);
    const pautas = db.pautas
      .filter(p => p.assembleia_id === ativa.id)
      .sort((a, b) => Number(a.ordem || 0) - Number(b.ordem || 0));

    pautasPub = pautas.map(p => {
      const opcoes = parseJsonSafe(p.opcoes_json, []);
      const vPauta = votosAll.filter(v => v.pauta_id === p.id);
      const contagem = {};
      opcoes.forEach(o => { contagem[o] = 0; });
      vPauta.forEach(v => { contagem[v.opcao_escolhida] = (contagem[v.opcao_escolhida] || 0) + 1; });
      return {
        id: p.id,
        ordem: Number(p.ordem || 0),
        categoria: p.categoria,
        titulo: p.titulo,
        descricao: p.descricao,
        tipo_voto: p.tipo_voto,
        regra_aprovacao: p.regra_aprovacao,
        somente_maiores_18: Boolean(p.somente_maiores_18),
        opcoes,
        status: p.status,
        total_votos: vPauta.length,
        contagem,
        resultado_resumo: p.resultado_resumo || ''
      };
    });
  }

  const totalAtivos = ativos.length;
  const est = cfg.estatuto || {};
  const quorum1aPct = ativa && ativa.tipo === 'extraordinaria' ? (est.quorumExtraordinaria1aPct || 50) : (est.quorumOrdinaria1aPct || 25);
  const quorum1aMin = ativa && ativa.tipo === 'extraordinaria'
    ? Math.floor(totalAtivos / 2) + 1
    : Math.ceil(totalAtivos * (quorum1aPct / 100));

  return {
    ok: true,
    mode: 'local-simulator',
    version: '1.0.0',
    now_brasilia: agoraBrasiliaISO(),
    branding: {
      churchName: cfg.churchName,
      shortName: cfg.shortName,
      cityState: cfg.cityState,
      address: cfg.address,
      primaryColor: cfg.primaryColor,
      primaryDark: cfg.primaryDark,
      accentColor: cfg.accentColor,
      defaultTheme: cfg.defaultTheme,
      logoLight: cfg.logoLight,
      logoDark: cfg.logoDark,
      publicUrl: cfg.publicUrl || ''
    },
    estatuto: {
      quorum1aPct,
      quorum1aMin,
      quorum2aExtraMin: Math.ceil(totalAtivos / 3),
      intervalo2aChamadaMin: est.intervalo2aChamadaMin || 30,
      idadeMaioridadeCivil: est.idadeMaioridadeCivil || 18,
      exigirGeolocalizacao: Boolean(est.exigirGeolocalizacao)
    },
    membros_ativos_total: totalAtivos,
    assembleia: ativa ? {
      id: ativa.id,
      numero_ata: Number(ativa.numero_ata || 0),
      tipo: ativa.tipo,
      titulo: ativa.titulo,
      data_assembleia: ativa.data_assembleia,
      hora_1a_chamada: ativa.hora_1a_chamada,
      hora_2a_chamada: ativa.hora_2a_chamada,
      modalidade: ativa.modalidade,
      modo_validacao: ativa.modo_validacao || 'cpf_nasc_pin',
      local_endereco: ativa.local_endereco,
      presidente_nome: ativa.presidente_nome,
      secretario_nome: ativa.secretario_nome,
      token_qrcode: ativa.token_qrcode,
      status: ativa.status,
      presencas_count: presencasCount,
      modo_teste: Boolean(ativa.modo_teste),
      hash_conteudo_sha256: ativa.hash_conteudo_sha256 || '',
      pdf_url: ativa.pdf_url || ''
    } : null,
    pautas: pautasPub
  };
}

function handleMemberAuth(payload) {
  const cpf = onlyDigits(payload.cpf);
  const assembleiaId = String(payload.assembleia_id || '').trim();
  const dataNasc = String(payload.data_nascimento || '').trim().slice(0, 10);
  const pinSessao = String(payload.codigo_sessao_pin || '').trim();
  const otpCodigo = String(payload.otp_codigo || '').trim();

  if (cpf.length !== 11) return { ok: false, error: 'Informe um CPF válido com 11 dígitos.' };
  const asm = db.assembleias.find(a => assembleiaId ? a.id === assembleiaId : a.status === 'aberta');
  if (!asm || asm.status !== 'aberta') return { ok: false, error: 'Nenhuma assembleia aberta no momento.' };

  const membro = db.membros.find(m => onlyDigits(m.cpf) === cpf);
  if (!membro) return { ok: false, error: 'CPF não encontrado no rol de membros da IBJP. Procure a Mesa da Secretaria.' };
  if (membro.status_ativo === false) return { ok: false, error: 'Cadastro inativo. Procure a Mesa da Secretaria.' };

  const modo = asm.modo_validacao || 'cpf_nasc_pin';
  if (modo === 'otp_email') {
    const k = `${asm.id}_${membro.id}`;
    const saved = memberOtps.get(k);
    if (!saved || saved.code !== otpCodigo || Date.now() > saved.exp) {
      return { ok: false, error: 'Código OTP inválido ou expirado.' };
    }
    memberOtps.delete(k);
  } else {
    if (!pinSessao || pinSessao !== String(asm.codigo_sessao_pin || '').trim()) {
      return { ok: false, error: 'Código da sessão incorreto. Confira o código de 6 dígitos no Telão.' };
    }
    const nascCad = String(membro.data_nascimento || '').trim().slice(0, 10);
    if (nascCad && dataNasc !== nascCad) {
      return { ok: false, error: 'Data de nascimento não confere com o cadastro da secretaria.' };
    }
  }

  const jaPresente = db.presencas.find(p => p.assembleia_id === asm.id && p.membro_id === membro.id);
  const pautas = db.pautas.filter(p => p.assembleia_id === asm.id);
  const tokenSet = new Set(db.votos.filter(v => v.assembleia_id === asm.id).map(v => v.token_controle_unico));
  const pautasVotadas = pautas
    .filter(p => tokenSet.has(gerarTokenVotoUnico(asm.id, p.id, membro.id)))
    .map(p => p.id);

  const idade = calcAge(membro.data_nascimento);
  const memberToken = crypto.randomBytes(20).toString('hex');
  const sessObj = {
    membro_id: membro.id,
    membro_nome: membro.nome_completo,
    cpf_mascarado: maskCpf(cpf),
    assembleia_id: asm.id,
    metodo_validacao: modo,
    idade,
    maior_18: idade === null ? true : idade >= 18,
    exp: Date.now() + 6 * 3600 * 1000
  };
  memberSessions.set(memberToken, sessObj);

  return {
    ok: true,
    member_token: memberToken,
    membro: {
      id: membro.id,
      nome_completo: membro.nome_completo,
      cpf_mascarado: maskCpf(cpf),
      cargo_igreja: membro.cargo_igreja || 'Membro',
      maior_18: sessObj.maior_18
    },
    ja_presente: Boolean(jaPresente),
    presenca_timestamp: jaPresente ? jaPresente.timestamp_brasilia : '',
    pautas_votadas: pautasVotadas
  };
}

function handleMemberRequestOtp(payload) {
  const cpf = onlyDigits(payload.cpf);
  const assembleiaId = String(payload.assembleia_id || '').trim();
  const m = db.membros.find(x => onlyDigits(x.cpf) === cpf && x.status_ativo !== false);
  if (!m) return { ok: false, error: 'Membro ativo não encontrado.' };
  const code = String(Math.floor(100000 + Math.random() * 900000));
  memberOtps.set(`${assembleiaId}_${m.id}`, { code, exp: Date.now() + 15 * 60 * 1000 });
  console.log(`[SIMULADOR OTP] Membro ${m.nome_completo}: código ${code}`);
  return { ok: true, message: `Código OTP gerado no simulador local (ver console do servidor): ${code}`, dev_otp: code };
}

function handleRegistrarPresenca(payload, clientIp) {
  const sess = memberSessions.get(String(payload.member_token || ''));
  if (!sess || Date.now() > sess.exp) return { ok: false, authRequired: true, error: 'Sessão de membro expirada.' };

  const asm = db.assembleias.find(a => a.id === sess.assembleia_id);
  if (!asm || asm.status !== 'aberta') return { ok: false, error: 'Assembleia encerrada para presença.' };

  const existente = db.presencas.find(p => p.assembleia_id === asm.id && p.membro_id === sess.membro_id);
  if (existente) return { ok: true, already: true, presenca: existente };

  const row = {
    id: 'pre-' + crypto.randomBytes(6).toString('hex'),
    assembleia_id: asm.id,
    membro_id: sess.membro_id,
    membro_nome: sess.membro_nome,
    cpf_mascarado: sess.cpf_mascarado,
    metodo_validacao: sess.metodo_validacao,
    timestamp_brasilia: agoraBrasiliaISO(),
    ip_address: String(payload.ip_address || clientIp || '127.0.0.1').slice(0, 64),
    user_agent: String(payload.user_agent || 'Simulador').slice(0, 260),
    latitude: payload.latitude !== undefined && payload.latitude !== '' ? String(payload.latitude) : '',
    longitude: payload.longitude !== undefined && payload.longitude !== '' ? String(payload.longitude) : '',
    registrado_por_mesario_id: '',
    mesario_nome: ''
  };
  db.presencas.push(row);
  asm.quorum_total = db.presencas.filter(p => p.assembleia_id === asm.id).length;
  addAudit(sess.membro_nome, 'membro', 'presenca', 'CHECKIN_MEMBRO', asm.id, 'ok', 'Método: ' + row.metodo_validacao, row.ip_address);
  saveDb(db);
  return { ok: true, already: false, presenca: row };
}

function handleRegistrarVoto(payload) {
  const sess = memberSessions.get(String(payload.member_token || ''));
  if (!sess || Date.now() > sess.exp) return { ok: false, authRequired: true, error: 'Sessão expirada.' };

  const pauta = db.pautas.find(p => p.id === String(payload.pauta_id || '') && p.assembleia_id === sess.assembleia_id);
  if (!pauta || pauta.status !== 'aberta') return { ok: false, error: 'Pauta não está aberta para votação.' };
  if (pauta.tipo_voto === 'informativo') return { ok: false, error: 'Pauta apenas informativa.' };
  if (pauta.somente_maiores_18 && !sess.maior_18) {
    return { ok: false, error: 'Conforme Art. 10, Parágrafo Único do Estatuto, apenas membros maiores de 18 anos votam nesta matéria.' };
  }

  const opcao = String(payload.opcao_escolhida || '').trim();
  const opcoes = parseJsonSafe(pauta.opcoes_json, []);
  if (!opcoes.includes(opcao)) return { ok: false, error: 'Opção de voto inválida.' };

  const presente = db.presencas.some(p => p.assembleia_id === sess.assembleia_id && p.membro_id === sess.membro_id);
  if (!presente) return { ok: false, error: 'Confirme sua presença na assembleia antes de votar.' };

  const tokenUnico = gerarTokenVotoUnico(sess.assembleia_id, pauta.id, sess.membro_id);
  if (db.votos.some(v => v.pauta_id === pauta.id && v.token_controle_unico === tokenUnico)) {
    return { ok: false, error: 'Seu voto nesta pauta já foi computado.' };
  }

  const isSecreto = pauta.tipo_voto === 'secreto';
  const voto = {
    id: 'vot-' + crypto.randomBytes(6).toString('hex'),
    assembleia_id: sess.assembleia_id,
    pauta_id: pauta.id,
    opcao_escolhida: opcao,
    timestamp_brasilia: agoraBrasiliaISO(),
    token_controle_unico: tokenUnico,
    via_mesario: false,
    votante_nominal: isSecreto ? '' : sess.membro_nome
  };
  db.votos.push(voto);
  saveDb(db);
  return {
    ok: true,
    pauta_id: pauta.id,
    recibo_token: tokenUnico.slice(0, 12).toUpperCase(),
    timestamp_brasilia: voto.timestamp_brasilia,
    sigilo_garantido: isSecreto
  };
}

function handleLoginAdmin(payload, clientIp) {
  const loginIn = String(payload.login || '').trim().toLowerCase();
  const passIn = String(payload.password || '');
  const att = loginAttempts.get(loginIn) || { count: 0, lockedUntil: 0 };
  if (att.lockedUntil && Date.now() < att.lockedUntil) {
    return { ok: false, error: 'Conta temporariamente bloqueada após 5 tentativas incorretas.' };
  }
  const u = db.usuarios_admin.find(x => x.ativo !== false && (String(x.login).toLowerCase() === loginIn || String(x.email || '').toLowerCase() === loginIn));
  if (!u || !verificarSenha(passIn, u.password_hash)) {
    att.count++;
    if (att.count >= 5) att.lockedUntil = Date.now() + 5 * 60 * 1000;
    loginAttempts.set(loginIn, att);
    addAudit(loginIn || '(vazio)', 'anonimo', 'acesso', 'LOGIN_FALHA', loginIn, 'warn', `Tentativa ${att.count}/5`, clientIp);
    saveDb(db);
    return { ok: false, error: att.lockedUntil ? 'Bloqueado por 5 minutos.' : 'Usuário ou senha inválidos.' };
  }
  loginAttempts.delete(loginIn);
  u.last_login_at = agoraBrasiliaISO();
  const token = crypto.randomBytes(24).toString('hex');
  const pObj = resolverPerfil(u.perfil);
  const sess = {
    userId: u.id, nome: u.nome, login: u.login, email: u.email,
    perfil: u.perfil, perfilNome: pObj.nome, perms: pObj.perms,
    mustChangePassword: Boolean(u.must_change_password),
    exp: Date.now() + 6 * 3600 * 1000
  };
  adminSessions.set(token, sess);
  addAudit(u.nome, u.perfil, 'acesso', 'LOGIN_OK', u.login, 'ok', 'Acesso local', clientIp);
  saveDb(db);
  return { ok: true, token, session: sess };
}

function buildAdminBootstrap(sess) {
  const sessAtual = Object.assign({}, sess, { perms: resolverPerfil(sess.perfil).perms });
  const votosResumo = {};
  db.votos.forEach(v => {
    if (!votosResumo[v.pauta_id]) votosResumo[v.pauta_id] = { total: 0, contagem: {}, nominais: [] };
    votosResumo[v.pauta_id].total++;
    votosResumo[v.pauta_id].contagem[v.opcao_escolhida] = (votosResumo[v.pauta_id].contagem[v.opcao_escolhida] || 0) + 1;
    if (v.votante_nominal) {
      votosResumo[v.pauta_id].nominais.push({ nome: v.votante_nominal, opcao: v.opcao_escolhida, timestamp: v.timestamp_brasilia });
    }
  });
  const cfgCopy = JSON.parse(JSON.stringify(db.config));
  cfgCopy.integracoes = Object.assign({}, cfgCopy.integracoes, {
    geminiApiKeyConfigured: Boolean(secrets.geminiApiKey),
    geminiModel: secrets.geminiModel || 'auto'
  });
  return {
    ok: true,
    mode: 'local-simulator',
    version: '1.0.0',
    now_brasilia: agoraBrasiliaISO(),
    email_quota_remaining: 100,
    session: sessAtual,
    config: cfgCopy,
    perfis: getPerfis(),
    membros: db.membros,
    assembleias: db.assembleias,
    pautas: db.pautas,
    presencas: db.presencas,
    apreciacoes: db.apreciacoes || [],
    votos_resumo: votosResumo,
    usuarios_admin: temPermissao(sessAtual, 'gerir_operadores') ? db.usuarios_admin.map(u => ({
      id: u.id, membro_id: u.membro_id, nome: u.nome, email: u.email, login: u.login,
      perfil: u.perfil, ativo: u.ativo !== false, must_change_password: Boolean(u.must_change_password),
      last_login_at: u.last_login_at
    })) : [],
    auditoria: temPermissao(sessAtual, 'ver_auditoria') ? db.auditoria.slice(-200).reverse() : []
  };
}

function gerarRascunhoAtaLocal(assembleiaId) {
  const cfg = db.config;
  const asm = db.assembleias.find(a => a.id === assembleiaId);
  if (!asm) return { ok: false, error: 'Assembleia não encontrada.' };
  const presencas = db.presencas.filter(p => p.assembleia_id === asm.id);
  const pautas = db.pautas.filter(p => p.assembleia_id === asm.id).sort((a, b) => Number(a.ordem || 0) - Number(b.ordem || 0));
  const votos = db.votos.filter(v => v.assembleia_id === asm.id);
  const layout = cfg.ataLayout || {};
  const tipoLabel = asm.tipo === 'extraordinaria' ? 'Extraordinária' : 'Ordinária';
  const localTxt = asm.modalidade === 'online' ? 'em formato eletrônico/online' : (asm.modalidade === 'hibrida' ? 'em sua sede e em formato híbrido' : 'em sua sede');

  let texto = String(layout.modeloAbertura || 'Ata de nº {{numero_ata}} da Assembleia {{tipo_label}} da {{church_name}}, sito à {{endereco}}. Realizada no {{data_extenso}}, {{local_realizacao}}.')
    .replace(/\{\{numero_ata\}\}/g, String(asm.numero_ata))
    .replace(/\{\{tipo_label\}\}/g, tipoLabel)
    .replace(/\{\{church_name\}\}/g, cfg.churchName || 'Igreja Batista no Jardim Paulista')
    .replace(/\{\{endereco\}\}/g, asm.local_endereco || cfg.address || '')
    .replace(/\{\{data_extenso\}\}/g, dataPorExtenso(asm.data_assembleia))
    .replace(/\{\{local_realizacao\}\}/g, localTxt);

  if (asm.hora_1a_chamada) {
    texto += ` A primeira chamada se deu às ${horaPorExtenso(asm.hora_1a_chamada)}${asm.hino_abertura ? ` ao cântico do ${asm.hino_abertura}` : ''}.`;
  }
  const horaAb = asm.hora_2a_chamada || asm.hora_1a_chamada || '09:00';
  texto += ` A Assembleia foi declarada aberta pelo ${asm.presidente_cargo || 'presidente da igreja'}, ${asm.presidente_nome || ''}, ${asm.hora_2a_chamada ? 'em segunda chamada ' : ''}às ${horaPorExtenso(horaAb)}${asm.oracao_abertura ? ` com uma oração realizada por ${asm.oracao_abertura}` : ''}.`;
  texto += ` Estiveram presentes ${inteiroPorExtenso(presencas.length)} (${presencas.length}) membros. A ordem do dia foi composta pelos seguintes assuntos: `;

  const blocos = pautas.map((p, i) => {
    const num = p.ordem || (i + 1);
    const d = parseJsonSafe(p.dados_estruturados_json, {});
    const vP = votos.filter(v => v.pauta_id === p.id);
    const c = {};
    vP.forEach(v => { c[v.opcao_escolhida] = (c[v.opcao_escolhida] || 0) + 1; });

    let corpo = `${num}. ${p.titulo}: `;
    const rito = [];
    if (d && d.substitutiva_de) rito.push(`Proposta substitutiva referente a ${d.substitutiva_de}.`);
    if (d && d.proponente) rito.push(`Foi proposto por ${d.proponente}${d.apoiamento ? `, ${d.apoiamento}` : ''}.`);
    else if (d && d.apoiamento) rito.push(`Proposta ${d.apoiamento}.`);
    if (rito.length) corpo += rito.join(' ') + ' ';

    if (p.categoria === 'financeiro' && d && d.entradas !== undefined) {
      const f = (lbl, val) => `${lbl}: ${fmtMoney(val)} (${valorPorExtenso(val)})`;
      corpo += `${f('Entradas', d.entradas)}; ${f('Saldo anterior', d.saldoAnterior)}; ${f('Total das entradas', d.totalEntradas)}; ${f('Saídas do mês', d.saidas)}; ${f('Saldo a transportar', d.saldoTransportar)}. ${d.apresentadoPor ? `Informações lidas pela ${d.apresentadoPor}. ` : ''}`;
    } else if (p.categoria === 'ata_anterior' && d && d.publicadaEm) {
      corpo += `Proposta aceitação conforme publicação em ${d.publicadaEm} no ${d.canal || 'grupo da igreja no WhatsApp'}. `;
    } else if (p.descricao) {
      corpo += p.descricao.replace(/\s+/g, ' ').trim() + ' ';
    }

    if (d && d.notas_discussao) corpo += String(d.notas_discussao).replace(/\s+/g, ' ').trim() + ' ';
    if (d && d.sobre_a_mesa) {
      corpo += 'Após discussão, foi deliberado que este assunto permaneça sobre a mesa para análise mais apurada, ficando a decisão para a próxima assembleia.';
    } else if (p.tipo_voto !== 'informativo' && vP.length > 0) {
      const res = Object.keys(c).map(k => `${c[k]} voto(s) para "${k}"`).join(', ');
      corpo += `Submetido à votação ${p.tipo_voto === 'secreto' ? 'em escrutínio secreto' : 'em votação aberta'}, apurou-se o total de ${vP.length} voto(s) (${res}).`;
    }
    return corpo.trim();
  });

  texto += blocos.join(' ');
  const oracaoFim = asm.oracao_encerramento ? ` com uma oração realizada por ${asm.oracao_encerramento}` : '';
  const fech = String(layout.modeloFechamento || 'Sem mais, encerra-se a sessão às {{hora_encerramento_extenso}}{{oracao_encerramento_trecho}}. Eu, {{secretario_cargo}}, {{secretario_nome}}, redigi a presente ata, que, após sua aprovação, será assinada por mim e pelo {{presidente_cargo_assinatura}}.')
    .replace(/\{\{hora_encerramento_extenso\}\}/g, horaPorExtenso(asm.hora_encerramento || horaBrasiliaHHMM()))
    .replace(/\{\{oracao_encerramento_trecho\}\}/g, oracaoFim)
    .replace(/\{\{secretario_cargo\}\}/g, asm.secretario_cargo || 'primeira secretária')
    .replace(/\{\{secretario_nome\}\}/g, asm.secretario_nome || '')
    .replace(/\{\{presidente_cargo_assinatura\}\}/g, 'presidente da igreja');

  return { ok: true, texto: (texto + ' ' + fech).replace(/\s{2,}/g, ' ').trim() };
}

function gerarPacotePdfLocal(sess, payload) {
  const asm = db.assembleias.find(a => a.id === String(payload.assembleia_id || ''));
  if (!asm) return { ok: false, error: 'Assembleia não encontrada.' };
  const textoFinal = String(payload.ata_texto_final || asm.ata_texto_final || gerarRascunhoAtaLocal(asm.id).texto || '').trim();
  const presencas = db.presencas.filter(p => p.assembleia_id === asm.id);
  const pautas = db.pautas.filter(p => p.assembleia_id === asm.id).sort((a, b) => Number(a.ordem || 0) - Number(b.ordem || 0));
  const votos = db.votos.filter(v => v.assembleia_id === asm.id);
  const geradoEm = agoraBrasiliaISO();

  const canonico = JSON.stringify({
    igreja: db.config.churchName,
    cnpj: db.config.cnpj || '',
    numero_ata: asm.numero_ata,
    tipo: asm.tipo,
    data_assembleia: asm.data_assembleia,
    gerado_em_brasilia: geradoEm,
    quorum: presencas.length,
    ata_texto: textoFinal,
    presencas: presencas.map(p => ({ nome: p.membro_nome, cpf: p.cpf_mascarado, ts: p.timestamp_brasilia, ip: p.ip_address, metodo: p.metodo_validacao, mesario: p.mesario_nome || '' })),
    apuracao: pautas.map(p => {
      const vP = votos.filter(v => v.pauta_id === p.id);
      const c = {};
      vP.forEach(v => { c[v.opcao_escolhida] = (c[v.opcao_escolhida] || 0) + 1; });
      return { ordem: p.ordem, titulo: p.titulo, tipo_voto: p.tipo_voto, total_votos: vP.length, contagem: c };
    })
  });
  const hashConteudo = sha256Hex(canonico);

  asm.ata_texto_final = textoFinal;
  asm.hash_conteudo_sha256 = hashConteudo;
  asm.hash_pdf_sha256 = hashConteudo;
  asm.updated_at = geradoEm;
  addAudit(sess.nome, sess.perfil, 'pdf', 'GERAR_PDF_ATA', 'Ata ' + asm.numero_ata, 'ok', 'SHA-256: ' + hashConteudo.slice(0, 16) + '...', '127.0.0.1');
  saveDb(db);

  return {
    ok: true,
    mode: 'local-print-pdf',
    hash_conteudo_sha256: hashConteudo,
    hash_pdf_sha256: hashConteudo,
    gerado_em_brasilia: geradoEm,
    pdf_url: ''
  };
}

// ── ROTEAMENTO POST ──────────────────────────────────────────────────────────
async function dispatchPost(body, clientIp) {
  const action = String(body.action || '');
  const token = String(body.token || '');
  const payload = body.payload || {};

  if (action === 'member_auth') return handleMemberAuth(payload);
  if (action === 'member_request_otp') return handleMemberRequestOtp(payload);
  if (action === 'registrar_presenca') return withLock(() => handleRegistrarPresenca(payload, clientIp));
  if (action === 'registrar_voto') return withLock(() => handleRegistrarVoto(payload));
  if (action === 'registrar_apreciacao') {
    return withLock(() => {
      const cpf = onlyDigits(payload.cpf);
      const asmId = String(payload.assembleia_id || '').trim();
      const tipo = payload.tipo === 'parecer' ? 'parecer' : 'concordancia';
      const comentario = String(payload.comentario || '').trim().slice(0, 1200);
      if (cpf.length !== 11) return { ok: false, error: 'Informe um CPF válido (11 dígitos).' };
      if (tipo === 'parecer' && comentario.length < 5) return { ok: false, error: 'Descreva brevemente o ponto a corrigir.' };
      const asm = db.assembleias.find(a => a.id === asmId);
      if (!asm || !asm.apreciacao_aberta) return { ok: false, error: 'Apreciação prévia encerrada.' };
      const m = db.membros.find(x => onlyDigits(x.cpf) === cpf && x.status_ativo !== false);
      if (!m) return { ok: false, error: 'CPF não encontrado no rol de membros ativos.' };
      db.apreciacoes = db.apreciacoes || [];
      if (tipo === 'concordancia' && db.apreciacoes.some(x => x.assembleia_id === asm.id && x.membro_id === m.id && x.tipo === 'concordancia')) {
        return { ok: true, already: true, message: 'Sua leitura e concordância já estavam registradas!' };
      }
      const row = {
        id: 'apr-' + crypto.randomBytes(5).toString('hex'),
        assembleia_id: asm.id, numero_ata: Number(asm.numero_ata || 0),
        membro_id: m.id, membro_nome: m.nome_completo, cpf_mascarado: maskCpf(cpf),
        tipo, comentario, status: tipo === 'parecer' ? 'pendente' : 'registrado',
        resposta_secretaria: '', timestamp_brasilia: agoraBrasiliaISO()
      };
      db.apreciacoes.push(row);
      saveDb(db);
      return { ok: true, already: false, apreciacao: row, message: tipo === 'parecer' ? 'Parecer enviado para a Secretaria!' : 'Leitura e concordância registradas!' };
    });
  }
  if (action === 'login') return handleLoginAdmin(payload, clientIp);
  if (action === 'request_password_reset') {
    const loginIn = String(payload.login || '').trim().toLowerCase();
    const u = db.usuarios_admin.find(x => x.ativo !== false && (String(x.login).toLowerCase() === loginIn || String(x.email || '').toLowerCase() === loginIn));
    if (!u || !u.email) return { ok: true, message: 'Se o cadastro existir com e-mail autorizado, enviamos um código OTP.' };
    const pObj = resolverPerfil(u.perfil);
    if (!pObj.perms || !pObj.perms.receber_email_otp) {
      return { ok: false, error: 'Seu perfil não utiliza recuperação automática por e-mail. Solicite ao Administrador o reset de senha temporária no painel.' };
    }
    const otp = String(Math.floor(100000 + Math.random() * 900000));
    adminOtps.set(u.id, { otp, exp: Date.now() + 15 * 60 * 1000 });
    console.log(`[SIMULADOR OTP ADMIN] ${u.login}: ${otp}`);
    return { ok: true, message: `Código OTP gerado (simulador local): ${otp}`, dev_otp: otp };
  }
  if (action === 'confirm_password_reset') {
    const loginIn = String(payload.login || '').trim().toLowerCase();
    const otp = String(payload.otp || '').trim();
    const nova = String(payload.new_password || '');
    if (nova.length < 6) return { ok: false, error: 'Nova senha deve ter mínimo de 6 caracteres.' };
    const u = db.usuarios_admin.find(x => String(x.login).toLowerCase() === loginIn || String(x.email || '').toLowerCase() === loginIn);
    if (!u) return { ok: false, error: 'Usuário não encontrado.' };
    const saved = adminOtps.get(u.id);
    if (!saved || saved.otp !== otp || Date.now() > saved.exp) return { ok: false, error: 'Código OTP inválido ou expirado.' };
    adminOtps.delete(u.id);
    u.password_hash = hashSenha(nova);
    u.must_change_password = false;
    u.password_updated_at = agoraBrasiliaISO();
    saveDb(db);
    return { ok: true };
  }

  const sess = adminSessions.get(token);
  if (!sess || Date.now() > sess.exp) return { ok: false, authRequired: true, error: 'Sessão expirada. Faça login novamente.' };

  if (action === 'logout') { adminSessions.delete(token); return { ok: true }; }
  if (action === 'admin_bootstrap') return buildAdminBootstrap(sess);

  if (action === 'change_password') {
    return withLock(() => {
      const u = db.usuarios_admin.find(x => x.id === sess.userId);
      if (!u || !verificarSenha(String(payload.current_password || ''), u.password_hash)) return { ok: false, error: 'Senha atual incorreta.' };
      const nova = String(payload.new_password || '');
      if (nova.length < 6) return { ok: false, error: 'Nova senha deve ter mínimo de 6 caracteres.' };
      u.password_hash = hashSenha(nova);
      u.must_change_password = false;
      u.password_updated_at = agoraBrasiliaISO();
      sess.mustChangePassword = false;
      saveDb(db);
      return { ok: true };
    });
  }

  if (action === 'mesario_presenca') {
    if (!temPermissao(sess, 'modo_mesario')) return { ok: false, error: 'Permissão insuficiente (Modo Mesário).' };
    return withLock(() => {
      const asm = db.assembleias.find(a => a.id === String(payload.assembleia_id || ''));
      if (!asm || asm.status !== 'aberta') return { ok: false, error: 'Assembleia precisa estar aberta.' };
      const m = db.membros.find(x => x.id === String(payload.membro_id || '') && x.status_ativo !== false);
      if (!m) return { ok: false, error: 'Membro ativo não encontrado.' };
      const ja = db.presencas.find(p => p.assembleia_id === asm.id && p.membro_id === m.id);
      if (ja) return { ok: true, already: true, presenca: ja };
      const row = {
        id: 'pre-' + crypto.randomBytes(6).toString('hex'),
        assembleia_id: asm.id,
        membro_id: m.id,
        membro_nome: m.nome_completo,
        cpf_mascarado: maskCpf(m.cpf),
        metodo_validacao: 'mesario',
        timestamp_brasilia: agoraBrasiliaISO(),
        ip_address: String(payload.ip_address || clientIp || 'mesa-secretaria'),
        user_agent: String(payload.user_agent || 'Modo Mesário IBJP'),
        latitude: '', longitude: '',
        registrado_por_mesario_id: sess.userId,
        mesario_nome: sess.nome
      };
      db.presencas.push(row);
      asm.quorum_total = db.presencas.filter(p => p.assembleia_id === asm.id).length;
      addAudit(sess.nome, sess.perfil, 'mesario', 'MESARIO_PRESENCA', m.nome_completo, 'ok', asm.id, row.ip_address);
      saveDb(db);
      return { ok: true, already: false, presenca: row };
    });
  }

  if (action === 'mesario_voto') {
    if (!temPermissao(sess, 'modo_mesario')) return { ok: false, error: 'Permissão insuficiente (Modo Mesário).' };
    return withLock(() => {
      const asmId = String(payload.assembleia_id || '');
      const pauta = db.pautas.find(p => p.id === String(payload.pauta_id || '') && p.assembleia_id === asmId);
      if (!pauta || pauta.status !== 'aberta') return { ok: false, error: 'Pauta não está aberta.' };
      const opcoes = parseJsonSafe(pauta.opcoes_json, []);
      const opcao = String(payload.opcao_escolhida || '').trim();
      if (!opcoes.includes(opcao)) return { ok: false, error: 'Opção inválida.' };
      const m = db.membros.find(x => x.id === String(payload.membro_id || '') && x.status_ativo !== false);
      if (!m) return { ok: false, error: 'Membro ativo não encontrado.' };
      if (pauta.somente_maiores_18) {
        const age = calcAge(m.data_nascimento);
        if (age !== null && age < 18) return { ok: false, error: 'Membro menor de 18 anos (Art. 10, Parágrafo Único do Estatuto).' };
      }
      if (!db.presencas.some(p => p.assembleia_id === asmId && p.membro_id === m.id)) {
        db.presencas.push({
          id: 'pre-' + crypto.randomBytes(6).toString('hex'),
          assembleia_id: asmId, membro_id: m.id, membro_nome: m.nome_completo, cpf_mascarado: maskCpf(m.cpf),
          metodo_validacao: 'mesario', timestamp_brasilia: agoraBrasiliaISO(),
          ip_address: clientIp || 'mesa-secretaria', user_agent: 'Modo Mesário IBJP',
          latitude: '', longitude: '', registrado_por_mesario_id: sess.userId, mesario_nome: sess.nome
        });
      }
      const tokenUnico = gerarTokenVotoUnico(asmId, pauta.id, m.id);
      if (db.votos.some(v => v.pauta_id === pauta.id && v.token_controle_unico === tokenUnico)) {
        return { ok: false, error: 'Este membro já votou nesta pauta.' };
      }
      const isSecreto = pauta.tipo_voto === 'secreto';
      db.votos.push({
        id: 'vot-' + crypto.randomBytes(6).toString('hex'),
        assembleia_id: asmId, pauta_id: pauta.id, opcao_escolhida: opcao,
        timestamp_brasilia: agoraBrasiliaISO(), token_controle_unico: tokenUnico, via_mesario: true,
        votante_nominal: isSecreto ? '' : `${m.nome_completo} (via Mesário: ${sess.nome})`
      });
      addAudit(sess.nome, sess.perfil, 'mesario', 'MESARIO_VOTO', pauta.id, 'ok', isSecreto ? 'Voto secreto assistido' : `Voto assistido: ${m.nome_completo}`, clientIp);
      saveDb(db);
      return { ok: true, recibo_token: tokenUnico.slice(0, 12).toUpperCase(), sigilo_garantido: isSecreto };
    });
  }

  if (action === 'save_membro') {
    if (!temPermissao(sess, 'gerir_membros')) return { ok: false, error: 'Permissão insuficiente (Membros).' };
    return withLock(() => {
      const cpf = onlyDigits(payload.cpf);
      const nome = String(payload.nome_completo || '').trim();
      if (!nome || cpf.length !== 11) return { ok: false, error: 'Nome completo e CPF (11 dígitos) são obrigatórios.' };
      const id = String(payload.id || '').trim();
      const dup = db.membros.find(m => onlyDigits(m.cpf) === cpf && m.id !== id);
      if (dup) return { ok: false, error: `CPF já cadastrado para ${dup.nome_completo}.` };
      const obj = {
        id: id || ('mem-' + crypto.randomBytes(5).toString('hex')),
        nome_completo: nome, cpf, cpf_ult4: cpf.slice(-4),
        telefone_whatsapp: onlyDigits(payload.telefone_whatsapp || ''),
        email: String(payload.email || '').trim().toLowerCase(),
        data_nascimento: String(payload.data_nascimento || '').trim().slice(0, 10),
        status_ativo: payload.status_ativo !== false,
        cargo_igreja: String(payload.cargo_igreja || 'Membro').trim(),
        perfil: String(payload.perfil || 'membro').trim(),
        updated_at: agoraBrasiliaISO()
      };
      const idx = db.membros.findIndex(m => m.id === obj.id);
      if (idx >= 0) db.membros[idx] = obj; else db.membros.push(obj);
      addAudit(sess.nome, sess.perfil, 'membros', idx >= 0 ? 'ATUALIZAR_MEMBRO' : 'CRIAR_MEMBRO', obj.nome_completo, 'ok', '', clientIp);
      saveDb(db);
      return { ok: true, membro: obj };
    });
  }

  if (action === 'import_membros') {
    return withLock(() => {
      const itens = Array.isArray(payload.membros) ? payload.membros : [];
      let inseridos = 0, atualizados = 0, ignorados = 0;
      itens.forEach(it => {
        const cpf = onlyDigits(it.cpf);
        const nome = String(it.nome_completo || '').trim();
        if (!nome || cpf.length !== 11) { ignorados++; return; }
        const idx = db.membros.findIndex(m => onlyDigits(m.cpf) === cpf);
        const obj = {
          id: idx >= 0 ? db.membros[idx].id : ('mem-' + crypto.randomBytes(5).toString('hex')),
          nome_completo: nome, cpf, cpf_ult4: cpf.slice(-4),
          telefone_whatsapp: onlyDigits(it.telefone_whatsapp || ''),
          email: String(it.email || '').trim().toLowerCase(),
          data_nascimento: String(it.data_nascimento || '').trim().slice(0, 10),
          status_ativo: it.status_ativo !== false,
          cargo_igreja: String(it.cargo_igreja || 'Membro').trim(),
          perfil: String(it.perfil || 'membro').trim(),
          updated_at: agoraBrasiliaISO()
        };
        if (idx >= 0) { db.membros[idx] = obj; atualizados++; } else { db.membros.push(obj); inseridos++; }
      });
      addAudit(sess.nome, sess.perfil, 'membros', 'IMPORTAR_LOTE', 'membros', 'ok', `+${inseridos} / ~${atualizados}`, clientIp);
      saveDb(db);
      return { ok: true, inseridos, atualizados, ignorados };
    });
  }

  if (action === 'save_assembleia') {
    return withLock(() => {
      const cfg = db.config;
      const id = String(payload.id || '').trim();
      const idx = id ? db.assembleias.findIndex(a => a.id === id) : -1;
      const prev = idx >= 0 ? db.assembleias[idx] : {};
      const modoTeste = idx >= 0 ? Boolean(prev.modo_teste) : Boolean(payload.modo_teste);
      const numAta = modoTeste ? 0 : Number(payload.numero_ata || prev.numero_ata || cfg.proximoNumeroAta || 291);
      const obj = {
        id: idx >= 0 ? prev.id : (`${modoTeste ? 'teste' : ('asm-' + numAta)}-${crypto.randomBytes(3).toString('hex')}`),
        numero_ata: numAta,
        modo_teste: modoTeste,
        tipo: payload.tipo === 'extraordinaria' ? 'extraordinaria' : 'ordinaria',
        titulo: String(payload.titulo || (modoTeste ? 'Simulação / Treinamento da Secretaria' : `Assembleia ${payload.tipo === 'extraordinaria' ? 'Extraordinária' : 'Ordinária'} — Ata nº ${numAta}`)).trim(),
        data_assembleia: String(payload.data_assembleia || prev.data_assembleia || agoraBrasiliaISO().slice(0, 10)).slice(0, 10),
        hora_1a_chamada: String(payload.hora_1a_chamada || prev.hora_1a_chamada || '09:00'),
        hora_2a_chamada: String(payload.hora_2a_chamada != null ? payload.hora_2a_chamada : (prev.hora_2a_chamada || '')),
        hora_encerramento: String(payload.hora_encerramento != null ? payload.hora_encerramento : (prev.hora_encerramento || '')),
        modalidade: String(payload.modalidade || prev.modalidade || 'hibrida'),
        modo_validacao: String(payload.modo_validacao || prev.modo_validacao || 'cpf_nasc_pin'),
        local_endereco: String(payload.local_endereco || prev.local_endereco || cfg.address || ''),
        presidente_nome: String(payload.presidente_nome || prev.presidente_nome || (cfg.diretoria && cfg.diretoria.primeiroPresidente) || ''),
        presidente_cargo: String(payload.presidente_cargo || prev.presidente_cargo || (cfg.diretoria && cfg.diretoria.primeiroPresidenteCargo) || 'Pastor e Presidente da Igreja'),
        secretario_nome: String(payload.secretario_nome || prev.secretario_nome || (cfg.diretoria && cfg.diretoria.primeiroSecretario) || ''),
        secretario_cargo: String(payload.secretario_cargo || prev.secretario_cargo || (cfg.diretoria && cfg.diretoria.primeiroSecretarioCargo) || 'primeira secretária'),
        hino_abertura: String(payload.hino_abertura != null ? payload.hino_abertura : (prev.hino_abertura || '')),
        oracao_abertura: String(payload.oracao_abertura != null ? payload.oracao_abertura : (prev.oracao_abertura || '')),
        oracao_encerramento: String(payload.oracao_encerramento != null ? payload.oracao_encerramento : (prev.oracao_encerramento || '')),
        token_qrcode: String(payload.token_qrcode || prev.token_qrcode || `IBJP${numAta}`),
        codigo_sessao_pin: String(payload.codigo_sessao_pin || prev.codigo_sessao_pin || String(Math.floor(100000 + Math.random() * 900000))),
        status: String(payload.status || prev.status || 'agendada'),
        quorum_total: Number(prev.quorum_total || 0),
        ata_texto_final: String(payload.ata_texto_final != null ? payload.ata_texto_final : (prev.ata_texto_final || '')),
        hash_conteudo_sha256: String(prev.hash_conteudo_sha256 || ''),
        hash_pdf_sha256: String(prev.hash_pdf_sha256 || ''),
        pdf_drive_file_id: String(prev.pdf_drive_file_id || ''),
        pdf_url: String(prev.pdf_url || ''),
        created_at: prev.created_at || agoraBrasiliaISO(),
        updated_at: agoraBrasiliaISO()
      };
      if (idx >= 0) db.assembleias[idx] = obj;
      else {
        db.assembleias.push(obj);
        if (!modoTeste && numAta >= Number(cfg.proximoNumeroAta || 291)) cfg.proximoNumeroAta = numAta + 1;
      }
      addAudit(
        sess.nome, sess.perfil,
        modoTeste ? 'teste' : 'assembleia',
        modoTeste ? (idx >= 0 ? 'ATUALIZAR_ASSEMBLEIA_TESTE' : 'CRIAR_ASSEMBLEIA_TESTE') : (idx >= 0 ? 'ATUALIZAR_ASSEMBLEIA' : 'CRIAR_ASSEMBLEIA'),
        modoTeste ? `[TESTE] ${obj.titulo}` : `Ata ${obj.numero_ata}`,
        'ok',
        modoTeste ? 'Simulação / Treinamento (sem numeração oficial)' : obj.titulo,
        clientIp
      );
      saveDb(db);
      return { ok: true, assembleia: obj };
    });
  }

  if (action === 'delete_assembleia_teste') {
    if (!temPermissao(sess, 'gerir_assembleias')) return { ok: false, error: 'Permissão insuficiente.' };
    return withLock(() => {
      const id = String(payload.assembleia_id || '').trim();
      const asm = db.assembleias.find(a => a.id === id);
      if (!asm) return { ok: false, error: 'Assembleia não encontrada.' };
      if (!asm.modo_teste) return { ok: false, error: 'Apenas Assembleias de TESTE/SIMULAÇÃO podem ser excluídas. Assembleias oficiais são permanentes.' };
      const nPautas = db.pautas.filter(x => x.assembleia_id === id).length;
      const nPres = db.presencas.filter(x => x.assembleia_id === id).length;
      const nVotos = db.votos.filter(x => x.assembleia_id === id).length;
      const nApr = (db.apreciacoes || []).filter(x => x.assembleia_id === id).length;
      db.pautas = db.pautas.filter(x => x.assembleia_id !== id);
      db.presencas = db.presencas.filter(x => x.assembleia_id !== id);
      db.votos = db.votos.filter(x => x.assembleia_id !== id);
      db.apreciacoes = (db.apreciacoes || []).filter(x => x.assembleia_id !== id);
      db.assembleias = db.assembleias.filter(x => x.id !== id);
      addAudit(sess.nome, sess.perfil, 'teste', 'EXCLUIR_ASSEMBLEIA_TESTE', `[TESTE] ${asm.titulo}`, 'ok', `Simulação limpa (${nPautas} pautas, ${nPres} presenças, ${nVotos} votos, ${nApr} apreciações removidos). Sequência oficial intacta em Ata nº ${db.config.proximoNumeroAta}.`, clientIp);
      saveDb(db);
      return { ok: true, removidos: { pautas: nPautas, presencas: nPres, votos: nVotos, apreciacoes: nApr } };
    });
  }

  if (action === 'set_assembleia_status') {
    return withLock(() => {
      const asm = db.assembleias.find(a => a.id === String(payload.assembleia_id || ''));
      if (!asm) return { ok: false, error: 'Assembleia não encontrada.' };
      const st = String(payload.status || '');
      if (!['agendada', 'aberta', 'encerrada'].includes(st)) return { ok: false, error: 'Status inválido.' };
      if (st === 'aberta') {
        db.assembleias.forEach(a => { if (a.id !== asm.id && a.status === 'aberta') a.status = 'encerrada'; });
        if (payload.registrar_2a_chamada && !asm.hora_2a_chamada) asm.hora_2a_chamada = horaBrasiliaHHMM();
      }
      if (st === 'encerrada' && !asm.hora_encerramento) asm.hora_encerramento = horaBrasiliaHHMM();
      asm.status = st;
      asm.updated_at = agoraBrasiliaISO();
      saveDb(db);
      return { ok: true, assembleia: asm };
    });
  }

  if (action === 'save_pauta') {
    return withLock(() => {
      const id = String(payload.id || '').trim();
      const idx = id ? db.pautas.findIndex(p => p.id === id) : -1;
      const prev = idx >= 0 ? db.pautas[idx] : {};
      const opcoesArr = Array.isArray(payload.opcoes) ? payload.opcoes.map(o => String(o || '').trim()).filter(Boolean) : parseJsonSafe(prev.opcoes_json, ['Aprovar', 'Rejeitar', 'Abster-se']);
      const obj = {
        id: idx >= 0 ? prev.id : ('pau-' + crypto.randomBytes(5).toString('hex')),
        assembleia_id: String(payload.assembleia_id || prev.assembleia_id || ''),
        ordem: Number(payload.ordem || prev.ordem || (db.pautas.filter(p => p.assembleia_id === payload.assembleia_id).length + 1)),
        categoria: String(payload.categoria || prev.categoria || 'deliberativo'),
        titulo: String(payload.titulo || '').trim(),
        descricao: String(payload.descricao != null ? payload.descricao : (prev.descricao || '')),
        dados_estruturados_json: typeof payload.dados_estruturados === 'object' ? JSON.stringify(payload.dados_estruturados) : String(payload.dados_estruturados_json || prev.dados_estruturados_json || '{}'),
        tipo_voto: String(payload.tipo_voto || prev.tipo_voto || 'aberto'),
        regra_aprovacao: String(payload.regra_aprovacao || prev.regra_aprovacao || 'maioria_simples'),
        somente_maiores_18: Boolean(payload.somente_maiores_18 != null ? payload.somente_maiores_18 : prev.somente_maiores_18),
        opcoes_json: JSON.stringify(opcoesArr.length ? opcoesArr : ['Aprovar', 'Rejeitar', 'Abster-se']),
        status: String(payload.status || prev.status || 'aguardando'),
        resultado_resumo: String(payload.resultado_resumo != null ? payload.resultado_resumo : (prev.resultado_resumo || '')),
        aberta_em: prev.aberta_em || '',
        encerrada_em: prev.encerrada_em || ''
      };
      if (idx >= 0) db.pautas[idx] = obj; else db.pautas.push(obj);
      saveDb(db);
      return { ok: true, pauta: obj };
    });
  }

  if (action === 'set_pauta_status') {
    return withLock(() => {
      const p = db.pautas.find(x => x.id === String(payload.pauta_id || ''));
      if (!p) return { ok: false, error: 'Pauta não encontrada.' };
      const st = String(payload.status || '');
      if (!['aguardando', 'aberta', 'encerrada'].includes(st)) return { ok: false, error: 'Status inválido.' };
      p.status = st;
      if (st === 'aberta') p.aberta_em = agoraBrasiliaISO();
      if (st === 'encerrada') {
        p.encerrada_em = agoraBrasiliaISO();
        const vP = db.votos.filter(v => v.pauta_id === p.id);
        const c = {};
        vP.forEach(v => { c[v.opcao_escolhida] = (c[v.opcao_escolhida] || 0) + 1; });
        p.resultado_resumo = `Total de ${vP.length} voto(s) (${Object.keys(c).map(k => `${k}: ${c[k]}`).join(' · ') || 'sem votos'}).`;
      }
      saveDb(db);
      return { ok: true, pauta: p };
    });
  }

  if (action === 'save_config') {
    if (!temPermissao(sess, 'gerir_config')) return { ok: false, error: 'Permissão insuficiente (Configurações).' };
    return withLock(() => {
      db.config = mergeDeep(db.config, payload.config || {});
      if (payload.geminiApiKey && String(payload.geminiApiKey).trim()) {
        secrets.geminiApiKey = String(payload.geminiApiKey).trim();
        saveSecrets(secrets);
      }
      if (payload.geminiModel !== undefined) {
        secrets.geminiModel = String(payload.geminiModel || 'auto');
        saveSecrets(secrets);
      }
      saveDb(db);
      return { ok: true, config: db.config };
    });
  }

  if (action === 'save_usuario_admin') {
    if (!temPermissao(sess, 'gerir_operadores')) return { ok: false, error: 'Permissão insuficiente (Operadores).' };
    return withLock(() => {
      const id = String(payload.id || '').trim();
      const login = String(payload.login || '').trim().toLowerCase();
      const nome = String(payload.nome || '').trim();
      if (!login || !nome) return { ok: false, error: 'Nome e login obrigatórios.' };
      const idx = id ? db.usuarios_admin.findIndex(u => u.id === id) : -1;
      const prev = idx >= 0 ? db.usuarios_admin[idx] : {};
      const novaSenha = String(payload.password || '');
      if (idx < 0 && novaSenha.length < 6) return { ok: false, error: 'Senha mínima de 6 caracteres.' };
      const obj = {
        id: idx >= 0 ? prev.id : ('adm-' + crypto.randomBytes(4).toString('hex')),
        membro_id: String(payload.membro_id || prev.membro_id || ''),
        nome, email: String(payload.email || prev.email || ''), login,
        perfil: String(payload.perfil || prev.perfil || 'mesario'),
        ativo: payload.ativo !== false,
        must_change_password: novaSenha ? Boolean(payload.must_change_password !== false) : Boolean(prev.must_change_password),
        last_login_at: prev.last_login_at || '',
        password_updated_at: novaSenha ? agoraBrasiliaISO() : (prev.password_updated_at || ''),
        password_hash: novaSenha ? hashSenha(novaSenha) : prev.password_hash
      };
      if (idx >= 0) db.usuarios_admin[idx] = obj; else db.usuarios_admin.push(obj);
      saveDb(db);
      return { ok: true };
    });
  }

  if (action === 'admin_reset_password') {
    if (!temPermissao(sess, 'gerir_operadores')) return { ok: false, error: 'Permissão insuficiente (Resetar Senha).' };
    return withLock(() => {
      const u = db.usuarios_admin.find(x => x.id === String(payload.user_id || ''));
      if (!u) return { ok: false, error: 'Operador não encontrado.' };
      const customTemp = String(payload.temp_password || '').trim();
      const tempPass = customTemp.length >= 6
        ? customTemp
        : ('IBJP-' + String(Math.floor(1000 + Math.random() * 9000)) + String.fromCharCode(65 + Math.floor(Math.random() * 26)));
      u.password_hash = hashSenha(tempPass);
      u.must_change_password = true;
      u.password_updated_at = agoraBrasiliaISO();
      addAudit(sess.nome, sess.perfil, 'usuarios', 'ADMIN_RESET_SENHA', u.login, 'ok', 'Senha temporária gerada', clientIp);
      saveDb(db);
      return { ok: true, temp_password: tempPass, email_enviado: false, login: u.login };
    });
  }

  if (action === 'save_perfil') {
    if (!temPermissao(sess, 'gerir_operadores')) return { ok: false, error: 'Permissão insuficiente (Perfis).' };
    return withLock(() => {
      const nome = String(payload.nome || '').trim();
      if (!nome) return { ok: false, error: 'Nome do perfil obrigatório.' };
      let id = String(payload.id || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
      if (!id) id = nome.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24) || ('perfil_' + crypto.randomBytes(3).toString('hex'));
      const list = getPerfis();
      const idx = list.findIndex(p => p.id === id);
      const obj = {
        id, nome, descricao: String(payload.descricao || '').trim(),
        sistema: idx >= 0 ? list[idx].sistema : false,
        perms: id === 'admin' ? defaultPerfis()[0].perms : normalizarPerms(payload.perms || {})
      };
      if (idx >= 0) list[idx] = obj; else list.push(obj);
      db.perfis = list;
      addAudit(sess.nome, sess.perfil, 'perfis', idx >= 0 ? 'ATUALIZAR_PERFIL' : 'CRIAR_PERFIL', id, 'ok', nome, clientIp);
      saveDb(db);
      return { ok: true, perfil: obj, perfis: list };
    });
  }

  if (action === 'delete_perfil') {
    if (!temPermissao(sess, 'gerir_operadores')) return { ok: false, error: 'Permissão insuficiente (Perfis).' };
    return withLock(() => {
      const id = String(payload.id || '').trim();
      const list = getPerfis();
      const p = list.find(x => x.id === id);
      if (!p) return { ok: false, error: 'Perfil não encontrado.' };
      if (p.sistema) return { ok: false, error: 'Perfis padrão do sistema não podem ser excluídos.' };
      if (db.usuarios_admin.some(u => u.perfil === id)) return { ok: false, error: 'Há operadores usando este perfil.' };
      db.perfis = list.filter(x => x.id !== id);
      saveDb(db);
      return { ok: true, perfis: db.perfis };
    });
  }

  if (action === 'delete_membro') {
    if (!temPermissao(sess, 'gerir_membros')) return { ok: false, error: 'Permissão insuficiente (Excluir Membro).' };
    return withLock(() => {
      const id = String(payload.id || '').trim();
      if (db.presencas.some(p => p.membro_id === id)) {
        return { ok: false, error: 'Este membro já possui presença registrada em ata oficial. Altere o status para INATIVO para preservar o histórico jurídico.' };
      }
      const alvo = db.membros.find(m => m.id === id);
      if (!alvo) return { ok: false, error: 'Membro não encontrado.' };
      db.membros = db.membros.filter(m => m.id !== id);
      addAudit(sess.nome, sess.perfil, 'membros', 'EXCLUIR_MEMBRO', alvo.nome_completo, 'ok', '', clientIp);
      saveDb(db);
      return { ok: true };
    });
  }

  if (action === 'publicar_apreciacao') {
    if (!temPermissao(sess, 'gerir_ata_pdf')) return { ok: false, error: 'Permissão insuficiente.' };
    return withLock(() => {
      const asm = db.assembleias.find(a => a.id === String(payload.assembleia_id || ''));
      if (!asm) return { ok: false, error: 'Assembleia não encontrada.' };
      const abrir = payload.aberta !== false;
      if (payload.ata_texto_final !== undefined) asm.ata_texto_final = String(payload.ata_texto_final);
      asm.apreciacao_aberta = abrir;
      asm.apreciacao_prazo = String(payload.prazo || asm.apreciacao_prazo || '').trim();
      asm.apreciacao_resumo = String(payload.resumo != null ? payload.resumo : (asm.apreciacao_resumo || '')).trim();
      if (abrir) asm.apreciacao_publicada_em = agoraBrasiliaISO();
      asm.updated_at = agoraBrasiliaISO();
      saveDb(db);
      return { ok: true, assembleia: asm };
    });
  }

  if (action === 'atualizar_parecer') {
    if (!temPermissao(sess, 'gerir_ata_pdf')) return { ok: false, error: 'Permissão insuficiente.' };
    return withLock(() => {
      db.apreciacoes = db.apreciacoes || [];
      const item = db.apreciacoes.find(x => x.id === String(payload.id || ''));
      if (!item) return { ok: false, error: 'Parecer não encontrado.' };
      item.status = String(payload.status || 'atendido');
      item.resposta_secretaria = String(payload.resposta_secretaria || '').trim();
      saveDb(db);
      return { ok: true };
    });
  }

  if (action === 'gerar_rascunho_ata') return temPermissao(sess, 'gerir_ata_pdf') ? gerarRascunhoAtaLocal(payload.assembleia_id) : { ok: false, error: 'Permissão insuficiente (Ata/PDF).' };
  if (action === 'gerar_pdf_ata') return temPermissao(sess, 'gerir_ata_pdf') ? withLock(() => gerarPacotePdfLocal(sess, payload)) : { ok: false, error: 'Permissão insuficiente (Ata/PDF).' };

  if (action === 'upload_pdf_assinado') {
    if (!temPermissao(sess, 'gerir_ata_pdf')) return { ok: false, error: 'Permissão insuficiente.' };
    return withLock(() => {
      const asm = db.assembleias.find(a => a.id === String(payload.assembleia_id || ''));
      if (!asm) return { ok: false, error: 'Assembleia não encontrada.' };
      const etapa = String(payload.etapa || 'final').toLowerCase();
      const b64 = String(payload.file_base64 || '').replace(/^data:application\/pdf;base64,/i, '').trim();
      if (!b64) return { ok: false, error: 'Selecione o arquivo PDF assinado.' };
      const buf = Buffer.from(b64, 'base64');
      if (buf.length < 10 || buf.subarray(0, 4).toString('ascii') !== '%PDF') {
        return { ok: false, error: 'O arquivo enviado não é um PDF válido.' };
      }
      const dataStr = String(asm.data_assembleia || agoraBrasiliaISO().slice(0, 10)).slice(0, 10);
      const nomePadrao = etapa === 'secretaria'
        ? `ATA_${asm.numero_ata}_${dataStr}_1_ASSINADA_SECRETARIA.pdf`
        : (etapa === 'cartorio' ? `ATA_${asm.numero_ata}_${dataStr}_3_CERTIDAO_CARTORIO_RCPJ.pdf` : `ATA_${asm.numero_ata}_${dataStr}_2_FINAL_ASSINADA_GOVBR.pdf`);
      const hashUpload = sha256Hex(buf);
      const fakeUrl = `#pdf-local-${nomePadrao}`;
      if (etapa === 'secretaria') {
        asm.pdf_assinado_sec_url = fakeUrl;
        if (!asm.ata_travada) asm.ata_status_assinatura = 'assinada_secretaria';
      } else if (etapa === 'final') {
        asm.pdf_assinado_final_url = fakeUrl;
        asm.ata_travada = true;
        asm.ata_status_assinatura = 'assinada_final';
        asm.ata_aprovada_em = agoraBrasiliaISO();
        asm.apreciacao_aberta = false;
      } else if (etapa === 'cartorio') {
        asm.pdf_cartorio_url = fakeUrl;
        asm.ata_travada = true;
        asm.ata_status_assinatura = 'registrada_cartorio';
      }
      asm.updated_at = agoraBrasiliaISO();
      const bkEmails = String((db.config.backup && db.config.backup.emailsBackup) || '').split(/[,;\s]+/).filter(e => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
      addAudit(sess.nome, sess.perfil, 'pdf', 'UPLOAD_PDF_' + etapa.toUpperCase(), 'Ata ' + asm.numero_ata, 'ok', nomePadrao, clientIp);
      saveDb(db);
      return {
        ok: true, etapa, file_name: nomePadrao, file_url: fakeUrl, download_url: fakeUrl,
        hash_sha256: hashUpload, ata_travada: Boolean(asm.ata_travada),
        backup_emails_enviados: (etapa === 'final' || etapa === 'cartorio') ? bkEmails.length : 0
      };
    });
  }

  if (action === 'destravar_ata') {
    if (!temPermissao(sess, 'gerir_config') && sess.perfil !== 'admin') return { ok: false, error: 'Apenas Administrador pode destravar.' };
    return withLock(() => {
      const motivo = String(payload.motivo || '').trim();
      if (motivo.length < 5) return { ok: false, error: 'Informe um motivo (mín. 5 caracteres).' };
      const asm = db.assembleias.find(a => a.id === String(payload.assembleia_id || ''));
      if (!asm) return { ok: false, error: 'Assembleia não encontrada.' };
      asm.ata_travada = false;
      asm.updated_at = agoraBrasiliaISO();
      addAudit(sess.nome, sess.perfil, 'pdf', 'DESTRAVAR_ATA', 'Ata ' + asm.numero_ata, 'warn', 'Motivo: ' + motivo, clientIp);
      saveDb(db);
      return { ok: true };
    });
  }

  if (action === 'executar_backup_drive') {
    if (!temPermissao(sess, 'gerir_config') && sess.perfil !== 'admin') return { ok: false, error: 'Permissão insuficiente.' };
    addAudit(sess.nome, sess.perfil, 'backup', 'BACKUP_PLANILHA_DRIVE', 'simulador-local', 'ok', 'Simulação de pastas Drive + backup', clientIp);
    saveDb(db);
    return { ok: true, backup_name: 'Backup_Planilha_Assembleias_IBJP_Simulador', drive_folder_url: '' };
  }

  if (action === 'revisar_ata_ia') {
    if (!secrets.geminiApiKey) {
      return { ok: false, error: 'Configure sua Gemini API Key em Configurações → IA para usar a revisão assistida.' };
    }
    // Chama Gemini API direto no simulador se a chave estiver configurada
    const textoBase = String(payload.texto || '').trim();
    const prompt = 'Revise ortografia e fluidez jurídica da ata abaixo mantendo TEXTO CORRIDO CONTÍNUO sem alterar nomes, datas, valores ou votos. Devolva apenas o texto revisado.\n\n' + textoBase;
    const model = secrets.geminiModel && secrets.geminiModel !== 'auto' ? secrets.geminiModel : 'gemini-2.5-flash';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(secrets.geminiApiKey)}`;
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.1 } })
    });
    const j = await r.json();
    if (!r.ok || !j.candidates || !j.candidates.length) {
      return { ok: false, error: (j.error && j.error.message) || `Gemini HTTP ${r.status}` };
    }
    return { ok: true, engine: model, texto: j.candidates[0].content.parts.map(p => p.text || '').join('').trim() };
  }

  return { ok: false, error: 'Ação POST desconhecida: ' + action };
}

// ── SERVIDOR HTTP (ESTÁTICOS DE site/ + API /api) ────────────────────────────
function sendJson(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const urlObj = new URL(req.url, `http://127.0.0.1:${PORT}`);
    const pathname = decodeURIComponent(urlObj.pathname);
    const clientIp = req.socket.remoteAddress || '127.0.0.1';

    // API Local
    if (pathname === '/api') {
      if (req.method === 'GET') {
        const action = urlObj.searchParams.get('action') || 'public_state';
        if (action === 'ping') return sendJson(res, 200, { ok: true, mode: 'local-simulator', now_brasilia: agoraBrasiliaISO() });
        if (action === 'public_state') return sendJson(res, 200, getPublicState());
        if (action === 'apreciacao_ata') {
          const key = urlObj.searchParams.get('ata') || urlObj.searchParams.get('id') || '';
          const asm = key
            ? db.assembleias.find(a => a.id === key || String(a.numero_ata) === key)
            : db.assembleias.slice().reverse().find(a => a.apreciacao_aberta);
          const aprs = asm ? (db.apreciacoes || []).filter(x => x.assembleia_id === asm.id) : [];
          return sendJson(res, 200, {
            ok: true,
            branding: { churchName: db.config.churchName, shortName: db.config.shortName, cityState: db.config.cityState, primaryColor: db.config.primaryColor, primaryDark: db.config.primaryDark, accentColor: db.config.accentColor, logoLight: db.config.logoLight },
            ata: asm ? {
              id: asm.id, numero_ata: Number(asm.numero_ata || 0), tipo: asm.tipo, titulo: asm.titulo,
              data_assembleia: asm.data_assembleia, presidente_nome: asm.presidente_nome, secretario_nome: asm.secretario_nome,
              apreciacao_aberta: Boolean(asm.apreciacao_aberta), apreciacao_prazo: asm.apreciacao_prazo || '',
              apreciacao_resumo: asm.apreciacao_resumo || '', apreciacao_publicada_em: asm.apreciacao_publicada_em || '',
              ata_texto_final: asm.ata_texto_final || '', pdf_url: asm.pdf_url || '',
              hash_conteudo_sha256: asm.hash_conteudo_sha256 || '',
              concordancias_count: aprs.filter(x => x.tipo === 'concordancia').length,
              pareceres_count: aprs.filter(x => x.tipo === 'parecer').length
            } : null
          });
        }
        return sendJson(res, 400, { ok: false, error: 'Ação GET inválida' });
      }
      if (req.method === 'POST') {
        const raw = await readBody(req);
        const body = raw ? JSON.parse(raw) : {};
        const result = await dispatchPost(body, clientIp);
        return sendJson(res, 200, result);
      }
    }

    // Arquivos estáticos de site/
    let relPath = pathname === '/' ? '/index.html' : pathname;
    if (relPath.endsWith('/')) relPath += 'index.html';
    const filePath = path.resolve(SITE_DIR, '.' + relPath);
    if (!filePath.startsWith(SITE_DIR)) {
      res.writeHead(403);
      return res.end('Acesso negado');
    }
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      return fs.createReadStream(filePath).pipe(res);
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Arquivo não encontrado: ' + relPath);
  } catch (err) {
    sendJson(res, 500, { ok: false, error: err.message || String(err) });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`\n✅ Simulador Assembleias & Atas IBJP rodando em http://127.0.0.1:${PORT}/`);
  console.log(`   • App do Membro (PWA): http://127.0.0.1:${PORT}/`);
  console.log(`   • Painel Admin/Mesário: http://127.0.0.1:${PORT}/admin/`);
  console.log(`   • Telão 16:9: http://127.0.0.1:${PORT}/telao/\n`);
});
