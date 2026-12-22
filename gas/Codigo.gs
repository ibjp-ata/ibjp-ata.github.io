/**
 * SISTEMA DE ASSEMBLEIAS E ATAS — IBJP (Igreja Batista no Jardim Paulista)
 * Backend Google Apps Script (Conta dedicada: ibjp.secretaria@gmail.com)
 *
 * Garantias Inegociáveis (AGENT.md):
 *  1. Sigilo Absoluto em Votação Secreta: aba `votos` NUNCA vincula membro_id ou cpf quando tipo_voto = 'secreto'.
 *     Usa `token_controle_unico = SHA256(assembleia_id|pauta_id|membro_id|salt_secreto_da_pauta)` com salt só em ScriptProperties.
 *  2. Controle de Concorrência (60–100 membros simultâneos): toda escrita usa `LockService.getScriptLock().tryLock(25000)`
 *     + `SpreadsheetApp.flush()` + leituras públicas aceleradas por `CacheService`.
 *  3. Trilha de Auditoria Jurídica (MP 2.200-2/2001): timestamp oficial de Brasília (`America/Sao_Paulo`), IP, User-Agent,
 *     geolocalização (opcional) ou `registrado_por_mesario_id`.
 *  4. Validade Jurídica / Cartório (CGJ-SP): PDF oficial gerado via Google Docs + Drive com Hash SHA-256 nativo
 *     (`Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, ...)`) impresso no rodapé de todas as páginas.
 *  5. Tudo Configurável: identidade, papel timbrado, logo, diretoria (7 cargos), regras do Estatuto e textos-base da Ata.
 */

const VERSAO_GAS = '1.4.0';
const TZ_BRASILIA = 'America/Sao_Paulo';
const HASH_ITER = 2000;
const LOCK_TIMEOUT_MS = 25000;
const CACHE_PUBLIC_TTL = 4; // segundos (alivia polling de 60-100 celulares sem perder tempo real)

const PROP_KEY_PEPPER = 'ATA_IBJP_PASSWORD_PEPPER';
const PROP_KEY_GEMINI = 'ATA_IBJP_GEMINI_API_KEY';
const PROP_KEY_GEMINI_MODEL = 'ATA_IBJP_GEMINI_MODEL';
const PROP_KEY_DRIVE_FOLDER = 'ATA_IBJP_DRIVE_FOLDER_ID';
// Fila padrão ouro gratuita do calendario-ibjp (prioriza flash-lite com maior cota free e evita 2.0)
const GEMINI_AUTO_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.1-flash-lite', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'];

const ABAS = {
  membros: ['id', 'nome_completo', 'cpf', 'cpf_ult4', 'telefone_whatsapp', 'email', 'data_nascimento', 'status_ativo', 'cargo_igreja', 'perfil', 'updated_at'],
  perfis: ['id', 'nome', 'descricao', 'sistema', 'perms_json'],
  usuarios_admin: ['id', 'membro_id', 'nome', 'email', 'login', 'perfil', 'ativo', 'must_change_password', 'last_login_at', 'password_updated_at', 'password_hash'],
  assembleias: ['id', 'numero_ata', 'modo_teste', 'tipo', 'titulo', 'data_assembleia', 'hora_1a_chamada', 'hora_2a_chamada', 'hora_encerramento', 'modalidade', 'modo_validacao', 'local_endereco', 'presidente_nome', 'presidente_cargo', 'secretario_nome', 'secretario_cargo', 'hino_abertura', 'oracao_abertura', 'oracao_encerramento', 'token_qrcode', 'codigo_sessao_pin', 'status', 'quorum_total', 'ata_texto_final', 'hash_conteudo_sha256', 'hash_pdf_sha256', 'pdf_drive_file_id', 'pdf_url', 'apreciacao_aberta', 'apreciacao_prazo', 'apreciacao_resumo', 'apreciacao_publicada_em', 'ata_travada', 'ata_status_assinatura', 'pdf_assinado_sec_url', 'pdf_assinado_final_url', 'pdf_cartorio_url', 'ata_aprovada_em', 'created_at', 'updated_at'],
  presencas: ['id', 'assembleia_id', 'membro_id', 'membro_nome', 'cpf_mascarado', 'metodo_validacao', 'timestamp_brasilia', 'ip_address', 'user_agent', 'latitude', 'longitude', 'registrado_por_mesario_id', 'mesario_nome'],
  pautas: ['id', 'assembleia_id', 'ordem', 'categoria', 'titulo', 'descricao', 'dados_estruturados_json', 'tipo_voto', 'regra_aprovacao', 'somente_maiores_18', 'opcoes_json', 'status', 'resultado_resumo', 'aberta_em', 'encerrada_em'],
  votos: ['id', 'assembleia_id', 'pauta_id', 'opcao_escolhida', 'timestamp_brasilia', 'token_controle_unico', 'via_mesario', 'votante_nominal'],
  apreciacoes: ['id', 'assembleia_id', 'numero_ata', 'membro_id', 'membro_nome', 'cpf_mascarado', 'tipo', 'comentario', 'status', 'resposta_secretaria', 'timestamp_brasilia'],
  auditoria: ['timestamp_brasilia', 'ator', 'perfil', 'categoria', 'acao', 'alvo', 'status', 'detalhe', 'ip_address'],
  configuracoes: ['chave', 'valor_json']
};

const PERMISSOES_LISTA = [
  'gerir_assembleias',
  'gerir_membros',
  'modo_mesario',
  'gerir_ata_pdf',
  'gerir_config',
  'gerir_operadores',
  'ver_auditoria',
  'receber_email_otp'
];

function defaultPerfis_() {
  return [
    {
      id: 'admin',
      nome: 'Administrador',
      descricao: 'Acesso total ao sistema, configurações, perfis, operadores e e-mails OTP.',
      sistema: true,
      perms: {
        gerir_assembleias: true, gerir_membros: true, modo_mesario: true,
        gerir_ata_pdf: true, gerir_config: true, gerir_operadores: true,
        ver_auditoria: true, receber_email_otp: true
      }
    },
    {
      id: 'secretaria',
      nome: 'Secretaria',
      descricao: 'Gerencia membros, assembleias, pautas, atas/PDF e configurações da igreja.',
      sistema: true,
      perms: {
        gerir_assembleias: true, gerir_membros: true, modo_mesario: true,
        gerir_ata_pdf: true, gerir_config: true, gerir_operadores: false,
        ver_auditoria: true, receber_email_otp: true
      }
    },
    {
      id: 'mesario',
      nome: 'Mesário (Apoio Presencial)',
      descricao: 'Acesso simplificado para registrar presença e voto assistido (sem consumo de e-mail automático).',
      sistema: true,
      perms: {
        gerir_assembleias: false, gerir_membros: false, modo_mesario: true,
        gerir_ata_pdf: false, gerir_config: false, gerir_operadores: false,
        ver_auditoria: false, receber_email_otp: false
      }
    }
  ];
}

// ── MENU NA PLANILHA GOOGLE ───────────────────────────────────────────────────
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Assembleias IBJP')
    .addItem('1. Criar / verificar as 10 abas da planilha', 'configurarPlanilhaAtaIBJP')
    .addItem('2. Criar / resetar Admin inicial (admin / ibjp2026)', 'criarAdminInicialPrompt')
    .addSeparator()
    .addItem('3. Verificar cota diária de e-mail (Gmail)', 'mostrarCotaEmail')
    .addItem('4. Criar pastas no Drive + Backup da Planilha agora', 'executarBackupPlanilhaMenu')
    .addItem('5. Ativar Backup Mensal Automático (todo dia 1º)', 'ativarGatilhoBackupMensal')
    .addToUi();
}

function configurarPlanilhaAtaIBJP() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(ABAS).forEach(function (nome) {
    let sh = ss.getSheetByName(nome);
    if (!sh) sh = ss.insertSheet(nome);
    const cols = ABAS[nome];
    const headerRange = sh.getRange(1, 1, 1, cols.length);
    const current = headerRange.getValues()[0];
    let diff = false;
    for (let i = 0; i < cols.length; i++) {
      if (String(current[i] || '').trim() !== cols[i]) { diff = true; break; }
    }
    if (diff || sh.getLastRow() === 0) {
      headerRange.setValues([cols]);
      headerRange.setBackground('#58100E').setFontColor('#FFFFFF').setFontWeight('bold');
      sh.setFrozenRows(1);
    }
  });
  // Garante configuração inicial e perfis padrão se vazios
  if (!lerConfigRaw_()) {
    salvarConfig_(defaultConfig_());
  }
  if (!lerTabela_('perfis').length) {
    salvarPerfis_(defaultPerfis_());
  }
  try {
    SpreadsheetApp.getUi().alert('As 9 abas do Sistema de Assembleias IBJP foram verificadas com sucesso!');
  } catch (e) {}
}

function criarAdminInicialPrompt() {
  configurarPlanilhaAtaIBJP();
  const users = lerTabela_('usuarios_admin');
  const idx = users.findIndex(function (u) { return String(u.login).toLowerCase() === 'admin'; });
  const novoAdmin = {
    id: idx >= 0 ? users[idx].id : 'adm-1',
    membro_id: '',
    nome: 'Secretaria IBJP (Admin)',
    email: 'ibjp.secretaria@gmail.com',
    login: 'admin',
    perfil: 'admin',
    ativo: true,
    must_change_password: true,
    last_login_at: idx >= 0 ? (users[idx].last_login_at || '') : '',
    password_updated_at: agoraBrasiliaISO_(),
    password_hash: hashSenha_('ibjp2026')
  };
  if (idx >= 0) users[idx] = novoAdmin;
  else users.push(novoAdmin);
  escreverTabela_('usuarios_admin', users);
  try { CacheService.getScriptCache().remove('ADM_LOCK_admin'); } catch (e) {}
  try {
    SpreadsheetApp.getUi().alert('Usuário admin criado/resetado com sucesso!\n\nLogin: admin\nSenha inicial: ibjp2026\n(O sistema pedirá para trocar pela sua senha pessoal no 1º acesso.)');
  } catch (e) {}
}

function mostrarCotaEmail() {
  const q = MailApp.getRemainingDailyQuota();
  try {
    SpreadsheetApp.getUi().alert('Cota restante de e-mails hoje na conta Gmail: ' + q + ' envios.');
  } catch (e) {}
}

// ── CONTROLE DE CONCORRÊNCIA (LOCKSERVICE + CACHESERVICE) ─────────────────────
function withScriptLock_(fn) {
  const lock = LockService.getScriptLock();
  const acquired = lock.tryLock(LOCK_TIMEOUT_MS);
  if (!acquired) {
    return {
      ok: false,
      retryable: true,
      error: 'Fila de votação momentaneamente cheia. Tentando novamente automaticamente...'
    };
  }
  try {
    const result = fn();
    SpreadsheetApp.flush();
    return result;
  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
}

function invalidarCachePublico_() {
  try {
    CacheService.getScriptCache().remove('ATA_PUBLIC_STATE');
  } catch (e) {}
}

// ── ENDPOINTS HTTP (doGet / doPost) ──────────────────────────────────────────
function doGet(e) {
  try {
    const action = (e && e.parameter && e.parameter.action) || 'public_state';
    if (action === 'ping') {
      return jsonResp_({ ok: true, version: VERSAO_GAS, now_brasilia: agoraBrasiliaISO_() });
    }
    if (action === 'public_state') {
      const noCache = e && e.parameter && e.parameter.nocache === '1';
      return jsonResp_(obterEstadoPublicoCached_(noCache));
    }
    if (action === 'apreciacao_ata') {
      const ataParam = (e && e.parameter && (e.parameter.ata || e.parameter.id)) || '';
      return jsonResp_(obterAtaParaApreciacao_(ataParam));
    }
    return jsonResp_({ ok: false, error: 'Ação GET inválida: ' + action });
  } catch (err) {
    return jsonResp_({ ok: false, error: err.message || String(err) });
  }
}

function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) || '{}';
    const body = JSON.parse(raw);
    const action = String(body.action || '');
    const token = String(body.token || '');
    const payload = body.payload || {};

    // ── AÇÕES PÚBLICAS / DO MEMBRO ──
    if (action === 'member_auth') return jsonResp_(autenticarMembro_(payload));
    if (action === 'member_request_otp') return jsonResp_(enviarOtpMembro_(payload));
    if (action === 'registrar_presenca') {
      return jsonResp_(withScriptLock_(function () { return registrarPresencaLocked_(payload); }));
    }
    if (action === 'registrar_voto') {
      return jsonResp_(withScriptLock_(function () { return registrarVotoLocked_(payload); }));
    }
    if (action === 'registrar_apreciacao') {
      return jsonResp_(withScriptLock_(function () { return registrarApreciacaoLocked_(payload); }));
    }

    // ── AUTENTICAÇÃO ADMIN / MESÁRIO ──
    if (action === 'login') return jsonResp_(loginAdmin_(payload));
    if (action === 'request_password_reset') return jsonResp_(solicitarResetSenhaAdmin_(payload));
    if (action === 'confirm_password_reset') return jsonResp_(confirmarResetSenhaAdmin_(payload));

    // ── ROTAS PROTEGIDAS (EXIGEM SESSÃO ADMIN / SECRETARIA / MESÁRIO) ──
    const sess = validarSessaoAdmin_(token);
    if (!sess) return jsonResp_({ ok: false, authRequired: true, error: 'Sessão expirada. Faça login novamente.' });

    if (action === 'logout') {
      CacheService.getScriptCache().remove('ADM_SESS_' + token);
      return jsonResp_({ ok: true });
    }
    if (action === 'change_password') {
      return jsonResp_(withScriptLock_(function () { return trocarSenhaAdminLocked_(sess, token, payload); }));
    }
    if (action === 'admin_bootstrap') return jsonResp_(montarBootstrapAdmin_(sess));

    // Modo Mesário
    if (action === 'mesario_presenca') {
      if (!temPermissao_(sess, 'modo_mesario')) return jsonResp_({ ok: false, error: 'Seu perfil não possui permissão de Modo Mesário.' });
      return jsonResp_(withScriptLock_(function () { return registrarPresencaMesarioLocked_(sess, payload); }));
    }
    if (action === 'mesario_voto') {
      if (!temPermissao_(sess, 'modo_mesario')) return jsonResp_({ ok: false, error: 'Seu perfil não possui permissão de Modo Mesário.' });
      return jsonResp_(withScriptLock_(function () { return registrarVotoMesarioLocked_(sess, payload); }));
    }

    // Membros
    if (action === 'save_membro') {
      if (!temPermissao_(sess, 'gerir_membros')) return jsonResp_({ ok: false, error: 'Permissão insuficiente (Gerenciar Membros).' });
      return jsonResp_(withScriptLock_(function () { return salvarMembroLocked_(sess, payload); }));
    }
    if (action === 'import_membros') {
      if (!temPermissao_(sess, 'gerir_membros')) return jsonResp_({ ok: false, error: 'Permissão insuficiente (Importar Membros).' });
      return jsonResp_(withScriptLock_(function () { return importarMembrosLocked_(sess, payload); }));
    }
    if (action === 'delete_membro') {
      if (!temPermissao_(sess, 'gerir_membros')) return jsonResp_({ ok: false, error: 'Permissão insuficiente (Excluir Membro).' });
      return jsonResp_(withScriptLock_(function () { return excluirMembroLocked_(sess, payload); }));
    }

    // Assembleias & Pautas
    if (action === 'save_assembleia') {
      if (!temPermissao_(sess, 'gerir_assembleias') && !temPermissao_(sess, 'gerir_ata_pdf')) return jsonResp_({ ok: false, error: 'Permissão insuficiente (Gerenciar Assembleias).' });
      return jsonResp_(withScriptLock_(function () { return salvarAssembleiaLocked_(sess, payload); }));
    }
    if (action === 'set_assembleia_status') {
      if (!temPermissao_(sess, 'gerir_assembleias')) return jsonResp_({ ok: false, error: 'Permissão insuficiente (Abrir/Encerrar Assembleia).' });
      return jsonResp_(withScriptLock_(function () { return alterarStatusAssembleiaLocked_(sess, payload); }));
    }
    if (action === 'save_pauta') {
      if (!temPermissao_(sess, 'gerir_assembleias')) return jsonResp_({ ok: false, error: 'Permissão insuficiente (Gerenciar Pautas).' });
      return jsonResp_(withScriptLock_(function () { return salvarPautaLocked_(sess, payload); }));
    }
    if (action === 'set_pauta_status') {
      if (!temPermissao_(sess, 'gerir_assembleias')) return jsonResp_({ ok: false, error: 'Permissão insuficiente (Controlar Votação).' });
      return jsonResp_(withScriptLock_(function () { return alterarStatusPautaLocked_(sess, payload); }));
    }

    // Configurações
    if (action === 'save_config') {
      if (!temPermissao_(sess, 'gerir_config')) return jsonResp_({ ok: false, error: 'Permissão insuficiente (Configurações).' });
      return jsonResp_(withScriptLock_(function () { return salvarConfigAdminLocked_(sess, payload); }));
    }

    // Operadores & Perfis Personalizados
    if (action === 'save_usuario_admin') {
      if (!temPermissao_(sess, 'gerir_operadores')) return jsonResp_({ ok: false, error: 'Permissão insuficiente (Gerenciar Operadores).' });
      return jsonResp_(withScriptLock_(function () { return salvarUsuarioAdminLocked_(sess, payload); }));
    }
    if (action === 'admin_reset_password') {
      if (!temPermissao_(sess, 'gerir_operadores')) return jsonResp_({ ok: false, error: 'Permissão insuficiente (Resetar Senha).' });
      return jsonResp_(withScriptLock_(function () { return resetarSenhaOperadorLocked_(sess, payload); }));
    }
    if (action === 'save_perfil') {
      if (!temPermissao_(sess, 'gerir_operadores')) return jsonResp_({ ok: false, error: 'Permissão insuficiente (Gerenciar Perfis).' });
      return jsonResp_(withScriptLock_(function () { return salvarPerfilLocked_(sess, payload); }));
    }
    if (action === 'delete_perfil') {
      if (!temPermissao_(sess, 'gerir_operadores')) return jsonResp_({ ok: false, error: 'Permissão insuficiente (Excluir Perfil).' });
      return jsonResp_(withScriptLock_(function () { return excluirPerfilLocked_(sess, payload); }));
    }

    // Ata & PDF
    if (action === 'gerar_rascunho_ata') {
      if (!temPermissao_(sess, 'gerir_ata_pdf')) return jsonResp_({ ok: false, error: 'Permissão insuficiente (Gerar Ata).' });
      return jsonResp_(gerarRascunhoAta_(payload.assembleia_id));
    }
    if (action === 'revisar_ata_ia') {
      if (!temPermissao_(sess, 'gerir_ata_pdf')) return jsonResp_({ ok: false, error: 'Permissão insuficiente (Revisar Ata com IA).' });
      return jsonResp_(revisarAtaComGemini_(payload));
    }
    if (action === 'gerar_pdf_ata') {
      if (!temPermissao_(sess, 'gerir_ata_pdf')) return jsonResp_({ ok: false, error: 'Permissão insuficiente (Emitir PDF SHA-256).' });
      return jsonResp_(withScriptLock_(function () { return gerarPdfAtaLocked_(sess, payload); }));
    }
    if (action === 'publicar_apreciacao') {
      if (!temPermissao_(sess, 'gerir_ata_pdf')) return jsonResp_({ ok: false, error: 'Permissão insuficiente (Publicar Ata para Apreciação).' });
      return jsonResp_(withScriptLock_(function () { return publicarApreciacaoLocked_(sess, payload); }));
    }
    if (action === 'atualizar_parecer') {
      if (!temPermissao_(sess, 'gerir_ata_pdf')) return jsonResp_({ ok: false, error: 'Permissão insuficiente (Responder Parecer).' });
      return jsonResp_(withScriptLock_(function () { return atualizarParecerLocked_(sess, payload); }));
    }
    if (action === 'extrair_financeiro_ia') {
      if (!temPermissao_(sess, 'gerir_assembleias')) return jsonResp_({ ok: false, error: 'Permissão insuficiente (Importar Financeiro).' });
      return jsonResp_(extrairFinanceiroComGemini_(payload));
    }
    if (action === 'upload_pdf_assinado') {
      if (!temPermissao_(sess, 'gerir_ata_pdf')) return jsonResp_({ ok: false, error: 'Permissão insuficiente (Arquivar PDF Assinado).' });
      return jsonResp_(withScriptLock_(function () { return uploadPdfAssinadoLocked_(sess, payload); }));
    }
    if (action === 'destravar_ata') {
      if (!temPermissao_(sess, 'gerir_config') && sess.perfil !== 'admin') return jsonResp_({ ok: false, error: 'Apenas Administrador ou perfil com Configurações pode destravar uma ata assinada.' });
      return jsonResp_(withScriptLock_(function () { return destravarAtaLocked_(sess, payload); }));
    }
    if (action === 'executar_backup_drive') {
      if (!temPermissao_(sess, 'gerir_config') && sess.perfil !== 'admin') return jsonResp_({ ok: false, error: 'Permissão insuficiente (Backup Drive).' });
      return jsonResp_(executarBackupPlanilhaDrive_(sess, false));
    }
    if (action === 'delete_assembleia_teste') {
      if (!temPermissao_(sess, 'gerir_assembleias')) return jsonResp_({ ok: false, error: 'Permissão insuficiente (Excluir Simulação).' });
      return jsonResp_(withScriptLock_(function () { return excluirAssembleiaTesteLocked_(sess, payload); }));
    }

    return jsonResp_({ ok: false, error: 'Ação POST desconhecida: ' + action });
  } catch (err) {
    return jsonResp_({ ok: false, error: err.message || String(err) });
  }
}

// ── ESTADO PÚBLICO (CACHEADO PARA 60–100 CELULARES + TELÃO) ──────────────────
function obterEstadoPublicoCached_(noCache) {
  const cache = CacheService.getScriptCache();
  if (!noCache) {
    const hit = cache.get('ATA_PUBLIC_STATE');
    if (hit) {
      try { return JSON.parse(hit); } catch (e) {}
    }
  }
  const cfg = lerConfig_();
  const membrosAtivos = lerTabela_('membros').filter(function (m) { return bool_(m.status_ativo); });
  const assembleias = lerTabela_('assembleias');
  const ativa = assembleias.find(function (a) { return a.status === 'aberta'; })
    || assembleias.find(function (a) { return a.status === 'agendada'; })
    || assembleias[assembleias.length - 1]
    || null;

  let presencasCount = 0;
  let pautasPub = [];
  if (ativa) {
    const pres = lerTabela_('presencas').filter(function (p) { return p.assembleia_id === ativa.id; });
    presencasCount = pres.length;
    const votosAll = lerTabela_('votos').filter(function (v) { return v.assembleia_id === ativa.id; });
    const pautas = lerTabela_('pautas')
      .filter(function (p) { return p.assembleia_id === ativa.id; })
      .sort(function (a, b) { return Number(a.ordem || 0) - Number(b.ordem || 0); });

    pautasPub = pautas.map(function (p) {
      const opcoes = parseJsonSafe_(p.opcoes_json, []);
      const vPauta = votosAll.filter(function (v) { return v.pauta_id === p.id; });
      const contagem = {};
      opcoes.forEach(function (o) { contagem[o] = 0; });
      vPauta.forEach(function (v) {
        contagem[v.opcao_escolhida] = (contagem[v.opcao_escolhida] || 0) + 1;
      });
      return {
        id: p.id,
        ordem: Number(p.ordem || 0),
        categoria: p.categoria,
        titulo: p.titulo,
        descricao: p.descricao,
        tipo_voto: p.tipo_voto,
        regra_aprovacao: p.regra_aprovacao,
        somente_maiores_18: bool_(p.somente_maiores_18),
        opcoes: opcoes,
        status: p.status,
        total_votos: vPauta.length,
        contagem: contagem,
        resultado_resumo: p.resultado_resumo || ''
      };
    });
  }

  const totalAtivos = membrosAtivos.length;
  const est = cfg.estatuto || {};
  const quorum1aPct = ativa && ativa.tipo === 'extraordinaria' ? (est.quorumExtraordinaria1aPct || 50) : (est.quorumOrdinaria1aPct || 25);
  const quorum1aMin = ativa && ativa.tipo === 'extraordinaria'
    ? Math.floor(totalAtivos / 2) + 1
    : Math.ceil(totalAtivos * (quorum1aPct / 100));
  const quorum2aExtraMin = Math.ceil(totalAtivos / 3);

  const resp = {
    ok: true,
    version: VERSAO_GAS,
    now_brasilia: agoraBrasiliaISO_(),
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
      quorum1aPct: quorum1aPct,
      quorum1aMin: quorum1aMin,
      quorum2aExtraMin: quorum2aExtraMin,
      intervalo2aChamadaMin: est.intervalo2aChamadaMin || 30,
      idadeMaioridadeCivil: est.idadeMaioridadeCivil || 18,
      exigirGeolocalizacao: Boolean(est.exigirGeolocalizacao)
    },
    membros_ativos_total: totalAtivos,
    assembleia: ativa ? {
      id: ativa.id,
      numero_ata: Number(ativa.numero_ata || 0),
      modo_teste: bool_(ativa.modo_teste),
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
      hash_conteudo_sha256: ativa.hash_conteudo_sha256 || '',
      pdf_url: ativa.pdf_url || ''
    } : null,
    pautas: pautasPub
  };

  try { cache.put('ATA_PUBLIC_STATE', JSON.stringify(resp), CACHE_PUBLIC_TTL); } catch (e) {}
  return resp;
}

// ── AUTENTICAÇÃO DO MEMBRO (CPF + NASCIMENTO + PIN DA SESSÃO OU OTP E-MAIL) ─
function autenticarMembro_(payload) {
  const cpf = onlyDigits_(payload.cpf);
  const assembleiaId = String(payload.assembleia_id || '').trim();
  const dataNasc = String(payload.data_nascimento || '').trim().slice(0, 10);
  const pinSessao = String(payload.codigo_sessao_pin || '').trim();
  const otpCodigo = String(payload.otp_codigo || '').trim();

  if (cpf.length !== 11) return { ok: false, error: 'Informe um CPF válido com 11 dígitos.' };

  const assembleias = lerTabela_('assembleias');
  const asm = assembleias.find(function (a) { return assembleiaId ? a.id === assembleiaId : a.status === 'aberta'; });
  if (!asm) return { ok: false, error: 'Nenhuma assembleia aberta no momento.' };
  if (asm.status !== 'aberta') return { ok: false, error: 'Esta assembleia não está aberta para check-in/votação.' };

  const membros = lerTabela_('membros');
  const membro = membros.find(function (m) { return onlyDigits_(m.cpf) === cpf; });
  if (!membro) return { ok: false, error: 'CPF não encontrado no rol de membros da IBJP. Procure a Mesa da Secretaria.' };
  if (!bool_(membro.status_ativo)) return { ok: false, error: 'Cadastro de membro inativo. Procure a Mesa da Secretaria.' };

  const modo = asm.modo_validacao || 'cpf_nasc_pin';
  if (modo === 'otp_email') {
    const cache = CacheService.getScriptCache();
    const savedOtp = cache.get('MEM_OTP_' + asm.id + '_' + membro.id);
    if (!savedOtp || savedOtp !== otpCodigo) {
      return { ok: false, error: 'Código OTP inválido ou expirado. Solicite um novo código ou procure o Mesário.' };
    }
    cache.remove('MEM_OTP_' + asm.id + '_' + membro.id);
  } else {
    // Modo padrão zero-cota Gmail: CPF + Data de Nascimento + Código da Sessão (Telão/WhatsApp)
    if (!pinSessao || pinSessao !== String(asm.codigo_sessao_pin || '').trim()) {
      return { ok: false, error: 'Código da sessão incorreto. Confira o código de 6 dígitos no Telão ou no grupo oficial.' };
    }
    const nascCadastro = String(membro.data_nascimento || '').trim().slice(0, 10);
    if (nascCadastro && dataNasc !== nascCadastro) {
      return { ok: false, error: 'Data de nascimento não confere com o cadastro da secretaria.' };
    }
  }

  const presencas = lerTabela_('presencas').filter(function (p) { return p.assembleia_id === asm.id; });
  const jaPresente = presencas.find(function (p) { return p.membro_id === membro.id; });

  // Verifica em quais pautas este membro já votou (calculando o token sem expor escolha)
  const pautas = lerTabela_('pautas').filter(function (p) { return p.assembleia_id === asm.id; });
  const votos = lerTabela_('votos').filter(function (v) { return v.assembleia_id === asm.id; });
  const tokenSet = {};
  votos.forEach(function (v) { tokenSet[v.token_controle_unico] = true; });
  const pautasVotadas = [];
  pautas.forEach(function (p) {
    const tok = gerarTokenVotoUnico_(asm.id, p.id, membro.id);
    if (tokenSet[tok]) pautasVotadas.push(p.id);
  });

  const idade = calcularIdade_(membro.data_nascimento);
  const memberToken = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
  const sessObj = {
    membro_id: membro.id,
    membro_nome: membro.nome_completo,
    cpf_mascarado: maskCpf_(cpf),
    assembleia_id: asm.id,
    metodo_validacao: modo,
    idade: idade,
    maior_18: idade === null ? true : idade >= 18
  };
  CacheService.getScriptCache().put('MEM_SESS_' + memberToken, JSON.stringify(sessObj), 21600); // 6h

  return {
    ok: true,
    member_token: memberToken,
    membro: {
      id: membro.id,
      nome_completo: membro.nome_completo,
      cpf_mascarado: maskCpf_(cpf),
      cargo_igreja: membro.cargo_igreja || 'Membro',
      maior_18: sessObj.maior_18
    },
    ja_presente: Boolean(jaPresente),
    presenca_timestamp: jaPresente ? jaPresente.timestamp_brasilia : '',
    pautas_votadas: pautasVotadas
  };
}

function enviarOtpMembro_(payload) {
  const cpf = onlyDigits_(payload.cpf);
  const assembleiaId = String(payload.assembleia_id || '').trim();
  if (cpf.length !== 11) return { ok: false, error: 'Informe um CPF válido.' };
  if (MailApp.getRemainingDailyQuota() <= 5) {
    return { ok: false, error: 'Cota diária de e-mail da conta gratuita próxima do limite. Use a validação por Data de Nascimento + PIN ou procure o Mesário.' };
  }
  const membros = lerTabela_('membros');
  const m = membros.find(function (x) { return onlyDigits_(x.cpf) === cpf && bool_(x.status_ativo); });
  if (!m || !m.email) return { ok: false, error: 'Membro não encontrado ou sem e-mail cadastrado. Procure o Mesário.' };

  const code = String(Math.floor(100000 + Math.random() * 900000));
  CacheService.getScriptCache().put('MEM_OTP_' + assembleiaId + '_' + m.id, code, 900);
  const cfg = lerConfig_();
  const plain = 'Olá, ' + m.nome_completo + '.\n\nSeu código OTP de acesso à Assembleia da ' + (cfg.churchName || 'IBJP') + ' é: ' + code + '\n\nVálido por 15 minutos.';
  const html = montarEmailHtmlIBJP_(cfg, {
    kicker: 'ACESSO À ASSEMBLEIA',
    titulo: 'Seu Código de Verificação (OTP)',
    saudacao: 'Graça e paz, ' + m.nome_completo + '!',
    intro: 'Use o código de 6 dígitos abaixo para validar sua presença e participar das votações da assembleia:',
    destaqueRotulo: 'CÓDIGO DE ACESSO (VÁLIDO POR 15 MINUTOS)',
    destaqueValor: code,
    rodapeNota: 'Se você não solicitou este código, ignore este e-mail com segurança.'
  });
  GmailApp.sendEmail(m.email, '[' + (cfg.shortName || 'IBJP') + '] Código de acesso à Assembleia: ' + code, plain, {
    htmlBody: html,
    name: (cfg.shortName || 'IBJP') + ' · Secretaria de Assembleias'
  });
  return { ok: true, message: 'Código OTP enviado para o e-mail cadastrado (' + mascararEmail_(m.email) + ').' };
}

// ── REGISTRO DE PRESENÇA (LOCKSERVICE + TRILHA JURÍDICA MP 2.200-2/2001) ─────
function registrarPresencaLocked_(payload) {
  const memberToken = String(payload.member_token || '');
  const sessRaw = CacheService.getScriptCache().get('MEM_SESS_' + memberToken);
  if (!sessRaw) return { ok: false, authRequired: true, error: 'Sessão de membro expirada. Identifique-se novamente.' };
  const sess = JSON.parse(sessRaw);

  const assembleias = lerTabela_('assembleias');
  const asm = assembleias.find(function (a) { return a.id === sess.assembleia_id; });
  if (!asm || asm.status !== 'aberta') return { ok: false, error: 'Assembleia encerrada para registro de presença.' };

  const presencas = lerTabela_('presencas');
  const existente = presencas.find(function (p) { return p.assembleia_id === asm.id && p.membro_id === sess.membro_id; });
  if (existente) {
    return { ok: true, already: true, presenca: existente };
  }

  const ts = agoraBrasiliaISO_();
  const rowObj = {
    id: 'pre-' + Utilities.getUuid().slice(0, 12),
    assembleia_id: asm.id,
    membro_id: sess.membro_id,
    membro_nome: sess.membro_nome,
    cpf_mascarado: sess.cpf_mascarado,
    metodo_validacao: sess.metodo_validacao || 'cpf_nasc_pin',
    timestamp_brasilia: ts,
    ip_address: String(payload.ip_address || 'nao-informado').slice(0, 64),
    user_agent: String(payload.user_agent || 'nao-informado').slice(0, 260),
    latitude: payload.latitude !== undefined && payload.latitude !== '' ? String(payload.latitude) : '',
    longitude: payload.longitude !== undefined && payload.longitude !== '' ? String(payload.longitude) : '',
    registrado_por_mesario_id: '',
    mesario_nome: ''
  };
  anexarLinha_('presencas', rowObj);
  atualizarQuorumAssembleia_(asm.id);
  registrarAuditoria_(sess.membro_nome, 'membro', 'presenca', 'CHECKIN_MEMBRO', asm.id, 'ok', 'Método: ' + rowObj.metodo_validacao, rowObj.ip_address);
  invalidarCachePublico_();

  return { ok: true, already: false, presenca: rowObj };
}

// ── REGISTRO DE VOTO (LOCKSERVICE + SIGILO ABSOLUTO EM VOTO SECRETO) ─────────
function registrarVotoLocked_(payload) {
  const memberToken = String(payload.member_token || '');
  const pautaId = String(payload.pauta_id || '');
  const opcao = String(payload.opcao_escolhida || '').trim();

  const sessRaw = CacheService.getScriptCache().get('MEM_SESS_' + memberToken);
  if (!sessRaw) return { ok: false, authRequired: true, error: 'Sessão expirada. Identifique-se novamente.' };
  const sess = JSON.parse(sessRaw);

  const pautas = lerTabela_('pautas');
  const pauta = pautas.find(function (p) { return p.id === pautaId && p.assembleia_id === sess.assembleia_id; });
  if (!pauta) return { ok: false, error: 'Pauta não encontrada.' };
  if (pauta.status !== 'aberta') return { ok: false, error: 'Esta pauta não está aberta para votação no momento.' };
  if (pauta.tipo_voto === 'informativo') return { ok: false, error: 'Esta pauta é apenas informativa.' };

  // Regra Estatutária Art. 10, Parágrafo Único (Maioridade Civil)
  if (bool_(pauta.somente_maiores_18) && !sess.maior_18) {
    return { ok: false, error: 'Conforme Art. 10, Parágrafo Único do Estatuto, apenas membros com maioridade civil (18+) votam nesta matéria.' };
  }

  const opcoes = parseJsonSafe_(pauta.opcoes_json, []);
  if (opcoes.indexOf(opcao) === -1) return { ok: false, error: 'Opção de voto inválida.' };

  // Exige presença registrada na assembleia
  const presencas = lerTabela_('presencas');
  const presente = presencas.some(function (p) { return p.assembleia_id === sess.assembleia_id && p.membro_id === sess.membro_id; });
  if (!presente) return { ok: false, error: 'Confirme sua presença na assembleia antes de votar.' };

  const tokenUnico = gerarTokenVotoUnico_(sess.assembleia_id, pauta.id, sess.membro_id);
  const votos = lerTabela_('votos');
  if (votos.some(function (v) { return v.pauta_id === pauta.id && v.token_controle_unico === tokenUnico; })) {
    return { ok: false, error: 'Seu voto nesta pauta já foi computado.' };
  }

  const isSecreto = pauta.tipo_voto === 'secreto';
  const votoRow = {
    id: 'vot-' + Utilities.getUuid().slice(0, 12),
    assembleia_id: sess.assembleia_id,
    pauta_id: pauta.id,
    opcao_escolhida: opcao,
    timestamp_brasilia: agoraBrasiliaISO_(),
    token_controle_unico: tokenUnico,
    via_mesario: false,
    // REGRA INEGOCIÁVEL (AGENT.md): NUNCA gravar identidade do votante em voto secreto!
    votante_nominal: isSecreto ? '' : sess.membro_nome
  };
  anexarLinha_('votos', votoRow);
  invalidarCachePublico_();

  return {
    ok: true,
    pauta_id: pauta.id,
    recibo_token: tokenUnico.slice(0, 12).toUpperCase(),
    timestamp_brasilia: votoRow.timestamp_brasilia,
    sigilo_garantido: isSecreto
  };
}

// ── MODO MESÁRIO (CONTINGÊNCIA PRESENCIAL PARA IDOSOS / SEM CELULAR) ─────────
function registrarPresencaMesarioLocked_(sess, payload) {
  const assembleiaId = String(payload.assembleia_id || '');
  const membroId = String(payload.membro_id || '');
  const assembleias = lerTabela_('assembleias');
  const asm = assembleias.find(function (a) { return a.id === assembleiaId; });
  if (!asm || asm.status !== 'aberta') return { ok: false, error: 'Assembleia precisa estar aberta.' };

  const membros = lerTabela_('membros');
  const m = membros.find(function (x) { return x.id === membroId && bool_(x.status_ativo); });
  if (!m) return { ok: false, error: 'Membro ativo não encontrado.' };

  const presencas = lerTabela_('presencas');
  const ja = presencas.find(function (p) { return p.assembleia_id === asm.id && p.membro_id === m.id; });
  if (ja) return { ok: true, already: true, presenca: ja };

  const rowObj = {
    id: 'pre-' + Utilities.getUuid().slice(0, 12),
    assembleia_id: asm.id,
    membro_id: m.id,
    membro_nome: m.nome_completo,
    cpf_mascarado: maskCpf_(m.cpf),
    metodo_validacao: 'mesario',
    timestamp_brasilia: agoraBrasiliaISO_(),
    ip_address: String(payload.ip_address || 'mesa-secretaria'),
    user_agent: String(payload.user_agent || 'Modo Mesário IBJP').slice(0, 260),
    latitude: '',
    longitude: '',
    registrado_por_mesario_id: sess.userId,
    mesario_nome: sess.nome
  };
  anexarLinha_('presencas', rowObj);
  atualizarQuorumAssembleia_(asm.id);
  registrarAuditoria_(sess.nome, sess.perfil, 'mesario', 'MESARIO_PRESENCA', m.nome_completo, 'ok', 'Assembleia ' + asm.id, rowObj.ip_address);
  invalidarCachePublico_();

  return { ok: true, already: false, presenca: rowObj };
}

function registrarVotoMesarioLocked_(sess, payload) {
  const assembleiaId = String(payload.assembleia_id || '');
  const pautaId = String(payload.pauta_id || '');
  const membroId = String(payload.membro_id || '');
  const opcao = String(payload.opcao_escolhida || '').trim();

  const pautas = lerTabela_('pautas');
  const pauta = pautas.find(function (p) { return p.id === pautaId && p.assembleia_id === assembleiaId; });
  if (!pauta || pauta.status !== 'aberta') return { ok: false, error: 'Pauta não está aberta para votação.' };

  const opcoes = parseJsonSafe_(pauta.opcoes_json, []);
  if (opcoes.indexOf(opcao) === -1) return { ok: false, error: 'Opção de voto inválida.' };

  const membros = lerTabela_('membros');
  const m = membros.find(function (x) { return x.id === membroId && bool_(x.status_ativo); });
  if (!m) return { ok: false, error: 'Membro ativo não encontrado.' };

  if (bool_(pauta.somente_maiores_18)) {
    const idade = calcularIdade_(m.data_nascimento);
    if (idade !== null && idade < 18) {
      return { ok: false, error: 'Membro menor de 18 anos não habilitado para esta matéria (Art. 10, Parágrafo Único do Estatuto).' };
    }
  }

  // Garante presença automática se ainda não estiver na lista
  const presencas = lerTabela_('presencas');
  if (!presencas.some(function (p) { return p.assembleia_id === assembleiaId && p.membro_id === m.id; })) {
    registrarPresencaMesarioLocked_(sess, { assembleia_id: assembleiaId, membro_id: m.id, ip_address: payload.ip_address, user_agent: payload.user_agent });
  }

  const tokenUnico = gerarTokenVotoUnico_(assembleiaId, pauta.id, m.id);
  const votos = lerTabela_('votos');
  if (votos.some(function (v) { return v.pauta_id === pauta.id && v.token_controle_unico === tokenUnico; })) {
    return { ok: false, error: 'Este membro já possui voto computado nesta pauta.' };
  }

  const isSecreto = pauta.tipo_voto === 'secreto';
  const votoRow = {
    id: 'vot-' + Utilities.getUuid().slice(0, 12),
    assembleia_id: assembleiaId,
    pauta_id: pauta.id,
    opcao_escolhida: opcao,
    timestamp_brasilia: agoraBrasiliaISO_(),
    token_controle_unico: tokenUnico,
    via_mesario: true,
    votante_nominal: isSecreto ? '' : (m.nome_completo + ' (via Mesário: ' + sess.nome + ')')
  };
  anexarLinha_('votos', votoRow);
  // Na auditoria do mesário, NUNCA logamos a opção escolhida se o voto for secreto!
  registrarAuditoria_(sess.nome, sess.perfil, 'mesario', 'MESARIO_VOTO', pauta.id, 'ok', isSecreto ? 'Voto secreto assistido computado (sigilo preservado)' : ('Voto assistido para ' + m.nome_completo), String(payload.ip_address || ''));
  invalidarCachePublico_();

  return { ok: true, recibo_token: tokenUnico.slice(0, 12).toUpperCase(), sigilo_garantido: isSecreto };
}

// ── ADMIN BOOTSTRAP E CRUDs ──────────────────────────────────────────────────
function montarBootstrapAdmin_(sess) {
  const cfg = lerConfig_();
  const membros = lerTabela_('membros');
  const assembleias = lerTabela_('assembleias');
  const pautas = lerTabela_('pautas');
  const presencas = lerTabela_('presencas');
  const votos = lerTabela_('votos');
  const auditoria = lerTabela_('auditoria').slice(-200).reverse();
  const usuarios = lerTabela_('usuarios_admin').map(function (u) {
    return {
      id: u.id, membro_id: u.membro_id, nome: u.nome, email: u.email, login: u.login,
      perfil: u.perfil, ativo: bool_(u.ativo), must_change_password: bool_(u.must_change_password),
      last_login_at: u.last_login_at
    };
  });

  // Agrega contagem de votos por pauta (sem nunca devolver dados que quebrem sigilo)
  const votosResumo = {};
  votos.forEach(function (v) {
    if (!votosResumo[v.pauta_id]) votosResumo[v.pauta_id] = { total: 0, contagem: {}, nominais: [] };
    votosResumo[v.pauta_id].total++;
    votosResumo[v.pauta_id].contagem[v.opcao_escolhida] = (votosResumo[v.pauta_id].contagem[v.opcao_escolhida] || 0) + 1;
    if (v.votante_nominal) {
      votosResumo[v.pauta_id].nominais.push({ nome: v.votante_nominal, opcao: v.opcao_escolhida, timestamp: v.timestamp_brasilia });
    }
  });

  const perfis = lerPerfis_();
  const sessAtual = Object.assign({}, sess, { perms: resolverPerfil_(sess.perfil).perms });
  return {
    ok: true,
    version: VERSAO_GAS,
    now_brasilia: agoraBrasiliaISO_(),
    email_quota_remaining: MailApp.getRemainingDailyQuota(),
    session: sessAtual,
    config: cfg,
    perfis: perfis,
    membros: membros,
    assembleias: assembleias,
    pautas: pautas,
    presencas: presencas,
    apreciacoes: lerTabela_('apreciacoes'),
    votos_resumo: votosResumo,
    usuarios_admin: temPermissao_(sessAtual, 'gerir_operadores') ? usuarios : [],
    auditoria: temPermissao_(sessAtual, 'ver_auditoria') ? auditoria : []
  };
}

function salvarMembroLocked_(sess, payload) {
  const cpf = onlyDigits_(payload.cpf);
  const nome = String(payload.nome_completo || '').trim();
  if (!nome) return { ok: false, error: 'Nome completo é obrigatório.' };
  if (cpf.length !== 11) return { ok: false, error: 'CPF deve conter 11 dígitos.' };

  const lista = lerTabela_('membros');
  const id = String(payload.id || '').trim();
  const dup = lista.find(function (m) { return onlyDigits_(m.cpf) === cpf && m.id !== id; });
  if (dup) return { ok: false, error: 'Já existe um membro cadastrado com este CPF (' + dup.nome_completo + ').' };

  const obj = {
    id: id || ('mem-' + Utilities.getUuid().slice(0, 10)),
    nome_completo: nome,
    cpf: cpf,
    cpf_ult4: cpf.slice(-4),
    telefone_whatsapp: onlyDigits_(payload.telefone_whatsapp || ''),
    email: String(payload.email || '').trim().toLowerCase(),
    data_nascimento: String(payload.data_nascimento || '').trim().slice(0, 10),
    status_ativo: payload.status_ativo !== false,
    cargo_igreja: String(payload.cargo_igreja || 'Membro').trim(),
    perfil: String(payload.perfil || 'membro').trim(),
    updated_at: agoraBrasiliaISO_()
  };

  const idx = lista.findIndex(function (m) { return m.id === obj.id; });
  if (idx >= 0) lista[idx] = obj;
  else lista.push(obj);
  escreverTabela_('membros', lista);
  registrarAuditoria_(sess.nome, sess.perfil, 'membros', idx >= 0 ? 'ATUALIZAR_MEMBRO' : 'CRIAR_MEMBRO', obj.nome_completo, 'ok', 'CPF final ' + obj.cpf_ult4, '');
  invalidarCachePublico_();
  return { ok: true, membro: obj };
}

function importarMembrosLocked_(sess, payload) {
  const itens = Array.isArray(payload.membros) ? payload.membros : [];
  if (!itens.length) return { ok: false, error: 'Nenhum membro enviado para importação.' };
  const lista = lerTabela_('membros');
  const byCpf = {};
  lista.forEach(function (m, i) { byCpf[onlyDigits_(m.cpf)] = i; });
  let inseridos = 0;
  let atualizados = 0;
  let ignorados = 0;

  itens.forEach(function (it) {
    const cpf = onlyDigits_(it.cpf);
    const nome = String(it.nome_completo || '').trim();
    if (!nome || cpf.length !== 11) { ignorados++; return; }
    const existingIdx = byCpf[cpf];
    const obj = {
      id: existingIdx !== undefined ? lista[existingIdx].id : ('mem-' + Utilities.getUuid().slice(0, 10)),
      nome_completo: nome,
      cpf: cpf,
      cpf_ult4: cpf.slice(-4),
      telefone_whatsapp: onlyDigits_(it.telefone_whatsapp || ''),
      email: String(it.email || '').trim().toLowerCase(),
      data_nascimento: String(it.data_nascimento || '').trim().slice(0, 10),
      status_ativo: it.status_ativo !== false,
      cargo_igreja: String(it.cargo_igreja || 'Membro').trim(),
      perfil: String(it.perfil || 'membro').trim(),
      updated_at: agoraBrasiliaISO_()
    };
    if (existingIdx !== undefined) {
      lista[existingIdx] = obj;
      atualizados++;
    } else {
      byCpf[cpf] = lista.length;
      lista.push(obj);
      inseridos++;
    }
  });

  escreverTabela_('membros', lista);
  registrarAuditoria_(sess.nome, sess.perfil, 'membros', 'IMPORTAR_LOTE', 'membros', 'ok', 'Inseridos: ' + inseridos + ', Atualizados: ' + atualizados + ', Ignorados: ' + ignorados, '');
  invalidarCachePublico_();
  return { ok: true, inseridos: inseridos, atualizados: atualizados, ignorados: ignorados };
}

function salvarAssembleiaLocked_(sess, payload) {
  const cfg = lerConfig_();
  const lista = lerTabela_('assembleias');
  const id = String(payload.id || '').trim();
  const idx = id ? lista.findIndex(function (a) { return a.id === id; }) : -1;
  const prev = idx >= 0 ? lista[idx] : {};
  if (idx >= 0 && bool_(prev.ata_travada) && payload.ata_texto_final !== undefined && String(payload.ata_texto_final) !== String(prev.ata_texto_final || '')) {
    return { ok: false, error: 'Esta Ata está TRAVADA (já aprovada e assinada no Gov.br). Para qualquer correção excepcional, um Administrador deve destravá-la com registro em Auditoria.' };
  }
  const modoTeste = idx >= 0 ? bool_(prev.modo_teste) : bool_(payload.modo_teste);
  const numAta = modoTeste ? 0 : Number(payload.numero_ata || prev.numero_ata || cfg.proximoNumeroAta || 291);

  const obj = {
    id: idx >= 0 ? prev.id : ((modoTeste ? 'teste-' : ('asm-' + numAta + '-')) + Utilities.getUuid().slice(0, 6)),
    numero_ata: numAta,
    modo_teste: modoTeste,
    tipo: payload.tipo === 'extraordinaria' ? 'extraordinaria' : 'ordinaria',
    titulo: String(payload.titulo || (modoTeste ? 'Simulação / Treinamento da Secretaria' : ('Assembleia ' + (payload.tipo === 'extraordinaria' ? 'Extraordinária' : 'Ordinária') + ' — Ata nº ' + numAta))).trim(),
    data_assembleia: String(payload.data_assembleia || prev.data_assembleia || hojeBrasiliaISO_()).slice(0, 10),
    hora_1a_chamada: String(payload.hora_1a_chamada || prev.hora_1a_chamada || '09:00'),
    hora_2a_chamada: String(payload.hora_2a_chamada || prev.hora_2a_chamada || ''),
    hora_encerramento: String(payload.hora_encerramento || prev.hora_encerramento || ''),
    modalidade: String(payload.modalidade || prev.modalidade || 'hibrida'),
    modo_validacao: String(payload.modo_validacao || prev.modo_validacao || (cfg.estatuto && cfg.estatuto.modoValidacaoPadrao) || 'cpf_nasc_pin'),
    local_endereco: String(payload.local_endereco || prev.local_endereco || cfg.address || ''),
    presidente_nome: String(payload.presidente_nome || prev.presidente_nome || (cfg.diretoria && cfg.diretoria.primeiroPresidente) || ''),
    presidente_cargo: String(payload.presidente_cargo || prev.presidente_cargo || (cfg.diretoria && cfg.diretoria.primeiroPresidenteCargo) || 'Pastor e Presidente da Igreja'),
    secretario_nome: String(payload.secretario_nome || prev.secretario_nome || (cfg.diretoria && cfg.diretoria.primeiroSecretario) || ''),
    secretario_cargo: String(payload.secretario_cargo || prev.secretario_cargo || (cfg.diretoria && cfg.diretoria.primeiroSecretarioCargo) || 'primeira secretária'),
    hino_abertura: String(payload.hino_abertura != null ? payload.hino_abertura : (prev.hino_abertura || '')),
    oracao_abertura: String(payload.oracao_abertura != null ? payload.oracao_abertura : (prev.oracao_abertura || '')),
    oracao_encerramento: String(payload.oracao_encerramento != null ? payload.oracao_encerramento : (prev.oracao_encerramento || '')),
    token_qrcode: String(payload.token_qrcode || prev.token_qrcode || ('IBJP' + numAta)),
    codigo_sessao_pin: String(payload.codigo_sessao_pin || prev.codigo_sessao_pin || String(Math.floor(100000 + Math.random() * 900000))),
    status: String(payload.status || prev.status || 'agendada'),
    quorum_total: Number(prev.quorum_total || 0),
    ata_texto_final: String(payload.ata_texto_final != null ? payload.ata_texto_final : (prev.ata_texto_final || '')),
    hash_conteudo_sha256: String(prev.hash_conteudo_sha256 || ''),
    hash_pdf_sha256: String(prev.hash_pdf_sha256 || ''),
    pdf_drive_file_id: String(prev.pdf_drive_file_id || ''),
    pdf_url: String(prev.pdf_url || ''),
    apreciacao_aberta: bool_(prev.apreciacao_aberta),
    apreciacao_prazo: String(prev.apreciacao_prazo || ''),
    apreciacao_resumo: String(prev.apreciacao_resumo || ''),
    apreciacao_publicada_em: String(prev.apreciacao_publicada_em || ''),
    ata_travada: bool_(prev.ata_travada),
    ata_status_assinatura: String(prev.ata_status_assinatura || ''),
    pdf_assinado_sec_url: String(prev.pdf_assinado_sec_url || ''),
    pdf_assinado_final_url: String(prev.pdf_assinado_final_url || ''),
    pdf_cartorio_url: String(prev.pdf_cartorio_url || ''),
    ata_aprovada_em: String(prev.ata_aprovada_em || ''),
    created_at: prev.created_at || agoraBrasiliaISO_(),
    updated_at: agoraBrasiliaISO_()
  };

  if (idx >= 0) lista[idx] = obj;
  else {
    lista.push(obj);
    // REGRA JURÍDICA: Modo Teste NUNCA altera a numeração oficial de atas!
    if (!modoTeste && numAta >= Number(cfg.proximoNumeroAta || 291)) {
      cfg.proximoNumeroAta = numAta + 1;
      salvarConfig_(cfg);
    }
  }
  escreverTabela_('assembleias', lista);
  registrarAuditoria_(
    sess.nome, sess.perfil,
    modoTeste ? 'teste' : 'assembleia',
    modoTeste ? (idx >= 0 ? 'ATUALIZAR_ASSEMBLEIA_TESTE' : 'CRIAR_ASSEMBLEIA_TESTE') : (idx >= 0 ? 'ATUALIZAR_ASSEMBLEIA' : 'CRIAR_ASSEMBLEIA'),
    modoTeste ? ('[TESTE] ' + obj.titulo) : ('Ata ' + obj.numero_ata),
    'ok',
    modoTeste ? 'Simulação / Treinamento (sem numeração oficial e sem validade jurídica)' : obj.titulo,
    ''
  );
  invalidarCachePublico_();
  return { ok: true, assembleia: obj };
}

function excluirAssembleiaTesteLocked_(sess, payload) {
  const id = String(payload.assembleia_id || '').trim();
  const assembleias = lerTabela_('assembleias');
  const asm = assembleias.find(function (a) { return a.id === id; });
  if (!asm) return { ok: false, error: 'Assembleia não encontrada.' };
  if (!bool_(asm.modo_teste)) {
    return { ok: false, error: 'Operação bloqueada: apenas Assembleias de TESTE/SIMULAÇÃO podem ser excluídas. Assembleias oficiais são permanentes por segurança jurídica.' };
  }

  const pautas = lerTabela_('pautas');
  const presencas = lerTabela_('presencas');
  const votos = lerTabela_('votos');
  const apreciacoes = lerTabela_('apreciacoes');

  const nPautas = pautas.filter(function (x) { return x.assembleia_id === id; }).length;
  const nPres = presencas.filter(function (x) { return x.assembleia_id === id; }).length;
  const nVotos = votos.filter(function (x) { return x.assembleia_id === id; }).length;
  const nApr = apreciacoes.filter(function (x) { return x.assembleia_id === id; }).length;

  escreverTabela_('pautas', pautas.filter(function (x) { return x.assembleia_id !== id; }));
  escreverTabela_('presencas', presencas.filter(function (x) { return x.assembleia_id !== id; }));
  escreverTabela_('votos', votos.filter(function (x) { return x.assembleia_id !== id; }));
  escreverTabela_('apreciacoes', apreciacoes.filter(function (x) { return x.assembleia_id !== id; }));
  escreverTabela_('assembleias', assembleias.filter(function (x) { return x.id !== id; }));

  if (asm.pdf_drive_file_id) {
    try { DriveApp.getFileById(asm.pdf_drive_file_id).setTrashed(true); } catch (e) {}
  }

  const cfg = lerConfig_();
  registrarAuditoria_(
    sess.nome, sess.perfil, 'teste', 'EXCLUIR_ASSEMBLEIA_TESTE',
    '[TESTE] ' + asm.titulo, 'ok',
    'Simulação encerrada e limpa (' + nPautas + ' pauta(s), ' + nPres + ' presença(s), ' + nVotos + ' voto(s), ' + nApr + ' apreciação(ões) de teste removidos). Sequência oficial intacta em Ata nº ' + (cfg.proximoNumeroAta || 291) + '.',
    ''
  );
  invalidarCachePublico_();
  return { ok: true, removidos: { pautas: nPautas, presencas: nPres, votos: nVotos, apreciacoes: nApr } };
}

function alterarStatusAssembleiaLocked_(sess, payload) {
  const id = String(payload.assembleia_id || '');
  const novoStatus = String(payload.status || '');
  if (['agendada', 'aberta', 'encerrada'].indexOf(novoStatus) === -1) return { ok: false, error: 'Status inválido.' };

  const lista = lerTabela_('assembleias');
  const idx = lista.findIndex(function (a) { return a.id === id; });
  if (idx < 0) return { ok: false, error: 'Assembleia não encontrada.' };

  if (novoStatus === 'aberta') {
    lista.forEach(function (a) { if (a.id !== id && a.status === 'aberta') a.status = 'encerrada'; });
    if (payload.registrar_2a_chamada && !lista[idx].hora_2a_chamada) {
      lista[idx].hora_2a_chamada = Utilities.formatDate(new Date(), TZ_BRASILIA, 'HH:mm');
    }
  }
  if (novoStatus === 'encerrada' && !lista[idx].hora_encerramento) {
    lista[idx].hora_encerramento = Utilities.formatDate(new Date(), TZ_BRASILIA, 'HH:mm');
  }
  lista[idx].status = novoStatus;
  lista[idx].updated_at = agoraBrasiliaISO_();
  escreverTabela_('assembleias', lista);
  registrarAuditoria_(sess.nome, sess.perfil, 'assembleia', 'STATUS_ASSEMBLEIA', 'Ata ' + lista[idx].numero_ata, 'ok', 'Novo status: ' + novoStatus, '');
  invalidarCachePublico_();
  return { ok: true, assembleia: lista[idx] };
}

function salvarPautaLocked_(sess, payload) {
  const assembleiaId = String(payload.assembleia_id || '');
  if (!assembleiaId) return { ok: false, error: 'assembleia_id obrigatório.' };
  const titulo = String(payload.titulo || '').trim();
  if (!titulo) return { ok: false, error: 'Título da pauta obrigatório.' };

  const lista = lerTabela_('pautas');
  const id = String(payload.id || '').trim();
  const idx = id ? lista.findIndex(function (p) { return p.id === id; }) : -1;
  const prev = idx >= 0 ? lista[idx] : {};
  const opcoesArr = Array.isArray(payload.opcoes) ? payload.opcoes.map(function (o) { return String(o || '').trim(); }).filter(Boolean) : parseJsonSafe_(prev.opcoes_json, ['Aprovar', 'Rejeitar', 'Abster-se']);

  const obj = {
    id: idx >= 0 ? prev.id : ('pau-' + Utilities.getUuid().slice(0, 10)),
    assembleia_id: assembleiaId,
    ordem: Number(payload.ordem || prev.ordem || (lista.filter(function (p) { return p.assembleia_id === assembleiaId; }).length + 1)),
    categoria: String(payload.categoria || prev.categoria || 'deliberativo'),
    titulo: titulo,
    descricao: String(payload.descricao != null ? payload.descricao : (prev.descricao || '')),
    dados_estruturados_json: typeof payload.dados_estruturados === 'object' ? JSON.stringify(payload.dados_estruturados) : String(payload.dados_estruturados_json || prev.dados_estruturados_json || '{}'),
    tipo_voto: String(payload.tipo_voto || prev.tipo_voto || 'aberto'),
    regra_aprovacao: String(payload.regra_aprovacao || prev.regra_aprovacao || 'maioria_simples'),
    somente_maiores_18: Boolean(payload.somente_maiores_18 != null ? payload.somente_maiores_18 : bool_(prev.somente_maiores_18)),
    opcoes_json: JSON.stringify(opcoesArr.length ? opcoesArr : ['Aprovar', 'Rejeitar', 'Abster-se']),
    status: String(payload.status || prev.status || 'aguardando'),
    resultado_resumo: String(payload.resultado_resumo != null ? payload.resultado_resumo : (prev.resultado_resumo || '')),
    aberta_em: prev.aberta_em || '',
    encerrada_em: prev.encerrada_em || ''
  };

  if (idx >= 0) lista[idx] = obj;
  else lista.push(obj);
  escreverTabela_('pautas', lista);
  registrarAuditoria_(sess.nome, sess.perfil, 'pautas', idx >= 0 ? 'ATUALIZAR_PAUTA' : 'CRIAR_PAUTA', obj.titulo, 'ok', 'Tipo: ' + obj.tipo_voto, '');
  invalidarCachePublico_();
  return { ok: true, pauta: obj };
}

function alterarStatusPautaLocked_(sess, payload) {
  const pautaId = String(payload.pauta_id || '');
  const novoStatus = String(payload.status || '');
  if (['aguardando', 'aberta', 'encerrada'].indexOf(novoStatus) === -1) return { ok: false, error: 'Status de pauta inválido.' };

  const lista = lerTabela_('pautas');
  const idx = lista.findIndex(function (p) { return p.id === pautaId; });
  if (idx < 0) return { ok: false, error: 'Pauta não encontrada.' };

  const p = lista[idx];
  p.status = novoStatus;
  if (novoStatus === 'aberta') p.aberta_em = agoraBrasiliaISO_();
  if (novoStatus === 'encerrada') {
    p.encerrada_em = agoraBrasiliaISO_();
    // Calcula resumo oficial da apuração
    const votos = lerTabela_('votos').filter(function (v) { return v.pauta_id === p.id; });
    const contagem = {};
    votos.forEach(function (v) { contagem[v.opcao_escolhida] = (contagem[v.opcao_escolhida] || 0) + 1; });
    const partes = Object.keys(contagem).map(function (k) { return k + ': ' + contagem[k]; });
    p.resultado_resumo = 'Total de ' + votos.length + ' voto(s) (' + (partes.join(' · ') || 'sem votos') + ').';
  }
  escreverTabela_('pautas', lista);
  registrarAuditoria_(sess.nome, sess.perfil, 'pautas', 'STATUS_PAUTA', p.titulo, 'ok', 'Status: ' + novoStatus, '');
  invalidarCachePublico_();
  return { ok: true, pauta: p };
}

function salvarConfigAdminLocked_(sess, payload) {
  const atual = lerConfig_();
  const next = mergeDeep_(atual, payload.config || {});
  // Chaves sensíveis ficam exclusivamente em ScriptProperties (nunca na planilha)
  const props = PropertiesService.getScriptProperties();
  if (payload.geminiApiKey !== undefined && String(payload.geminiApiKey).trim() !== '') {
    props.setProperty(PROP_KEY_GEMINI, String(payload.geminiApiKey).trim());
  }
  if (payload.geminiModel !== undefined) {
    props.setProperty(PROP_KEY_GEMINI_MODEL, String(payload.geminiModel || 'auto').trim());
  }
  delete next.geminiApiKey;
  salvarConfig_(next);
  registrarAuditoria_(sess.nome, sess.perfil, 'config', 'SALVAR_CONFIG', 'configuracoes', 'ok', 'Configurações institucionais e da Ata atualizadas.', '');
  invalidarCachePublico_();
  return { ok: true, config: lerConfig_() };
}

// ── MOTOR DE REDAÇÃO DA ATA (PADRÃO REAL IBJP) + REVISÃO OPCIONAL GEMINI IA ─
function gerarRascunhoAta_(assembleiaId) {
  const cfg = lerConfig_();
  const asm = lerTabela_('assembleias').find(function (a) { return a.id === assembleiaId; });
  if (!asm) return { ok: false, error: 'Assembleia não encontrada.' };
  const presencas = lerTabela_('presencas').filter(function (p) { return p.assembleia_id === asm.id; });
  const pautas = lerTabela_('pautas').filter(function (p) { return p.assembleia_id === asm.id; }).sort(function (a, b) { return Number(a.ordem || 0) - Number(b.ordem || 0); });
  const votos = lerTabela_('votos').filter(function (v) { return v.assembleia_id === asm.id; });

  const layout = cfg.ataLayout || {};
  const tipoLabel = asm.tipo === 'extraordinaria' ? 'Extraordinária' : 'Ordinária';
  const localTxt = asm.modalidade === 'online' ? 'em formato eletrônico/online' : (asm.modalidade === 'hibrida' ? 'em sua sede e em formato híbrido' : 'em sua sede');

  let texto = String(layout.modeloAbertura || defaultConfig_().ataLayout.modeloAbertura)
    .replace(/\{\{numero_ata\}\}/g, String(asm.numero_ata))
    .replace(/\{\{tipo_label\}\}/g, tipoLabel)
    .replace(/\{\{church_name\}\}/g, cfg.churchName || 'Igreja Batista no Jardim Paulista')
    .replace(/\{\{endereco\}\}/g, asm.local_endereco || cfg.address || '')
    .replace(/\{\{data_extenso\}\}/g, dataPorExtensoGas_(asm.data_assembleia))
    .replace(/\{\{local_realizacao\}\}/g, localTxt);

  if (asm.hora_1a_chamada) {
    texto += ' A primeira chamada se deu às ' + horaPorExtensoGas_(asm.hora_1a_chamada) + (asm.hino_abertura ? (' ao cântico do ' + asm.hino_abertura) : '') + '.';
  }
  const horaAbertura = asm.hora_2a_chamada || asm.hora_1a_chamada || '09:00';
  texto += ' A Assembleia foi declarada aberta pelo ' + (asm.presidente_cargo || 'presidente da igreja') + ', ' + (asm.presidente_nome || '') + ', ' + (asm.hora_2a_chamada ? 'em segunda chamada ' : '') + 'às ' + horaPorExtensoGas_(horaAbertura) + (asm.oracao_abertura ? (' com uma oração realizada por ' + asm.oracao_abertura) : '') + '.';
  texto += ' Estiveram presentes ' + inteiroPorExtensoGas_(presencas.length) + ' (' + presencas.length + ') membros.';
  texto += ' A ordem do dia foi composta pelos seguintes assuntos: ';

  const blocos = pautas.map(function (p, i) {
    const num = p.ordem || (i + 1);
    const d = parseJsonSafe_(p.dados_estruturados_json, {});
    const vPauta = votos.filter(function (v) { return v.pauta_id === p.id; });
    const contagem = {};
    vPauta.forEach(function (v) { contagem[v.opcao_escolhida] = (contagem[v.opcao_escolhida] || 0) + 1; });

    let corpo = num + '. ' + p.titulo + ': ';
    const ritoParts = [];
    if (d && d.substitutiva_de) ritoParts.push('Proposta substitutiva referente a ' + d.substitutiva_de + '.');
    if (d && d.proponente) {
      ritoParts.push('Foi proposto por ' + d.proponente + (d.apoiamento ? (', ' + d.apoiamento) : '') + '.');
    } else if (d && d.apoiamento) {
      ritoParts.push('Proposta ' + d.apoiamento + '.');
    }
    if (ritoParts.length) corpo += ritoParts.join(' ') + ' ';

    if (p.categoria === 'financeiro' && d && d.entradas !== undefined) {
      const fmtFin = function (lbl, val) { return lbl + ': ' + fmtMoneyGas_(val) + ' (' + valorPorExtensoGas_(val) + ')'; };
      corpo += fmtFin('Entradas', d.entradas) + '; '
        + fmtFin('Saldo anterior', d.saldoAnterior) + '; '
        + fmtFin('Total das entradas', d.totalEntradas) + '; '
        + fmtFin('Saídas do mês', d.saidas) + '; '
        + fmtFin('Saldo a transportar', d.saldoTransportar) + '. '
        + (d.apresentadoPor ? ('Informações lidas pela ' + d.apresentadoPor + '. ') : '');
    } else if (p.categoria === 'ata_anterior' && d && d.publicadaEm) {
      corpo += 'Proposta aceitação conforme publicação em ' + d.publicadaEm + ' no ' + (d.canal || 'grupo da igreja no WhatsApp') + '. ';
    } else if (p.descricao) {
      corpo += p.descricao.replace(/\s+/g, ' ').trim() + ' ';
    }

    if (d && d.notas_discussao) {
      corpo += String(d.notas_discussao).replace(/\s+/g, ' ').trim() + ' ';
    }

    if (d && d.sobre_a_mesa) {
      corpo += 'Após discussão, foi deliberado que este assunto permaneça sobre a mesa para análise mais apurada, ficando a decisão para a próxima assembleia.';
    } else if (p.tipo_voto !== 'informativo') {
      if (vPauta.length > 0) {
        const resumoOpcoes = Object.keys(contagem).map(function (k) { return contagem[k] + ' voto(s) para "' + k + '"'; }).join(', ');
        const tipoTxt = p.tipo_voto === 'secreto' ? 'em escrutínio secreto' : 'em votação aberta';
        corpo += 'Submetido à votação ' + tipoTxt + ', apurou-se o total de ' + vPauta.length + ' voto(s) (' + resumoOpcoes + ').';
      } else if (p.resultado_resumo) {
        corpo += p.resultado_resumo;
      }
    }
    return corpo.trim();
  });

  texto += blocos.join(' ');

  const oracaoFimTrecho = asm.oracao_encerramento ? (' com uma oração realizada por ' + asm.oracao_encerramento) : '';
  const fech = String(layout.modeloFechamento || defaultConfig_().ataLayout.modeloFechamento)
    .replace(/\{\{hora_encerramento_extenso\}\}/g, horaPorExtensoGas_(asm.hora_encerramento || Utilities.formatDate(new Date(), TZ_BRASILIA, 'HH:mm')))
    .replace(/\{\{oracao_encerramento_trecho\}\}/g, oracaoFimTrecho)
    .replace(/\{\{secretario_cargo\}\}/g, asm.secretario_cargo || 'primeira secretária')
    .replace(/\{\{secretario_nome\}\}/g, asm.secretario_nome || '')
    .replace(/\{\{presidente_cargo_assinatura\}\}/g, 'presidente da igreja');

  texto += ' ' + fech;
  return { ok: true, texto: texto.replace(/\s{2,}/g, ' ').trim() };
}

// ── GEMINI FREE-TIER AUTO-DISCOVERY (MESMO PADRÃO DO calendario-ibjp) ────────
function descobrirModelosGeminiAtivos_(apiKey) {
  try {
    const r = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models?key=' + encodeURIComponent(apiKey), { method: 'get', muteHttpExceptions: true });
    if (r.getResponseCode() >= 400) return [];
    const j = JSON.parse(r.getContentText() || '{}');
    const cands = (j.models || [])
      .filter(function (m) { return Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.indexOf('generateContent') >= 0; })
      .map(function (m) { return String(m.name || '').replace(/^models\//, ''); })
      .filter(function (id) { return /^gemini-/i.test(id) && /flash/i.test(id) && !/(image|tts|audio|live|robotics|customtools|computer|exp|1\.0|1\.5|2\.0)/i.test(id); });
    cands.sort(function (a, b) {
      const liteA = /flash-lite/i.test(a) ? 0 : 1;
      const liteB = /flash-lite/i.test(b) ? 0 : 1;
      if (liteA !== liteB) return liteA - liteB;
      return b.localeCompare(a);
    });
    return cands.slice(0, 4);
  } catch (e) {
    return [];
  }
}

function chamarGeminiSeguro_(parts, wantJson) {
  const props = PropertiesService.getScriptProperties();
  const apiKey = props.getProperty(PROP_KEY_GEMINI);
  if (!apiKey) return { ok: false, error: 'Chave Gemini API não configurada em Configurações → IA.' };

  const rawPref = String(props.getProperty(PROP_KEY_GEMINI_MODEL) || 'auto').trim();
  const pref = (!rawPref || rawPref === 'auto' || /^gemini-2\.0/i.test(rawPref)) ? 'auto' : rawPref;
  const genCfg = { temperature: 0.1 };
  if (wantJson) genCfg.responseMimeType = 'application/json';
  const reqBody = JSON.stringify({ contents: [{ parts: parts }], generationConfig: genCfg });

  const tried = {};
  const queue = (pref === 'auto' ? [] : [pref]).concat(GEMINI_AUTO_MODELS);
  let chosenModel = '';
  let json = null;
  let lastErr = '';

  function tentar_(lista) {
    for (let i = 0; i < lista.length; i++) {
      const m = lista[i];
      if (!m || tried[m]) continue;
      tried[m] = true;
      const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(m) + ':generateContent?key=' + encodeURIComponent(apiKey);
      const resp = UrlFetchApp.fetch(url, { method: 'post', contentType: 'application/json', muteHttpExceptions: true, payload: reqBody });
      const code = resp.getResponseCode();
      let parsed = {};
      try { parsed = JSON.parse(resp.getContentText() || '{}'); } catch (e) {}
      if (code < 400 && parsed.candidates && parsed.candidates.length) {
        chosenModel = m;
        json = parsed;
        return true;
      }
      const errMsg = (parsed.error && parsed.error.message) || ('HTTP ' + code);
      lastErr = m + ': ' + errMsg;
      if (code === 400 && /API key not valid/i.test(errMsg)) {
        throw new Error('Chave Gemini API inválida. Verifique em Configurações → IA.');
      }
    }
    return false;
  }

  if (!tentar_(queue)) {
    tentar_(descobrirModelosGeminiAtivos_(apiKey));
  }
  if (!json || !json.candidates) {
    return { ok: false, error: 'Nenhum modelo Gemini gratuito respondeu agora (' + lastErr + ').' };
  }
  const out = json.candidates[0].content.parts.map(function (p) { return p.text || ''; }).join('').trim();
  return { ok: true, engine: chosenModel + (pref === 'auto' ? ' · auto' : ''), text: out };
}

function revisarAtaComGemini_(payload) {
  const textoBase = String(payload.texto || '').trim();
  if (!textoBase) return { ok: false, error: 'Informe o texto da Ata para revisão.' };
  const prompt = 'Você é o redator oficial de atas da Igreja Batista no Jardim Paulista (Várzea Paulista/SP).\n'
    + 'Revise ortografia, concordância e fluidez jurídica do texto abaixo mantendo-o em TEXTO CORRIDO CONTÍNUO (sem quebras de parágrafo, padrão de livro de atas cartorário).\n'
    + 'REGRA CRÍTICA: NUNCA altere nomes próprios, datas, horários, números de ata, quantidades de membros, valores financeiros nem resultados de votação.\n'
    + 'Devolva apenas o texto revisado final, sem comentários.\n\nTEXTO:\n' + textoBase;
  const res = chamarGeminiSeguro_([{ text: prompt }], false);
  if (!res.ok) return res;
  return { ok: true, engine: res.engine, texto: res.text };
}

function extrairFinanceiroComGemini_(payload) {
  const prompt = 'Extraia do relatório financeiro da Tesouraria da IBJP APENAS os totais consolidados da Movimentação Financeira (ignore a lista individual de saídas/CPFs) e responda SOMENTE JSON válido:\n'
    + '{"mesReferencia":"Novembro de 2026","entradas":0.00,"saldoAnterior":0.00,"saidas":0.00,"saldoTransportar":0.00}\n'
    + 'Use números decimais com ponto (ex: 13137.50). Se algum campo não existir, devolva null.';
  const parts = [{ text: prompt }];
  if (payload.text) parts.push({ text: 'TEXTO DO RELATÓRIO:\n' + String(payload.text).slice(0, 12000) });
  if (payload.fileBase64 && payload.mimeType) parts.push({ inline_data: { mime_type: String(payload.mimeType), data: String(payload.fileBase64) } });
  const res = chamarGeminiSeguro_(parts, true);
  if (!res.ok) return res;
  const clean = res.text.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  const parsed = parseJsonSafe_(clean, null);
  if (!parsed) return { ok: false, error: 'Não foi possível ler os números do relatório com a IA.' };
  return { ok: true, engine: res.engine, dados: parsed };
}

// ── EXCLUSÃO SEGURA DE MEMBRO (BLOQUEIA SE JÁ TEM PRESENÇA EM ATA) ───────────
function excluirMembroLocked_(sess, payload) {
  const id = String(payload.id || '').trim();
  if (!id) return { ok: false, error: 'ID do membro obrigatório.' };
  const pres = lerTabela_('presencas');
  if (pres.some(function (p) { return p.membro_id === id; })) {
    return { ok: false, error: 'Este membro já possui presença registrada em ata oficial. Para preservar o histórico jurídico, altere o status para INATIVO em vez de excluir.' };
  }
  const lista = lerTabela_('membros');
  const alvo = lista.find(function (m) { return m.id === id; });
  if (!alvo) return { ok: false, error: 'Membro não encontrado.' };
  escreverTabela_('membros', lista.filter(function (m) { return m.id !== id; }));
  registrarAuditoria_(sess.nome, sess.perfil, 'membros', 'EXCLUIR_MEMBRO', alvo.nome_completo, 'ok', 'Cadastro removido (sem histórico em atas)', '');
  invalidarCachePublico_();
  return { ok: true };
}

// ── APRECIAÇÃO PRÉVIA DA ATA (LEITURA MOBILE + CONCORDÂNCIA + PARECERES) ─────
function obterAtaParaApreciacao_(ataParam) {
  const cfg = lerConfig_();
  const asms = lerTabela_('assembleias');
  const key = String(ataParam || '').trim();
  let asm = null;
  if (key) {
    asm = asms.find(function (a) { return a.id === key || String(a.numero_ata) === key; });
  } else {
    asm = asms.slice().reverse().find(function (a) { return bool_(a.apreciacao_aberta); });
  }
  if (!asm || (!bool_(asm.apreciacao_aberta) && !key)) {
    return { ok: true, branding: { churchName: cfg.churchName, shortName: cfg.shortName, cityState: cfg.cityState, primaryColor: cfg.primaryColor, primaryDark: cfg.primaryDark, accentColor: cfg.accentColor, logoLight: cfg.logoLight }, ata: null };
  }
  const aprs = lerTabela_('apreciacoes').filter(function (x) { return x.assembleia_id === asm.id; });
  const concordancias = aprs.filter(function (x) { return x.tipo === 'concordancia'; }).length;
  const pareceres = aprs.filter(function (x) { return x.tipo === 'parecer'; }).length;
  return {
    ok: true,
    branding: { churchName: cfg.churchName, shortName: cfg.shortName, cityState: cfg.cityState, primaryColor: cfg.primaryColor, primaryDark: cfg.primaryDark, accentColor: cfg.accentColor, logoLight: cfg.logoLight },
    ata: {
      id: asm.id,
      numero_ata: Number(asm.numero_ata || 0),
      tipo: asm.tipo,
      titulo: asm.titulo,
      data_assembleia: asm.data_assembleia,
      presidente_nome: asm.presidente_nome,
      secretario_nome: asm.secretario_nome,
      apreciacao_aberta: bool_(asm.apreciacao_aberta),
      apreciacao_prazo: asm.apreciacao_prazo || '',
      apreciacao_resumo: asm.apreciacao_resumo || '',
      apreciacao_publicada_em: asm.apreciacao_publicada_em || '',
      ata_texto_final: asm.ata_texto_final || '',
      pdf_url: asm.pdf_url || '',
      hash_conteudo_sha256: asm.hash_conteudo_sha256 || '',
      concordancias_count: concordancias,
      pareceres_count: pareceres
    }
  };
}

function registrarApreciacaoLocked_(payload) {
  const cpf = onlyDigits_(payload.cpf);
  const asmId = String(payload.assembleia_id || '').trim();
  const tipo = payload.tipo === 'parecer' ? 'parecer' : 'concordancia';
  const comentario = String(payload.comentario || '').trim().slice(0, 1200);
  if (cpf.length !== 11) return { ok: false, error: 'Informe um CPF válido (11 dígitos) cadastrado na igreja.' };
  if (tipo === 'parecer' && comentario.length < 5) return { ok: false, error: 'Descreva brevemente o ponto que precisa de correção.' };

  const asm = lerTabela_('assembleias').find(function (a) { return a.id === asmId; });
  if (!asm || !bool_(asm.apreciacao_aberta)) return { ok: false, error: 'O prazo de apreciação prévia desta Ata não está aberto.' };

  const m = lerTabela_('membros').find(function (x) { return onlyDigits_(x.cpf) === cpf && bool_(x.status_ativo); });
  if (!m) return { ok: false, error: 'CPF não encontrado no rol de membros ativos da IBJP.' };

  const aprs = lerTabela_('apreciacoes');
  if (tipo === 'concordancia' && aprs.some(function (x) { return x.assembleia_id === asm.id && x.membro_id === m.id && x.tipo === 'concordancia'; })) {
    return { ok: true, already: true, message: 'Sua leitura e concordância já estavam registradas!' };
  }

  const row = {
    id: 'apr-' + Utilities.getUuid().slice(0, 10),
    assembleia_id: asm.id,
    numero_ata: Number(asm.numero_ata || 0),
    membro_id: m.id,
    membro_nome: m.nome_completo,
    cpf_mascarado: maskCpf_(cpf),
    tipo: tipo,
    comentario: comentario,
    status: tipo === 'parecer' ? 'pendente' : 'registrado',
    resposta_secretaria: '',
    timestamp_brasilia: agoraBrasiliaISO_()
  };
  anexarLinha_('apreciacoes', row);
  registrarAuditoria_(m.nome_completo, 'membro', 'apreciacao', tipo === 'parecer' ? 'PARECER_ATA' : 'CONCORDANCIA_ATA', 'Ata ' + asm.numero_ata, 'ok', tipo === 'parecer' ? 'Parecer enviado para secretaria' : 'Leitura confirmada', '');
  return { ok: true, already: false, apreciacao: row, message: tipo === 'parecer' ? 'Parecer enviado com sucesso para a Secretaria!' : 'Leitura e concordância registradas com sucesso!' };
}

function publicarApreciacaoLocked_(sess, payload) {
  const asmId = String(payload.assembleia_id || '').trim();
  const lista = lerTabela_('assembleias');
  const idx = lista.findIndex(function (a) { return a.id === asmId; });
  if (idx < 0) return { ok: false, error: 'Assembleia não encontrada.' };
  const abrir = payload.aberta !== false;
  if (payload.ata_texto_final !== undefined) lista[idx].ata_texto_final = String(payload.ata_texto_final);
  lista[idx].apreciacao_aberta = abrir;
  lista[idx].apreciacao_prazo = String(payload.prazo || lista[idx].apreciacao_prazo || '').trim();
  lista[idx].apreciacao_resumo = String(payload.resumo != null ? payload.resumo : (lista[idx].apreciacao_resumo || '')).trim();
  if (abrir) lista[idx].apreciacao_publicada_em = agoraBrasiliaISO_();
  lista[idx].updated_at = agoraBrasiliaISO_();
  escreverTabela_('assembleias', lista);
  registrarAuditoria_(sess.nome, sess.perfil, 'apreciacao', abrir ? 'PUBLICAR_APRECIACAO' : 'FECHAR_APRECIACAO', 'Ata ' + lista[idx].numero_ata, 'ok', 'Prazo: ' + lista[idx].apreciacao_prazo, '');
  invalidarCachePublico_();
  return { ok: true, assembleia: lista[idx] };
}

function atualizarParecerLocked_(sess, payload) {
  const id = String(payload.id || '').trim();
  const status = String(payload.status || 'atendido');
  const resposta = String(payload.resposta_secretaria || '').trim();
  const lista = lerTabela_('apreciacoes');
  const idx = lista.findIndex(function (x) { return x.id === id; });
  if (idx < 0) return { ok: false, error: 'Parecer não encontrado.' };
  lista[idx].status = status;
  lista[idx].resposta_secretaria = resposta;
  escreverTabela_('apreciacoes', lista);
  registrarAuditoria_(sess.nome, sess.perfil, 'apreciacao', 'ATUALIZAR_PARECER', id, 'ok', 'Status: ' + status, '');
  return { ok: true };
}

// ── GERADOR OFICIAL DE PDF COM HASH SHA-256 NATIVO (Utilities.computeDigest) ─
function gerarPdfAtaLocked_(sess, payload) {
  const assembleiaId = String(payload.assembleia_id || '');
  const cfg = lerConfig_();
  const layout = Object.assign({}, defaultConfig_().ataLayout, cfg.ataLayout || {}, payload.layoutOverride || {});
  const assembleias = lerTabela_('assembleias');
  const idx = assembleias.findIndex(function (a) { return a.id === assembleiaId; });
  if (idx < 0) return { ok: false, error: 'Assembleia não encontrada.' };

  const asm = assembleias[idx];
  if (bool_(asm.ata_travada)) {
    return { ok: false, error: 'Esta Ata está TRAVADA (aprovada e assinada no Gov.br). Não é possível sobrescrever o PDF oficial.' };
  }
  const modoEmissao = payload.modo_emissao === 'rascunho' ? 'rascunho' : 'oficial';
  const textoFinal = String(payload.ata_texto_final || asm.ata_texto_final || gerarRascunhoAta_(asm.id).texto || '').trim();
  const presencas = lerTabela_('presencas').filter(function (p) { return p.assembleia_id === asm.id; });
  const pautas = lerTabela_('pautas').filter(function (p) { return p.assembleia_id === asm.id; }).sort(function (a, b) { return Number(a.ordem || 0) - Number(b.ordem || 0); });
  const votos = lerTabela_('votos').filter(function (v) { return v.assembleia_id === asm.id; });

  // 1. Payload Canônico Determinístico + Hash SHA-256 nativo (AGENT.md)
  const geradoEm = agoraBrasiliaISO_();
  const canonico = JSON.stringify({
    igreja: cfg.churchName,
    cnpj: cfg.cnpj || '',
    numero_ata: asm.numero_ata,
    tipo: asm.tipo,
    data_assembleia: asm.data_assembleia,
    gerado_em_brasilia: geradoEm,
    quorum: presencas.length,
    ata_texto: textoFinal,
    presencas: presencas.map(function (p) {
      return { nome: p.membro_nome, cpf: p.cpf_mascarado, ts: p.timestamp_brasilia, ip: p.ip_address, metodo: p.metodo_validacao, mesario: p.mesario_nome || '' };
    }),
    apuracao: pautas.map(function (p) {
      const vP = votos.filter(function (v) { return v.pauta_id === p.id; });
      const c = {};
      vP.forEach(function (v) { c[v.opcao_escolhida] = (c[v.opcao_escolhida] || 0) + 1; });
      return { ordem: p.ordem, titulo: p.titulo, tipo_voto: p.tipo_voto, total_votos: vP.length, contagem: c };
    })
  });
  const hashConteudo = sha256Hex_(canonico);

  // 2. Criação do Documento Google Docs (Papel Timbrado OU Texto Puro Cartorário configurável)
  const sufixoArq = modoEmissao === 'rascunho' ? '_RASCUNHO' : '_OFICIAL';
  const nomeArq = bool_(asm.modo_teste)
    ? ('TESTE_SIMULACAO_' + (cfg.shortName || 'IBJP') + '_' + String(asm.data_assembleia || '').slice(0, 10))
    : ('ATA_' + asm.numero_ata + '_' + (cfg.shortName || 'IBJP') + '_' + String(asm.data_assembleia || '').slice(0, 10) + sufixoArq);
  const doc = DocumentApp.create(nomeArq);
  const body = doc.getBody();
  body.setMarginTop(54).setMarginBottom(54).setMarginLeft(60).setMarginRight(60);

  const fontName = layout.fonteDocumento || 'Arial';
  const fontSize = Number(layout.tamanhoFontePt || 11);

  if (layout.estiloDocumento === 'timbrado' && layout.exibirCabecalhoInstitucional) {
    const header = doc.addHeader();
    if (layout.exibirLogoCabecalho && cfg.logoDriveFileId) {
      try {
        const imgBlob = DriveApp.getFileById(cfg.logoDriveFileId).getBlob();
        const imgP = header.appendParagraph('');
        imgP.setAlignment(DocumentApp.HorizontalAlignment.CENTER);
        const img = imgP.appendInlineImage(imgBlob);
        const ratio = img.getWidth() / Math.max(1, img.getHeight());
        img.setHeight(48).setWidth(Math.round(48 * ratio));
      } catch (e) {}
    }
    const h1 = header.appendParagraph(String(cfg.churchName || 'IGREJA BATISTA NO JARDIM PAULISTA').toUpperCase());
    h1.setAlignment(DocumentApp.HorizontalAlignment.CENTER).setFontFamily(fontName).setFontSize(12).setBold(true).setForegroundColor(cfg.primaryColor || '#8B1E1A');
    const subParts = [cfg.address || ''];
    if (layout.exibirCnpjNoCabecalho && cfg.cnpj) subParts.push('CNPJ: ' + cfg.cnpj);
    if (cfg.secretariaEmail) subParts.push(cfg.secretariaEmail);
    const h2 = header.appendParagraph(subParts.filter(Boolean).join(' · '));
    h2.setAlignment(DocumentApp.HorizontalAlignment.CENTER).setFontFamily(fontName).setFontSize(8.5).setForegroundColor('#475467');
    if (layout.exibirLinhaSeparadora) header.appendHorizontalRule();
  }

  // Rodapé em TODAS as páginas com Hash SHA-256 (obrigatório pelo AGENT.md)
  if (layout.exibirRodapeHashSha256 !== false) {
    const footer = doc.addFooter();
    const fp = footer.appendParagraph(
      'Ata nº ' + asm.numero_ata + ' (' + (cfg.shortName || 'IBJP') + ') · Emitido em ' + geradoEm + ' (Brasília)\n'
      + 'Integridade SHA-256: ' + hashConteudo
    );
    fp.setAlignment(DocumentApp.HorizontalAlignment.CENTER).setFontFamily('Courier New').setFontSize(7.5).setForegroundColor('#475467');
  }

  // Corpo principal da Ata
  if (bool_(asm.modo_teste)) {
    const pWarn = body.appendParagraph('⚠️ DOCUMENTO DE SIMULAÇÃO / TESTE DE TREINAMENTO — SEM VALIDADE JURÍDICA ⚠️');
    pWarn.setAlignment(DocumentApp.HorizontalAlignment.CENTER).setFontFamily(fontName).setFontSize(10).setBold(true).setForegroundColor('#B45309');
  }
  const pAta = body.appendParagraph(textoFinal);
  pAta.setAlignment(DocumentApp.HorizontalAlignment.JUSTIFY).setFontFamily(fontName).setFontSize(fontSize).setLineSpacing(1.35);

  // Quadro de Assinaturas (Presidente + Secretário para Gov.br / e-CPF ICP-Brasil)
  if (layout.incluirQuadroAssinaturas !== false) {
    body.appendParagraph('\n' + (cfg.cityState || 'Várzea Paulista/SP') + ', ' + dataPorExtensoGas_(asm.data_assembleia) + '.').setFontFamily(fontName).setFontSize(fontSize);
    const tblAss = body.appendTable([
      ['\n________________________________________\n' + (asm.presidente_nome || 'Presidente da Igreja') + '\n' + (asm.presidente_cargo || 'Presidente'),
       '\n________________________________________\n' + (asm.secretario_nome || 'Secretário(a)') + '\n' + (asm.secretario_cargo || 'Secretário(a)')]
    ]);
    tblAss.setBorderWidth(0);
    for (let c = 0; c < 2; c++) {
      tblAss.getRow(0).getCell(c).getChild(0).asParagraph().setAlignment(DocumentApp.HorizontalAlignment.CENTER).setFontFamily(fontName).setFontSize(10);
    }
    const pNotaAss = body.appendParagraph('Documento preparado para assinatura eletrônica avançada (Gov.br Prata/Ouro) ou qualificada (e-CPF ICP-Brasil), nos termos da MP 2.200-2/2001 e Lei 14.063/2020.');
    pNotaAss.setAlignment(DocumentApp.HorizontalAlignment.CENTER).setFontFamily(fontName).setFontSize(8.5).setItalic(true).setForegroundColor('#475467');
  }

  // Anexo I — Lista de Presença com Trilha de Auditoria Jurídica
  if (layout.incluirAnexoPresenca !== false) {
    body.appendPageBreak();
    body.appendParagraph('ANEXO I — LISTA DE PRESENÇA E TRILHA DE AUDITORIA ELETRÔNICA (ATA Nº ' + asm.numero_ata + ')')
      .setFontFamily(fontName).setFontSize(11).setBold(true).setForegroundColor(cfg.primaryColor || '#8B1E1A');
    body.appendParagraph('Total de membros presentes validados: ' + presencas.length + ' · Modalidade: ' + asm.modalidade + ' · Horário oficial: Brasília (America/Sao_Paulo).')
      .setFontFamily(fontName).setFontSize(9).setForegroundColor('#475467');

    const rowsPres = [['#', 'Nome Completo', 'CPF', 'Data/Hora (Brasília)', 'Validação / Auditoria']];
    presencas.forEach(function (p, i) {
      const aud = [
        p.metodo_validacao === 'mesario' ? ('Mesário: ' + p.mesario_nome) : ('App (' + p.metodo_validacao + ')'),
        p.ip_address ? ('IP: ' + p.ip_address) : '',
        (p.latitude && p.longitude) ? ('GPS: ' + p.latitude + ',' + p.longitude) : ''
      ].filter(Boolean).join(' | ');
      rowsPres.push([String(i + 1), p.membro_nome, p.cpf_mascarado, p.timestamp_brasilia, aud]);
    });
    const tPres = body.appendTable(rowsPres);
    tPres.setBorderColor('#CBD5E1');
    for (let r = 0; r < tPres.getNumRows(); r++) {
      for (let c = 0; c < 5; c++) {
        const cell = tPres.getRow(r).getCell(c);
        if (r === 0) cell.setBackgroundColor('#F1F5F9');
        cell.getChild(0).asParagraph().setFontFamily(fontName).setFontSize(8).setBold(r === 0);
      }
    }
  }

  // Anexo II — Mapa Consolidado de Votações
  if (layout.incluirAnexoVotacao !== false && pautas.length) {
    body.appendParagraph('\nANEXO II — APURAÇÃO DAS PAUTAS DE VOTAÇÃO (ATA Nº ' + asm.numero_ata + ')')
      .setFontFamily(fontName).setFontSize(11).setBold(true).setForegroundColor(cfg.primaryColor || '#8B1E1A');
    const rowsVot = [['Ordem', 'Pauta', 'Tipo', 'Total Votos', 'Resultado Consolidado']];
    pautas.forEach(function (p) {
      const vP = votos.filter(function (v) { return v.pauta_id === p.id; });
      const c = {};
      vP.forEach(function (v) { c[v.opcao_escolhida] = (c[v.opcao_escolhida] || 0) + 1; });
      const resTxt = Object.keys(c).map(function (k) { return k + ': ' + c[k]; }).join(' | ') || (p.tipo_voto === 'informativo' ? 'Informativo' : 'Sem votos');
      rowsVot.push([String(p.ordem), p.titulo, p.tipo_voto === 'secreto' ? 'Secreto (Anônimo)' : (p.tipo_voto === 'aberto' ? 'Aberto' : 'Informativo'), String(vP.length), resTxt]);
    });
    const tVot = body.appendTable(rowsVot);
    tVot.setBorderColor('#CBD5E1');
    for (let r = 0; r < tVot.getNumRows(); r++) {
      for (let c = 0; c < 5; c++) {
        const cell = tVot.getRow(r).getCell(c);
        if (r === 0) cell.setBackgroundColor('#F1F5F9');
        cell.getChild(0).asParagraph().setFontFamily(fontName).setFontSize(8.5).setBold(r === 0);
      }
    }
  }

  doc.saveAndClose();

  // 3. Conversão para PDF + Cálculo do SHA-256 do binário PDF final + Arquivamento no Drive
  const docFile = DriveApp.getFileById(doc.getId());
  const pdfBlob = docFile.getAs('application/pdf').setName(nomeArq + '.pdf');
  const hashPdfBinario = bytesToHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, pdfBlob.getBytes()));

  const anoPasta = String(asm.data_assembleia || hojeBrasiliaISO_()).slice(0, 4);
  const pastas = obterOuCriarPastasDrive_(anoPasta);
  const pdfFile = pastas.pdfsSistema.createFile(pdfBlob);
  docFile.setTrashed(true); // remove doc temporário deixando o Drive limpo

  asm.ata_texto_final = textoFinal;
  asm.hash_conteudo_sha256 = hashConteudo;
  asm.hash_pdf_sha256 = hashPdfBinario;
  asm.pdf_drive_file_id = pdfFile.getId();
  asm.pdf_url = pdfFile.getUrl();
  if (!asm.ata_status_assinatura) asm.ata_status_assinatura = 'pdf_emitido';
  asm.updated_at = geradoEm;
  escreverTabela_('assembleias', assembleias);

  registrarAuditoria_(sess.nome, sess.perfil, 'pdf', 'GERAR_PDF_ATA', 'Ata ' + asm.numero_ata, 'ok', 'Modo: ' + modoEmissao + ' · SHA-256: ' + hashConteudo.slice(0, 16) + '...', '');
  invalidarCachePublico_();

  return {
    ok: true,
    modo_emissao: modoEmissao,
    file_name: nomeArq + '.pdf',
    pdf_url: pdfFile.getUrl(),
    pdf_download_url: 'https://drive.google.com/uc?export=download&id=' + pdfFile.getId(),
    pdf_drive_file_id: pdfFile.getId(),
    drive_folder_url: pastas.raiz.getUrl(),
    hash_conteudo_sha256: hashConteudo,
    hash_pdf_sha256: hashPdfBinario,
    gerado_em_brasilia: geradoEm
  };
}

function obterOuCriarSubpasta_(parent, nome) {
  const it = parent.getFoldersByName(nome);
  return it.hasNext() ? it.next() : parent.createFolder(nome);
}

function obterPastaDriveAtas_() {
  const props = PropertiesService.getScriptProperties();
  const savedId = props.getProperty(PROP_KEY_DRIVE_FOLDER);
  if (savedId) {
    try { return DriveApp.getFolderById(savedId); } catch (e) {}
  }
  const it = DriveApp.getFoldersByName('Atas Oficiais IBJP');
  const folder = it.hasNext() ? it.next() : DriveApp.createFolder('Atas Oficiais IBJP');
  props.setProperty(PROP_KEY_DRIVE_FOLDER, folder.getId());
  return folder;
}

function obterOuCriarPastasDrive_(anoOpt) {
  const ano = String(anoOpt || hojeBrasiliaISO_().slice(0, 4)).replace(/\D+/g, '').slice(0, 4) || '2026';
  const raiz = obterPastaDriveAtas_();
  const pastaAno = obterOuCriarSubpasta_(raiz, ano);
  const pdfsSistema = obterOuCriarSubpasta_(pastaAno, '01_PDFs_Gerados_Sistema');
  const assinadasGov = obterOuCriarSubpasta_(pastaAno, '02_Atas_Assinadas_GovBr');
  const cartorio = obterOuCriarSubpasta_(pastaAno, '03_Registradas_Cartorio');
  const backupPlanilha = obterOuCriarSubpasta_(raiz, 'Backup_Planilha_Anual');

  // Compartilha pasta raiz em modo Somente Leitura com e-mails de backup configurados (se ativado)
  try {
    const cfg = lerConfig_();
    const bk = cfg.backup || {};
    if (bk.compartilharDriveLeitura !== false && bk.emailsBackup) {
      const emails = String(bk.emailsBackup).split(/[,;\s]+/).map(function (e) { return e.trim().toLowerCase(); }).filter(function (e) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e); });
      const viewers = raiz.getViewers().map(function (u) { return String(u.getEmail() || '').toLowerCase(); });
      emails.forEach(function (em) {
        if (viewers.indexOf(em) === -1) {
          try { raiz.addViewer(em); } catch (e) {}
        }
      });
    }
  } catch (e) {}

  return { raiz: raiz, pastaAno: pastaAno, pdfsSistema: pdfsSistema, assinadasGov: assinadasGov, cartorio: cartorio, backupPlanilha: backupPlanilha };
}

// ── FLUXO GUIADO DE ASSINATURA GOV.BR + TRAVA IMUTÁVEL + BACKUP E-MAIL ───────
function uploadPdfAssinadoLocked_(sess, payload) {
  const assembleiaId = String(payload.assembleia_id || '');
  const etapa = String(payload.etapa || 'final').toLowerCase(); // 'secretaria' | 'final' | 'cartorio'
  const b64 = String(payload.file_base64 || '').replace(/^data:application\/pdf;base64,/i, '').trim();
  if (!b64) return { ok: false, error: 'Selecione o arquivo PDF assinado.' };
  if (b64.length > 20 * 1024 * 1024) return { ok: false, error: 'Arquivo PDF muito grande (máximo 15 MB).' };

  const bytes = Utilities.base64Decode(b64);
  if (bytes.length < 10 || String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) !== '%PDF') {
    return { ok: false, error: 'O arquivo enviado não parece ser um PDF válido.' };
  }

  const assembleias = lerTabela_('assembleias');
  const idx = assembleias.findIndex(function (a) { return a.id === assembleiaId; });
  if (idx < 0) return { ok: false, error: 'Assembleia não encontrada.' };
  const asm = assembleias[idx];
  const cfg = lerConfig_();
  const dataStr = String(asm.data_assembleia || hojeBrasiliaISO_()).slice(0, 10);
  const ano = dataStr.slice(0, 4);
  const pastas = obterOuCriarPastasDrive_(ano);

  let nomePadrao = 'ATA_' + asm.numero_ata + '_' + dataStr + '_2_FINAL_ASSINADA_GOVBR.pdf';
  let pastaDestino = pastas.assinadasGov;
  if (etapa === 'secretaria') {
    nomePadrao = 'ATA_' + asm.numero_ata + '_' + dataStr + '_1_ASSINADA_SECRETARIA.pdf';
  } else if (etapa === 'cartorio') {
    nomePadrao = 'ATA_' + asm.numero_ata + '_' + dataStr + '_3_CERTIDAO_CARTORIO_RCPJ.pdf';
    pastaDestino = pastas.cartorio;
  }

  const blob = Utilities.newBlob(bytes, 'application/pdf', nomePadrao);
  const file = pastaDestino.createFile(blob);
  const fileUrl = file.getUrl();
  const downloadUrl = 'https://drive.google.com/uc?export=download&id=' + file.getId();
  const hashUpload = bytesToHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes));

  if (etapa === 'secretaria') {
    asm.pdf_assinado_sec_url = fileUrl;
    if (!bool_(asm.ata_travada)) asm.ata_status_assinatura = 'assinada_secretaria';
  } else if (etapa === 'final') {
    asm.pdf_assinado_final_url = fileUrl;
    asm.ata_travada = true;
    asm.ata_status_assinatura = 'assinada_final';
    asm.ata_aprovada_em = agoraBrasiliaISO_();
    asm.apreciacao_aberta = false;
  } else if (etapa === 'cartorio') {
    asm.pdf_cartorio_url = fileUrl;
    asm.ata_travada = true;
    asm.ata_status_assinatura = 'registrada_cartorio';
  }
  asm.updated_at = agoraBrasiliaISO_();
  escreverTabela_('assembleias', assembleias);

  // Backup automático Cópia 2 por e-mail ao finalizar (etapa === 'final' ou 'cartorio')
  let backupEnviados = 0;
  if (etapa === 'final' || etapa === 'cartorio') {
    const bk = cfg.backup || {};
    const emails = String(bk.emailsBackup || '').split(/[,;\s]+/).map(function (e) { return e.trim(); }).filter(function (e) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e); });
    if (emails.length && MailApp.getRemainingDailyQuota() > 3) {
      const assunto = '[' + (cfg.shortName || 'IBJP') + '] Backup Oficial — Ata nº ' + asm.numero_ata + (etapa === 'cartorio' ? ' (Registrada em Cartório RCPJ)' : ' (Assinada Gov.br)');
      const corpo = 'Backup automático da Ata Oficial da ' + (cfg.churchName || 'IBJP') + '.\n\n'
        + '• Ata nº: ' + asm.numero_ata + ' (' + asm.titulo + ')\n'
        + '• Data da Assembleia: ' + dataStr + '\n'
        + '• Arquivo padronizado: ' + nomePadrao + '\n'
        + '• Hash SHA-256 do PDF Assinado: ' + hashUpload + '\n'
        + '• Link no Google Drive Oficial: ' + fileUrl + '\n\n'
        + 'O PDF assinado segue em anexo como Cópia 2 de segurança (verificável em https://validar.iti.gov.br).';
      const htmlBackup = montarEmailHtmlIBJP_(cfg, {
        kicker: etapa === 'cartorio' ? 'CERTIDÃO REGISTRADA EM CARTÓRIO (RCPJ)' : 'BACKUP OFICIAL · ATA ASSINADA GOV.BR',
        titulo: 'Ata nº ' + asm.numero_ata + ' — ' + asm.titulo,
        saudacao: 'Graça e paz, liderança da ' + (cfg.shortName || 'IBJP') + '!',
        intro: 'Esta é a <strong>Cópia 2 de segurança (backup automático)</strong> do documento oficial já assinado e travado no Sistema de Assembleias. O arquivo PDF segue <strong>em anexo</strong> neste e-mail.',
        linhas: [
          ['Número da Ata', 'Ata nº ' + asm.numero_ata + ' (' + (asm.tipo === 'extraordinaria' ? 'Extraordinária' : 'Ordinária') + ')'],
          ['Data da Assembleia', dataStr],
          ['Presidente / Secretário(a)', (asm.presidente_nome || '—') + ' · ' + (asm.secretario_nome || '—')],
          ['Arquivo Padronizado', nomePadrao],
          ['Arquivado por', sess.nome + ' em ' + agoraBrasiliaISO_().replace('T', ' ').slice(0, 16) + ' (Brasília)']
        ],
        destaqueRotulo: 'INTEGRIDADE CRIPTOGRÁFICA (HASH SHA-256 DO PDF ASSINADO)',
        destaqueValor: hashUpload,
        destaquePequeno: true,
        botoes: [
          { label: 'Abrir PDF no Google Drive', url: fileUrl, primary: true },
          { label: 'Validar Assinaturas (ITI Gov.br)', url: 'https://validar.iti.gov.br', primary: false }
        ],
        rodapeNota: 'Guarde este e-mail como redundância de nuvem (Backup 3-2-1). Qualquer alteração no arquivo quebra a assinatura digital Gov.br e o Hash SHA-256.'
      });
      try {
        GmailApp.sendEmail(emails.join(','), assunto, corpo, {
          htmlBody: htmlBackup,
          name: (cfg.shortName || 'IBJP') + ' · Secretaria de Assembleias',
          attachments: [blob]
        });
        backupEnviados = emails.length;
      } catch (e) {}
    }
  }

  registrarAuditoria_(sess.nome, sess.perfil, 'pdf', 'UPLOAD_PDF_' + etapa.toUpperCase(), 'Ata ' + asm.numero_ata, 'ok', nomePadrao + (backupEnviados ? (' · Backup enviado p/ ' + backupEnviados + ' e-mail(s)') : ''), '');
  invalidarCachePublico_();

  return {
    ok: true,
    etapa: etapa,
    file_name: nomePadrao,
    file_url: fileUrl,
    download_url: downloadUrl,
    hash_sha256: hashUpload,
    ata_travada: bool_(asm.ata_travada),
    backup_emails_enviados: backupEnviados,
    drive_folder_url: pastas.raiz.getUrl()
  };
}

function destravarAtaLocked_(sess, payload) {
  const assembleiaId = String(payload.assembleia_id || '');
  const motivo = String(payload.motivo || '').trim();
  if (motivo.length < 5) return { ok: false, error: 'Informe um motivo objetivo para destravar a Ata (ficará registrado em Auditoria).' };
  const assembleias = lerTabela_('assembleias');
  const asm = assembleias.find(function (a) { return a.id === assembleiaId; });
  if (!asm) return { ok: false, error: 'Assembleia não encontrada.' };
  asm.ata_travada = false;
  asm.updated_at = agoraBrasiliaISO_();
  escreverTabela_('assembleias', assembleias);
  registrarAuditoria_(sess.nome, sess.perfil, 'pdf', 'DESTRAVAR_ATA', 'Ata ' + asm.numero_ata, 'warn', 'Motivo: ' + motivo, '');
  invalidarCachePublico_();
  return { ok: true };
}

function executarBackupPlanilhaDrive_(sess, silencioso) {
  const pastas = obterOuCriarPastasDrive_(hojeBrasiliaISO_().slice(0, 4));
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const stamp = Utilities.formatDate(new Date(), TZ_BRASILIA, 'yyyy-MM-dd_HHmm');
  const nomeBackup = 'Backup_Planilha_Assembleias_IBJP_' + stamp;
  const copia = DriveApp.getFileById(ss.getId()).makeCopy(nomeBackup, pastas.backupPlanilha);
  registrarAuditoria_(sess ? sess.nome : 'Gatilho Automático', sess ? sess.perfil : 'sistema', 'backup', 'BACKUP_PLANILHA_DRIVE', nomeBackup, 'ok', 'Pasta: Atas Oficiais IBJP/Backup_Planilha_Anual', '');
  if (!silencioso) {
    try {
      SpreadsheetApp.getUi().alert('Estrutura de pastas no Google Drive verificada e Backup da Planilha salvo!\n\nPasta raiz: Atas Oficiais IBJP\nArquivo: ' + nomeBackup + '\nLink: ' + pastas.raiz.getUrl());
    } catch (e) {}
  }
  return { ok: true, backup_name: nomeBackup, backup_url: copia.getUrl(), drive_folder_url: pastas.raiz.getUrl() };
}

function executarBackupPlanilhaMenu() {
  return executarBackupPlanilhaDrive_(null, false);
}

function executarBackupMensalPlanilha_() {
  return executarBackupPlanilhaDrive_(null, true);
}

function ativarGatilhoBackupMensal() {
  const existing = ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'executarBackupMensalPlanilha_'; });
  existing.forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('executarBackupMensalPlanilha_').timeBased().onMonthDay(1).atHour(3).create();
  obterOuCriarPastasDrive_(hojeBrasiliaISO_().slice(0, 4));
  try {
    SpreadsheetApp.getUi().alert('Backup Mensal Automático ativado!\n\nTodo dia 1º às 03h (Brasília), uma cópia completa desta Planilha será salva automaticamente em:\nGoogle Drive → Atas Oficiais IBJP → Backup_Planilha_Anual');
  } catch (e) {}
}

// ── SEGURANÇA ADMIN (HMAC-SHA256 + PEPPER + ANTI-FORÇA-BRUTA) ────────────────
function loginAdmin_(payload) {
  const loginIn = String(payload.login || '').trim().toLowerCase();
  const passIn = String(payload.password || '');
  const cache = CacheService.getScriptCache();
  const lockKey = 'ADM_LOCK_' + loginIn;
  const attRaw = cache.get(lockKey);
  const att = attRaw ? JSON.parse(attRaw) : { count: 0, lockedUntil: 0 };

  if (att.lockedUntil && Date.now() < att.lockedUntil) {
    const mins = Math.ceil((att.lockedUntil - Date.now()) / 60000);
    return { ok: false, error: 'Conta temporariamente bloqueada. Aguarde ' + mins + ' minuto(s).' };
  }

  let users = lerTabela_('usuarios_admin');
  // Auto-bootstrap seguro: se a planilha acabou de ser criada e ainda não há nenhum operador, cria o admin inicial automaticamente
  if (!users.length) {
    configurarPlanilhaAtaIBJP();
    users = [{
      id: 'adm-1',
      membro_id: '',
      nome: 'Secretaria IBJP (Admin)',
      email: 'ibjp.secretaria@gmail.com',
      login: 'admin',
      perfil: 'admin',
      ativo: true,
      must_change_password: true,
      last_login_at: '',
      password_updated_at: agoraBrasiliaISO_(),
      password_hash: hashSenha_('ibjp2026')
    }];
    escreverTabela_('usuarios_admin', users);
  }
  const user = users.find(function (u) { return bool_(u.ativo) && (String(u.login).toLowerCase() === loginIn || String(u.email || '').toLowerCase() === loginIn); });
  if (!user || !verificarSenha_(passIn, user.password_hash)) {
    att.count = (att.count || 0) + 1;
    if (att.count >= 5) att.lockedUntil = Date.now() + 5 * 60 * 1000;
    cache.put(lockKey, JSON.stringify(att), 600);
    registrarAuditoria_(loginIn || '(vazio)', 'anonimo', 'acesso', 'LOGIN_FALHA', loginIn, 'warn', 'Tentativa ' + att.count + '/5', '');
    return { ok: false, error: att.lockedUntil ? 'Bloqueado por 5 minutos após 5 tentativas incorretas.' : 'Usuário ou senha inválidos.' };
  }

  cache.remove(lockKey);
  user.last_login_at = agoraBrasiliaISO_();
  escreverTabela_('usuarios_admin', users);

  const token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 12);
  const perfilObj = resolverPerfil_(user.perfil);
  const sess = {
    userId: user.id,
    nome: user.nome,
    login: user.login,
    email: user.email,
    perfil: user.perfil,
    perfilNome: perfilObj.nome,
    perms: perfilObj.perms,
    mustChangePassword: bool_(user.must_change_password)
  };
  cache.put('ADM_SESS_' + token, JSON.stringify(sess), 21600);
  registrarAuditoria_(user.nome, user.perfil, 'acesso', 'LOGIN_OK', user.login, 'ok', 'Acesso ao painel', '');
  return { ok: true, token: token, session: sess };
}

function validarSessaoAdmin_(token) {
  if (!token) return null;
  const raw = CacheService.getScriptCache().get('ADM_SESS_' + token);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}

function trocarSenhaAdminLocked_(sess, token, payload) {
  const atual = String(payload.current_password || '');
  const nova = String(payload.new_password || '');
  if (nova.length < 6) return { ok: false, error: 'A nova senha deve ter no mínimo 6 caracteres.' };
  const users = lerTabela_('usuarios_admin');
  const u = users.find(function (x) { return x.id === sess.userId; });
  if (!u || !verificarSenha_(atual, u.password_hash)) return { ok: false, error: 'Senha atual incorreta.' };
  u.password_hash = hashSenha_(nova);
  u.must_change_password = false;
  u.password_updated_at = agoraBrasiliaISO_();
  escreverTabela_('usuarios_admin', users);
  sess.mustChangePassword = false;
  if (token) CacheService.getScriptCache().put('ADM_SESS_' + token, JSON.stringify(sess), 21600);
  registrarAuditoria_(sess.nome, sess.perfil, 'acesso', 'TROCAR_SENHA', u.login, 'ok', 'Senha atualizada', '');
  return { ok: true };
}

function solicitarResetSenhaAdmin_(payload) {
  const loginIn = String(payload.login || '').trim().toLowerCase();
  if (!loginIn) return { ok: false, error: 'Informe seu login ou e-mail cadastrado.' };
  const users = lerTabela_('usuarios_admin');
  const u = users.find(function (x) { return bool_(x.ativo) && (String(x.login).toLowerCase() === loginIn || String(x.email || '').toLowerCase() === loginIn); });
  if (!u || !u.email) {
    return { ok: true, message: 'Se o login existir com e-mail autorizado, enviamos um código de 6 dígitos.' };
  }
  // Restrição de cota Gmail: apenas perfis com permissão `receber_email_otp` disparam e-mail automático!
  const perfilObj = resolverPerfil_(u.perfil);
  if (!perfilObj.perms || !perfilObj.perms.receber_email_otp) {
    registrarAuditoria_(u.login, u.perfil, 'acesso', 'OTP_BLOQUEADO_PERFIL', u.login, 'warn', 'Perfil sem permissão receber_email_otp', '');
    return { ok: false, error: 'Seu perfil não utiliza recuperação automática por e-mail. Solicite ao Administrador o reset de senha temporária no painel.' };
  }
  if (MailApp.getRemainingDailyQuota() <= 5) {
    return { ok: false, error: 'Cota diária gratuita de e-mail próxima do limite. Peça ao Administrador uma senha temporária no painel.' };
  }
  const otp = String(Math.floor(100000 + Math.random() * 900000));
  CacheService.getScriptCache().put('ADM_OTP_' + u.id, otp, 900);
  const cfgOtp = lerConfig_();
  const plainOtp = 'Olá, ' + u.nome + '.\n\nSeu código OTP de recuperação de senha do Painel Assembleias ' + (cfgOtp.shortName || 'IBJP') + ' é: ' + otp + '\n\nVálido por 15 minutos.';
  const htmlOtp = montarEmailHtmlIBJP_(cfgOtp, {
    kicker: 'SEGURANÇA · RECUPERAÇÃO DE ACESSO',
    titulo: 'Código de Recuperação de Senha',
    saudacao: 'Olá, ' + u.nome + '!',
    intro: 'Recebemos uma solicitação para redefinir a senha do seu acesso (<code>' + escHtmlGas_(u.login) + '</code>) ao Painel da Secretaria:',
    destaqueRotulo: 'CÓDIGO OTP (VÁLIDO POR 15 MINUTOS)',
    destaqueValor: otp,
    rodapeNota: 'Se você não pediu esta recuperação, nenhuma alteração será feita na sua senha.'
  });
  GmailApp.sendEmail(u.email, '[' + (cfgOtp.shortName || 'IBJP') + '] Código de recuperação de senha', plainOtp, {
    htmlBody: htmlOtp,
    name: (cfgOtp.shortName || 'IBJP') + ' · Secretaria de Assembleias'
  });
  registrarAuditoria_(u.nome, u.perfil, 'acesso', 'OTP_ENVIADO', u.login, 'ok', 'OTP enviado para ' + mascararEmail_(u.email), '');
  return { ok: true, message: 'Código OTP de 6 dígitos enviado para ' + mascararEmail_(u.email) + ' (validade: 15 min).' };
}

function confirmarResetSenhaAdmin_(payload) {
  const loginIn = String(payload.login || '').trim().toLowerCase();
  const otp = String(payload.otp || '').trim();
  const nova = String(payload.new_password || '');
  if (nova.length < 6) return { ok: false, error: 'Nova senha deve ter no mínimo 6 caracteres.' };
  const users = lerTabela_('usuarios_admin');
  const u = users.find(function (x) { return String(x.login).toLowerCase() === loginIn || String(x.email || '').toLowerCase() === loginIn; });
  if (!u) return { ok: false, error: 'Usuário não encontrado.' };
  const saved = CacheService.getScriptCache().get('ADM_OTP_' + u.id);
  if (!saved || saved !== otp) return { ok: false, error: 'Código OTP inválido ou expirado.' };
  CacheService.getScriptCache().remove('ADM_OTP_' + u.id);
  u.password_hash = hashSenha_(nova);
  u.must_change_password = false;
  u.password_updated_at = agoraBrasiliaISO_();
  escreverTabela_('usuarios_admin', users);
  registrarAuditoria_(u.nome, u.perfil, 'acesso', 'RESET_SENHA_OTP', u.login, 'ok', 'Senha redefinida via OTP', '');
  return { ok: true };
}

function resetarSenhaOperadorLocked_(sess, payload) {
  const userId = String(payload.user_id || '').trim();
  const enviarEmail = Boolean(payload.enviar_email);
  const users = lerTabela_('usuarios_admin');
  const u = users.find(function (x) { return x.id === userId; });
  if (!u) return { ok: false, error: 'Operador não encontrado.' };

  const customTemp = String(payload.temp_password || '').trim();
  const tempPass = customTemp.length >= 6
    ? customTemp
    : ('IBJP-' + String(Math.floor(1000 + Math.random() * 9000)) + String.fromCharCode(65 + Math.floor(Math.random() * 26)));
  u.password_hash = hashSenha_(tempPass);
  u.must_change_password = true;
  u.password_updated_at = agoraBrasiliaISO_();
  escreverTabela_('usuarios_admin', users);

  let emailEnviado = false;
  const perfilObj = resolverPerfil_(u.perfil);
  if (enviarEmail && u.email && perfilObj.perms && perfilObj.perms.receber_email_otp && MailApp.getRemainingDailyQuota() > 5) {
    try {
      const cfgRst = lerConfig_();
      const adminLink = String(cfgRst.publicUrl || 'https://ibjp-ata.github.io/').replace(/\/$/, '') + '/admin/';
      const plainRst = 'Olá, ' + u.nome + '.\n\nO administrador gerou uma senha temporária para seu acesso ao Painel de Assembleias:\nPainel: ' + adminLink + '\nLogin: ' + u.login + '\nSenha temporária: ' + tempPass + '\n\nNo próximo login o sistema solicitará a criação da sua senha pessoal.';
      const htmlRst = montarEmailHtmlIBJP_(cfgRst, {
        kicker: 'ACESSO AO PAINEL DA SECRETARIA',
        titulo: 'Sua Senha Temporária de 1º Acesso',
        saudacao: 'Graça e paz, ' + u.nome + '!',
        intro: 'O administrador gerou uma senha temporária para você acessar o Painel de Assembleias e Atas. Por segurança, ao entrar o sistema pedirá para você criar sua senha pessoal definitiva.',
        linhas: [
          ['Usuário (Login)', u.login],
          ['Perfil de Acesso', perfilObj.nome || u.perfil]
        ],
        destaqueRotulo: 'SENHA TEMPORÁRIA DE 1º ACESSO',
        destaqueValor: tempPass,
        botoes: [{ label: 'Abrir Painel da Secretaria', url: adminLink, primary: true }],
        rodapeNota: 'Esta senha é de uso único e nunca é armazenada em texto puro na planilha (apenas hash criptográfico irreversível).'
      });
      GmailApp.sendEmail(u.email, '[' + (cfgRst.shortName || 'IBJP') + '] Sua senha temporária — Painel de Assembleias', plainRst, {
        htmlBody: htmlRst,
        name: (cfgRst.shortName || 'IBJP') + ' · Secretaria de Assembleias'
      });
      emailEnviado = true;
    } catch (e) {}
  }
  registrarAuditoria_(sess.nome, sess.perfil, 'usuarios', 'ADMIN_RESET_SENHA', u.login, 'ok', 'Senha temporária gerada' + (emailEnviado ? ' (enviada por e-mail)' : ''), '');
  return { ok: true, temp_password: tempPass, email_enviado: emailEnviado, login: u.login };
}

// ── PERFIS PERSONALIZADOS & PERMISSÕES GRANULARES ────────────────────────────
function lerPerfis_() {
  const rows = lerTabela_('perfis');
  if (!rows.length) return defaultPerfis_();
  return rows.map(function (r) {
    return {
      id: String(r.id || '').trim(),
      nome: String(r.nome || r.id || '').trim(),
      descricao: String(r.descricao || '').trim(),
      sistema: bool_(r.sistema),
      perms: normalizarPerms_(parseJsonSafe_(r.perms_json, {}))
    };
  });
}

function salvarPerfis_(list) {
  escreverTabela_('perfis', list.map(function (p) {
    return {
      id: p.id,
      nome: p.nome,
      descricao: p.descricao || '',
      sistema: Boolean(p.sistema),
      perms_json: JSON.stringify(normalizarPerms_(p.perms))
    };
  }));
}

function normalizarPerms_(raw) {
  const out = {};
  PERMISSOES_LISTA.forEach(function (k) { out[k] = Boolean(raw && raw[k]); });
  return out;
}

function resolverPerfil_(perfilId) {
  const list = lerPerfis_();
  const pid = String(perfilId || '').trim().toLowerCase();
  const found = list.find(function (p) { return p.id.toLowerCase() === pid; });
  if (found) {
    if (found.id === 'admin') {
      const allTrue = {};
      PERMISSOES_LISTA.forEach(function (k) { allTrue[k] = true; });
      return Object.assign({}, found, { perms: allTrue });
    }
    return found;
  }
  return defaultPerfis_().find(function (p) { return p.id === 'mesario'; });
}

function temPermissao_(sess, perm) {
  if (!sess) return false;
  if (sess.perfil === 'admin') return true;
  const pObj = resolverPerfil_(sess.perfil);
  return Boolean(pObj && pObj.perms && pObj.perms[perm]);
}

function salvarPerfilLocked_(sess, payload) {
  const nome = String(payload.nome || '').trim();
  if (!nome) return { ok: false, error: 'Informe o nome do perfil.' };
  let id = String(payload.id || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (!id) {
    id = nome.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24) || ('perfil_' + Utilities.getUuid().slice(0, 6));
  }
  const list = lerPerfis_();
  const idx = list.findIndex(function (p) { return p.id === id; });
  const isAdminSys = id === 'admin';
  const perms = isAdminSys ? defaultPerfis_()[0].perms : normalizarPerms_(payload.perms || {});
  const obj = {
    id: id,
    nome: nome,
    descricao: String(payload.descricao || '').trim(),
    sistema: idx >= 0 ? list[idx].sistema : false,
    perms: perms
  };
  if (idx >= 0) list[idx] = obj;
  else list.push(obj);
  salvarPerfis_(list);
  registrarAuditoria_(sess.nome, sess.perfil, 'perfis', idx >= 0 ? 'ATUALIZAR_PERFIL' : 'CRIAR_PERFIL', obj.id, 'ok', obj.nome, '');
  return { ok: true, perfil: obj, perfis: list };
}

function excluirPerfilLocked_(sess, payload) {
  const id = String(payload.id || '').trim();
  const list = lerPerfis_();
  const p = list.find(function (x) { return x.id === id; });
  if (!p) return { ok: false, error: 'Perfil não encontrado.' };
  if (p.sistema) return { ok: false, error: 'Perfis padrão do sistema não podem ser excluídos (apenas editados).' };
  const emUso = lerTabela_('usuarios_admin').some(function (u) { return String(u.perfil) === id; });
  if (emUso) return { ok: false, error: 'Existem operadores vinculados a este perfil. Reatribua-os antes de excluir.' };
  const next = list.filter(function (x) { return x.id !== id; });
  salvarPerfis_(next);
  registrarAuditoria_(sess.nome, sess.perfil, 'perfis', 'EXCLUIR_PERFIL', id, 'ok', p.nome, '');
  return { ok: true, perfis: next };
}

function salvarUsuarioAdminLocked_(sess, payload) {
  const users = lerTabela_('usuarios_admin');
  const id = String(payload.id || '').trim();
  const login = String(payload.login || '').trim().toLowerCase();
  const nome = String(payload.nome || '').trim();
  if (!login || !nome) return { ok: false, error: 'Nome e login são obrigatórios.' };
  const idx = id ? users.findIndex(function (u) { return u.id === id; }) : -1;
  const dup = users.find(function (u) { return String(u.login).toLowerCase() === login && u.id !== id; });
  if (dup) return { ok: false, error: 'Login já está em uso.' };
  const prev = idx >= 0 ? users[idx] : {};
  const novaSenha = String(payload.password || '');
  if (idx < 0 && novaSenha.length < 6) return { ok: false, error: 'Informe uma senha inicial de no mínimo 6 caracteres.' };
  const obj = {
    id: idx >= 0 ? prev.id : ('adm-' + Utilities.getUuid().slice(0, 8)),
    membro_id: String(payload.membro_id || prev.membro_id || ''),
    nome: nome,
    email: String(payload.email || prev.email || '').trim().toLowerCase(),
    login: login,
    perfil: String(payload.perfil || prev.perfil || 'mesario'),
    ativo: payload.ativo !== false,
    must_change_password: novaSenha ? Boolean(payload.must_change_password !== false) : bool_(prev.must_change_password),
    last_login_at: prev.last_login_at || '',
    password_updated_at: novaSenha ? agoraBrasiliaISO_() : (prev.password_updated_at || ''),
    password_hash: novaSenha ? hashSenha_(novaSenha) : prev.password_hash
  };
  if (idx >= 0) users[idx] = obj;
  else users.push(obj);
  escreverTabela_('usuarios_admin', users);
  registrarAuditoria_(sess.nome, sess.perfil, 'usuarios', idx >= 0 ? 'ATUALIZAR_OPERADOR' : 'CRIAR_OPERADOR', obj.login, 'ok', 'Perfil: ' + obj.perfil, '');
  return { ok: true };
}

// ── CRIPTOGRAFIA NATIVA (SHA-256 + HMAC-SHA256 + SALT SECRETO POR PAUTA) ─────
function getPepper_() {
  const props = PropertiesService.getScriptProperties();
  let p = props.getProperty(PROP_KEY_PEPPER);
  if (!p) {
    p = Utilities.getUuid() + Utilities.getUuid();
    props.setProperty(PROP_KEY_PEPPER, p);
  }
  return p;
}

function getPautaSalt_(pautaId) {
  const props = PropertiesService.getScriptProperties();
  const key = 'PAUTA_SALT_' + pautaId;
  let salt = props.getProperty(key);
  if (!salt) {
    salt = Utilities.getUuid() + '-' + Utilities.getUuid();
    props.setProperty(key, salt);
  }
  return salt;
}

function gerarTokenVotoUnico_(assembleiaId, pautaId, membroId) {
  const salt = getPautaSalt_(pautaId);
  return sha256Hex_(assembleiaId + '|' + pautaId + '|' + membroId + '|' + salt);
}

function sha256Hex_(txt) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(txt || ''), Utilities.Charset.UTF_8);
  return bytesToHex_(bytes);
}

function bytesToHex_(bytes) {
  return bytes.map(function (b) {
    const v = (b < 0 ? b + 256 : b).toString(16);
    return v.length === 1 ? '0' + v : v;
  }).join('');
}

function hashSenha_(plain) {
  const salt = Utilities.getUuid().replace(/-/g, '').slice(0, 16);
  const pepper = getPepper_();
  let cur = salt + ':' + plain;
  for (let i = 0; i < HASH_ITER; i++) {
    cur = bytesToHex_(Utilities.computeHmacSha256Signature(cur, pepper));
  }
  return 'HMACv2$' + salt + '$' + cur;
}

function verificarSenha_(plain, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'HMACv2') return false;
  const salt = parts[1];
  const expected = parts[2];
  const pepper = getPepper_();
  let cur = salt + ':' + plain;
  for (let i = 0; i < HASH_ITER; i++) {
    cur = bytesToHex_(Utilities.computeHmacSha256Signature(cur, pepper));
  }
  return cur === expected;
}

// ── HELPERS DE PLANILHA, CONFIGURAÇÃO E EXTENSOS PT-BR ───────────────────────
function lerTabela_(nome) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(nome);
  if (!sh || sh.getLastRow() < 2) return [];
  const cols = ABAS[nome];
  const vals = sh.getRange(2, 1, sh.getLastRow() - 1, cols.length).getValues();
  return vals.filter(function (r) { return r.some(function (c) { return c !== '' && c !== null; }); }).map(function (r) {
    const obj = {};
    cols.forEach(function (c, i) { obj[c] = r[i] === null || r[i] === undefined ? '' : r[i]; });
    return obj;
  });
}

function escreverTabela_(nome, lista) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(nome);
  if (!sh) sh = ss.insertSheet(nome);
  const cols = ABAS[nome];
  sh.clearContents();
  const rows = [cols].concat((lista || []).map(function (item) {
    return cols.map(function (c) { return item[c] === undefined || item[c] === null ? '' : item[c]; });
  }));
  sh.getRange(1, 1, rows.length, cols.length).setValues(rows);
  sh.getRange(1, 1, 1, cols.length).setBackground('#58100E').setFontColor('#FFFFFF').setFontWeight('bold');
}

function anexarLinha_(nome, obj) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(nome);
  if (!sh) {
    configurarPlanilhaAtaIBJP();
    sh = ss.getSheetByName(nome);
  }
  const cols = ABAS[nome];
  sh.appendRow(cols.map(function (c) { return obj[c] === undefined || obj[c] === null ? '' : obj[c]; }));
}

function atualizarQuorumAssembleia_(assembleiaId) {
  const presCount = lerTabela_('presencas').filter(function (p) { return p.assembleia_id === assembleiaId; }).length;
  const lista = lerTabela_('assembleias');
  const idx = lista.findIndex(function (a) { return a.id === assembleiaId; });
  if (idx >= 0) {
    lista[idx].quorum_total = presCount;
    escreverTabela_('assembleias', lista);
  }
}

function registrarAuditoria_(ator, perfil, categoria, acao, alvo, status, detalhe, ip) {
  try {
    anexarLinha_('auditoria', {
      timestamp_brasilia: agoraBrasiliaISO_(),
      ator: ator,
      perfil: perfil,
      categoria: categoria,
      acao: acao,
      alvo: alvo,
      status: status,
      detalhe: String(detalhe || '').slice(0, 300),
      ip_address: String(ip || '')
    });
  } catch (e) {}
}

function lerConfigRaw_() {
  const rows = lerTabela_('configuracoes');
  const r = rows.find(function (x) { return x.chave === 'settings'; });
  return r ? parseJsonSafe_(r.valor_json, null) : null;
}

function lerConfig_() {
  const cfg = mergeDeep_(defaultConfig_(), lerConfigRaw_() || {});
  const props = PropertiesService.getScriptProperties();
  cfg.integracoes = cfg.integracoes || {};
  cfg.integracoes.geminiApiKeyConfigured = Boolean(props.getProperty(PROP_KEY_GEMINI));
  cfg.integracoes.geminiModel = props.getProperty(PROP_KEY_GEMINI_MODEL) || 'auto';
  return cfg;
}

function salvarConfig_(obj) {
  escreverTabela_('configuracoes', [{ chave: 'settings', valor_json: JSON.stringify(obj) }]);
}

function defaultConfig_() {
  return {
    churchName: 'Igreja Batista no Jardim Paulista',
    shortName: 'IBJP',
    cnpj: '',
    foundationDate: '2001-05-05',
    address: 'Avenida Pacaembú, 696, Jardim Paulista, Várzea Paulista, São Paulo',
    cityState: 'Várzea Paulista/SP',
    secretariaEmail: 'ibjp.secretaria@gmail.com',
    phone: '',
    publicUrl: 'https://ibjp-ata.github.io/',
    primaryColor: '#8B1E1A',
    primaryDark: '#58100E',
    accentColor: '#DF5A2B',
    defaultTheme: 'claro',
    logoLight: 'assets/logo-claro.png',
    logoDark: 'assets/logo-escuro.png',
    logoDriveFileId: '',
    proximoNumeroAta: 291,
    diretoria: {
      primeiroPresidente: 'Pr. Edson Mário Dorta Anarelli',
      primeiroPresidenteCargo: 'Pastor e Presidente da Igreja',
      segundoPresidente: '',
      terceiroPresidente: '',
      primeiroSecretario: 'Mariseuma Ferreira Fazan',
      primeiroSecretarioCargo: 'primeira secretária',
      segundoSecretario: 'Rita de Cássia Barboza Ichise',
      primeiroTesoureiro: 'Andrea Neves Anarelli Soares',
      segundoTesoureiro: '',
      mandatoInicio: '',
      mandatoFim: ''
    },
    estatuto: {
      quorumOrdinaria1aPct: 25,
      intervalo2aChamadaMin: 30,
      quorumExtraordinaria1aPct: 50,
      quorumExtraordinaria2aPct: 33.34,
      antecedenciaExtraordinariaDias: 8,
      idadeMaioridadeCivil: 18,
      permitirVotoOnline: true,
      exigirGeolocalizacao: false,
      modoValidacaoPadrao: 'cpf_nasc_pin'
    },
    ataLayout: {
      estiloDocumento: 'timbrado',
      exibirLogoCabecalho: true,
      exibirCabecalhoInstitucional: true,
      exibirCnpjNoCabecalho: true,
      exibirLinhaSeparadora: true,
      exibirRodapeHashSha256: true,
      incluirAnexoPresenca: true,
      incluirAnexoVotacao: true,
      incluirQuadroAssinaturas: true,
      estiloTextoCorrido: true,
      fonteDocumento: 'Arial',
      tamanhoFontePt: 11,
      modeloAbertura: 'Ata de nº {{numero_ata}} da Assembleia {{tipo_label}} da {{church_name}}, sito à {{endereco}}. Realizada no {{data_extenso}}, {{local_realizacao}}.',
      modeloFechamento: 'Sem mais, encerra-se a sessão às {{hora_encerramento_extenso}}{{oracao_encerramento_trecho}}. Eu, {{secretario_cargo}}, {{secretario_nome}}, redigi a presente ata, que, após sua aprovação, será assinada por mim e pelo {{presidente_cargo_assinatura}}.'
    },
    backup: {
      emailsBackup: '',
      compartilharDriveLeitura: true
    }
  };
}

function escHtmlGas_(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function montarEmailHtmlIBJP_(cfg, opts) {
  const pri = (cfg && cfg.primaryColor) || '#8B1E1A';
  const dark = (cfg && cfg.primaryDark) || '#58100E';
  const church = (cfg && cfg.churchName) || 'Igreja Batista no Jardim Paulista';
  const addr = (cfg && cfg.address) || 'Av. Pacaembú, 696 · Jardim Paulista · Várzea Paulista/SP';
  const pubBase = String((cfg && cfg.publicUrl) || 'https://ibjp-ata.github.io/').replace(/\/$/, '');
  const logoUrl = pubBase + '/assets/logo-claro.png';

  const linhasHtml = (opts.linhas || []).length ? (
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:16px 0;background:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px">'
    + opts.linhas.map(function (row) {
      return '<tr><td style="padding:9px 14px;border-bottom:1px solid #E2E8F0;font-size:12px;color:#64748B;font-weight:700;width:38%">' + escHtmlGas_(row[0]) + '</td>'
        + '<td style="padding:9px 14px;border-bottom:1px solid #E2E8F0;font-size:13px;color:#0F172A;font-weight:600">' + escHtmlGas_(row[1]) + '</td></tr>';
    }).join('') + '</table>'
  ) : '';

  const destaqueHtml = opts.destaqueValor ? (
    '<div style="margin:18px 0;padding:16px;background:#FFF7ED;border:2px dashed ' + pri + ';border-radius:12px;text-align:center">'
    + '<div style="font-size:10.5px;font-weight:700;letter-spacing:0.06em;color:#64748B;text-transform:uppercase">' + escHtmlGas_(opts.destaqueRotulo || '') + '</div>'
    + '<div style="margin-top:6px;font-family:Consolas,Monaco,monospace;font-weight:800;color:' + pri + ';' + (opts.destaquePequeno ? 'font-size:12px;word-break:break-all;letter-spacing:0.03em' : 'font-size:26px;letter-spacing:0.16em') + '">' + escHtmlGas_(opts.destaqueValor) + '</div>'
    + '</div>'
  ) : '';

  const botoesHtml = (opts.botoes || []).length ? (
    '<div style="margin:22px 0 8px;text-align:center">'
    + opts.botoes.map(function (b) {
      const style = b.primary
        ? 'background:' + pri + ';color:#FFFFFF;border:1px solid ' + pri + ';'
        : 'background:#FFFFFF;color:' + pri + ';border:1.5px solid ' + pri + ';';
      return '<a href="' + escHtmlGas_(b.url) + '" target="_blank" style="display:inline-block;margin:4px 6px;padding:11px 20px;border-radius:10px;text-decoration:none;font-size:13px;font-weight:700;' + style + '">' + escHtmlGas_(b.label) + '</a>';
    }).join('') + '</div>'
  ) : '';

  return '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"></head><body style="margin:0;padding:0;background:#F1F5F9;font-family:Arial,Helvetica,sans-serif;color:#1E293B">'
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F1F5F9;padding:24px 12px"><tr><td align="center">'
    + '<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#FFFFFF;border-radius:16px;overflow:hidden;border:1px solid #E2E8F0">'
    + '<tr><td style="background:linear-gradient(135deg,' + dark + ' 0%,' + pri + ' 100%);padding:22px 26px;color:#FFFFFF">'
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>'
    + '<td width="54" valign="middle"><div style="width:46px;height:46px;background:#FFFFFF;border-radius:10px;padding:4px;text-align:center"><img src="' + escHtmlGas_(logoUrl) + '" alt="IBJP" width="38" style="display:block;margin:0 auto;max-height:38px"></div></td>'
    + '<td style="padding-left:12px" valign="middle">'
    + '<div style="font-size:10.5px;letter-spacing:0.08em;text-transform:uppercase;color:#FDE68A;font-weight:700">' + escHtmlGas_(opts.kicker || 'SISTEMA DE ASSEMBLEIAS E ATAS') + '</div>'
    + '<div style="font-size:19px;font-weight:800;margin-top:2px;color:#FFFFFF">' + escHtmlGas_(opts.titulo || church) + '</div>'
    + '</td></tr></table></td></tr>'
    + '<tr><td style="padding:24px 26px;font-size:14px;line-height:1.6;color:#334155">'
    + '<p style="margin:0 0 10px;font-size:15px;font-weight:700;color:#0F172A">' + escHtmlGas_(opts.saudacao || 'Graça e paz!') + '</p>'
    + '<p style="margin:0 0 12px">' + (opts.intro || '') + '</p>'
    + linhasHtml + destaqueHtml + botoesHtml
    + (opts.rodapeNota ? '<p style="margin:18px 0 0;padding-top:14px;border-top:1px solid #E2E8F0;font-size:12px;color:#64748B">' + escHtmlGas_(opts.rodapeNota) + '</p>' : '')
    + '</td></tr>'
    + '<tr><td style="background:#F8FAFC;padding:14px 24px;border-top:1px solid #E2E8F0;text-align:center;font-size:11.5px;color:#64748B">'
    + '<strong>' + escHtmlGas_(church) + '</strong><br>' + escHtmlGas_(addr) + '<br>'
    + '<span style="font-size:10.5px;color:#94A3B8">Mensagem oficial automática · Assembleias &amp; Atas IBJP (Custo Zero · Trilha MP 2.200-2/2001)</span>'
    + '</td></tr></table></td></tr></table></body></html>';
}

function jsonResp_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
function agoraBrasiliaISO_() { return Utilities.formatDate(new Date(), TZ_BRASILIA, "yyyy-MM-dd'T'HH:mm:ss'-03:00'"); }
function hojeBrasiliaISO_() { return Utilities.formatDate(new Date(), TZ_BRASILIA, 'yyyy-MM-dd'); }
function onlyDigits_(s) { return String(s == null ? '' : s).replace(/\D+/g, ''); }
function maskCpf_(raw) { const d = onlyDigits_(raw); return d.length === 11 ? ('***.' + d.slice(3, 6) + '.***-' + d.slice(9)) : '***.***.***-**'; }
function mascararEmail_(e) { const p = String(e || '').split('@'); return p.length === 2 ? (p[0].slice(0, 2) + '***@' + p[1]) : '***'; }
function bool_(v) { return v === true || String(v).toLowerCase() === 'true' || String(v).toLowerCase() === 'sim'; }
function parseJsonSafe_(s, fallback) { try { return JSON.parse(s); } catch (e) { return fallback; } }

function calcularIdade_(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  if (!m) return null;
  const hoje = new Date();
  let age = hoje.getFullYear() - Number(m[1]);
  const mo = hoje.getMonth() + 1 - Number(m[2]);
  if (mo < 0 || (mo === 0 && hoje.getDate() < Number(m[3]))) age--;
  return age;
}

function mergeDeep_(target, source) {
  const out = JSON.parse(JSON.stringify(target || {}));
  Object.keys(source || {}).forEach(function (k) {
    if (source[k] && typeof source[k] === 'object' && !Array.isArray(source[k]) && out[k] && typeof out[k] === 'object') {
      out[k] = mergeDeep_(out[k], source[k]);
    } else if (source[k] !== undefined) {
      out[k] = source[k];
    }
  });
  return out;
}

function fmtMoneyGas_(v) {
  const n = (Number(v) || 0).toFixed(2).split('.');
  return 'R$ ' + n[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + n[1];
}

function inteiroPorExtensoGas_(n) {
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
    else if (r >= 20) { const d = Math.floor(r / 10), u = r % 10; arr.push(u ? (D[d] + ' e ' + U[u]) : D[d]); }
    return arr.join(' e ');
  }
  n = Math.floor(Math.abs(Number(n) || 0));
  if (!n) return 'zero';
  const mi = Math.floor(n / 1000000), mil = Math.floor((n % 1000000) / 1000), r = n % 1000, parts = [];
  if (mi) parts.push(mi === 1 ? 'um milhão' : trio(mi) + ' milhões');
  if (mil) parts.push(mil === 1 ? 'mil' : trio(mil) + ' mil');
  if (r) parts.push(trio(r));
  if (parts.length > 1 && r > 0 && (r < 100 || r % 100 === 0)) { const last = parts.pop(); return parts.join(', ') + ' e ' + last; }
  return parts.join(', ');
}

function valorPorExtensoGas_(v) {
  const tot = Math.round((Number(v) || 0) * 100);
  const abs = Math.abs(tot), r = Math.floor(abs / 100), c = abs % 100, p = [];
  if (r > 0) p.push(inteiroPorExtensoGas_(r) + (r === 1 ? ' real' : ' reais'));
  if (c > 0) p.push(inteiroPorExtensoGas_(c) + (c === 1 ? ' centavo' : ' centavos'));
  return !p.length ? 'zero reais' : ((tot < 0 ? 'menos ' : '') + p.join(' e '));
}

function dataPorExtensoGas_(iso) {
  const M = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  if (!m) return String(iso || '');
  const dia = Number(m[3]);
  return 'dia ' + (dia === 1 ? 'primeiro' : inteiroPorExtensoGas_(dia)) + ' do mês de ' + (M[Number(m[2]) - 1] || '') + ' do ano de ' + inteiroPorExtensoGas_(Number(m[1]));
}

function horaPorExtensoGas_(hhmm) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(hhmm || ''));
  if (!m) return String(hhmm || '');
  const h = Number(m[1]), min = Number(m[2]);
  const ht = h === 1 ? 'uma hora' : h === 2 ? 'duas horas' : (inteiroPorExtensoGas_(h) + ' horas');
  if (!min) return ht;
  return ht + ' e ' + (min === 1 ? 'um minuto' : (inteiroPorExtensoGas_(min) + ' minutos'));
}
