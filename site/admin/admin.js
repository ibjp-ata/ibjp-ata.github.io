/**
 * Painel Administrativo, Modo Mesário e Configurações Editáveis — Assembleias IBJP
 */
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const st = {
    boot: null,
    selectedAsmId: '',
    activeTab: 'assembleia',
    pollTimer: null
  };

  const PERM_META = [
    { key: 'gerir_assembleias', label: 'Assembleias & Pautas (criar, abrir e encerrar votações)' },
    { key: 'gerir_membros', label: 'Rol de Membros (cadastrar, editar e importar CSV)' },
    { key: 'modo_mesario', label: 'Modo Mesário (presença e voto assistido presencial)' },
    { key: 'gerir_ata_pdf', label: 'Ata & PDF SHA-256 (redigir, revisar com IA e emitir PDF)' },
    { key: 'gerir_config', label: 'Configurações Gerais (igreja, papel timbrado, diretoria e Estatuto)' },
    { key: 'gerir_operadores', label: 'Operadores & Perfis (criar usuários, perfis e resetar senhas)' },
    { key: 'ver_auditoria', label: 'Log de Auditoria (visualizar trilha de eventos)' },
    { key: 'receber_email_otp', label: 'Receber e-mails automáticos / OTP (cota Gmail — ativar só se necessário)' }
  ];

  function hasPerm(perm) {
    const sess = st.boot && st.boot.session;
    if (!sess) return false;
    if (sess.perfil === 'admin') return true;
    return Boolean(sess.perms && sess.perms[perm]);
  }

  function openModal(title, html) {
    $('maTit').textContent = title;
    $('maCorpo').innerHTML = html;
    $('modalAdm').classList.add('on');
    $('modalAdm').setAttribute('aria-hidden', 'false');
  }

  function closeModal() {
    $('modalAdm').classList.remove('on');
    $('modalAdm').setAttribute('aria-hidden', 'true');
  }

  function getSelectedAsm() {
    if (!st.boot) return null;
    const list = st.boot.assembleias || [];
    return list.find(a => a.id === st.selectedAsmId)
      || list.find(a => a.status === 'aberta')
      || list[list.length - 1]
      || null;
  }

  function switchTab(tabId) {
    st.activeTab = tabId;
    document.querySelectorAll('.sb-item[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === tabId));
    document.querySelectorAll('.tab-pane').forEach(p => p.classList.toggle('on', p.id === 'tab-' + tabId));
    const labels = {
      assembleia: 'Assembleia & Pautas (Ao Vivo)',
      mesario: 'Modo Mesário — Registro Assistido',
      membros: 'Rol de Membros da IBJP',
      ata: 'Ata Oficial & Relatório PDF (SHA-256)',
      config: 'Configurações Gerais (Tudo Editável)',
      auditoria: 'Log de Auditoria Jurídica',
      ajuda: 'Ajuda & Manual Operacional IBJP'
    };
    $('topTitle').textContent = labels[tabId] || 'Secretaria IBJP';
    if (tabId === 'ata') renderAtaTab();
    if (tabId === 'config') populateConfigForm();
  }

  // ── AUTENTICAÇÃO ADMIN / MESÁRIO ───────────────────────────────────────────
  function showLoginErr(msg) {
    const el = $('errLogin');
    if (!msg) { el.style.display = 'none'; return; }
    el.innerHTML = `<i class="bi bi-exclamation-triangle-fill"></i><div>${ATA.escH(msg)}</div>`;
    el.style.display = 'flex';
  }

  async function handleLogin(e) {
    e.preventDefault();
    showLoginErr('');
    const btn = $('btnLogin');
    btn.disabled = true;
    try {
      const res = await ATA.apiPost('login', {
        login: $('inpLogin').value.trim(),
        password: $('inpPass').value
      });
      ATA.setAdminToken(res.token, $('chkRemember').checked);
      await loadBootstrap(false);
    } catch (err) {
      showLoginErr(err.message);
    } finally {
      btn.disabled = false;
    }
  }

  async function loadBootstrap(silent) {
    try {
      const data = await ATA.apiPost('admin_bootstrap', {}, { silent: Boolean(silent) });
      st.boot = data;
      $('secLogin').style.display = 'none';
      $('appShell').classList.add('on');

      if (data.config) ATA.applyBranding(data.config);
      const sess = data.session || {};
      $('sbIgrejaShort').textContent = `${(data.config && data.config.shortName) || 'IBJP'} Atas`;
      $('sbUserRole').textContent = sess.perfilNome || sess.perfil || 'Operador';
      $('bdgOperador').textContent = `${sess.nome} (${sess.perfilNome || sess.perfil})`;

      // Visibilidade dinâmica das abas conforme permissões do perfil
      document.querySelectorAll('.sb-item[data-perm]').forEach(el => {
        const req = String(el.dataset.perm || '');
        if (req === 'any') { el.style.display = ''; return; }
        const ok = req.split(',').some(p => hasPerm(p.trim()));
        el.style.display = ok ? '' : 'none';
      });
      document.querySelectorAll('.adm-only').forEach(el => {
        el.style.display = hasPerm('gerir_assembleias') ? '' : 'none';
      });
      if ($('frmConfig')) $('frmConfig').style.display = hasPerm('gerir_config') ? '' : 'none';

      // Garante aba ativa permitida
      const activeBtn = document.querySelector(`.sb-item[data-tab="${st.activeTab}"]`);
      if (activeBtn && activeBtn.style.display === 'none') {
        const firstAllowed = document.querySelector('.sb-item[data-tab]:not([style*="display: none"])');
        if (firstAllowed) switchTab(firstAllowed.dataset.tab);
      }

      if (!st.selectedAsmId || !(data.assembleias || []).some(a => a.id === st.selectedAsmId)) {
        const ativa = (data.assembleias || []).find(a => a.status === 'aberta') || (data.assembleias || []).slice(-1)[0];
        st.selectedAsmId = ativa ? ativa.id : '';
      }

      renderAll();

      // Troca obrigatória de senha temporária no 1º acesso ou após reset do Admin
      if (sess.mustChangePassword && !st.forcedPassShown) {
        st.forcedPassShown = true;
        openChangePassModal(true);
      }
    } catch (err) {
      if (/expirada|auth/i.test(err.message)) {
        ATA.setAdminToken('', false);
        $('appShell').classList.remove('on');
        $('secLogin').style.display = 'flex';
      } else if (!silent) {
        ATA.toast(err.message, 'bad', 5000);
      }
    }
  }

  function renderAll() {
    renderAssembleiaTab();
    renderMesarioTab();
    renderMembrosTab();
    renderAuditoriaTab();
    if (st.activeTab === 'ata') renderAtaTab();
  }

  // ── ABA 1: ASSEMBLEIA & PAUTAS ─────────────────────────────────────────────
  function renderAssembleiaTab() {
    const asms = (st.boot && st.boot.assembleias) || [];
    const sel = $('selAssembleia');
    sel.innerHTML = asms.length
      ? asms.slice().reverse().map(a => `<option value="${ATA.escH(a.id)}">${a.modo_teste ? '🧪 [TESTE] ' : `Ata nº ${a.numero_ata} — `}${ATA.escH(a.titulo)} [${a.status.toUpperCase()}]</option>`).join('')
      : '<option value="">Nenhuma assembleia criada</option>';
    if (st.selectedAsmId) sel.value = st.selectedAsmId;

    // Alerta de vencimento de mandato da Diretoria (prevenção erro cartorário Ata 254)
    const dir = (st.boot.config && st.boot.config.diretoria) || {};
    const alMand = $('alertaMandato');
    if (dir.mandatoFim) {
      const diffDias = Math.ceil((new Date(dir.mandatoFim + 'T23:59:59') - new Date()) / 86400000);
      if (diffDias <= 60) {
        alMand.style.display = 'flex';
        alMand.innerHTML = `<i class="bi bi-exclamation-octagon-fill" style="font-size:18px"></i><div><strong>Alerta de Mandato da Diretoria (Cartório):</strong> término previsto para <strong>${ATA.fmtDateBR(dir.mandatoFim)}</strong> (${diffDias < 0 ? 'VENCIDO' : `faltam ${diffDias} dias`}). Atenção às datas de convocação e posse para evitar devolução cartorária.</div>`;
      } else {
        alMand.style.display = 'none';
      }
    } else {
      alMand.style.display = 'none';
    }

    const asm = getSelectedAsm();
    if (!asm) {
      $('boxPinBanner').style.display = 'none';
      $('listaPautasAdmin').innerHTML = '<div style="color:var(--mut);text-align:center;padding:20px">Clique em <strong>+ Nova Assembleia</strong> para começar.</div>';
      return;
    }

    const alTeste = $('alertaModoTeste');
    if (alTeste) {
      if (asm.modo_teste) {
        alTeste.style.display = 'flex';
        alTeste.innerHTML = `<div style="display:flex;align-items:center;gap:10px"><i class="bi bi-cone-striped" style="font-size:20px"></i><div><strong>AMBIENTE DE TESTE / SIMULAÇÃO (SEM VALIDADE JURÍDICA)</strong><div style="font-size:12px">Esta sessão não consome a numeração oficial de atas e fica marcada como <code>[TESTE]</code> na Auditoria. Ao terminar o treinamento, clique ao lado para limpar tudo!</div></div></div>${hasPerm('gerir_assembleias') ? '<button type="button" class="btn danger sm" id="btnExcluirTeste"><i class="bi bi-trash3-fill"></i> Excluir Teste e Limpar Dados</button>' : ''}`;
        if ($('btnExcluirTeste')) {
          $('btnExcluirTeste').onclick = async () => {
            if (!confirm(`Excluir esta Assembleia de TESTE ("${asm.titulo}") e limpar todas as pautas, presenças, votos e apreciações simuladas?\n\n(O Log de Auditoria permanecerá registrado provando que era um treinamento e sua numeração oficial de atas continua intacta!)`)) return;
            try {
              const res = await ATA.apiPost('delete_assembleia_teste', { assembleia_id: asm.id });
              st.selectedAsmId = '';
              ATA.toast(`Simulação limpa! (${res.removidos.presencas} presenças e ${res.removidos.votos} votos de teste removidos; Auditoria preservada.)`, 'ok', 6000);
              await loadBootstrap(true);
            } catch (err) { ATA.toast(err.message, 'bad', 6000); }
          };
        }
      } else {
        alTeste.style.display = 'none';
        alTeste.innerHTML = '';
      }
    }

    $('boxPinBanner').style.display = 'flex';
    $('bnTipoAta').textContent = asm.modo_teste
      ? `🧪 SIMULAÇÃO / TESTE (SEM VALIDADE JURÍDICA) · ${String(asm.modalidade || 'hibrida').toUpperCase()}`
      : `ATA Nº ${asm.numero_ata} · ${asm.tipo === 'extraordinaria' ? 'ASSEMBLEIA EXTRAORDINÁRIA' : 'ASSEMBLEIA ORDINÁRIA'} · ${String(asm.modalidade || 'hibrida').toUpperCase()}`;
    $('bnTitulo').textContent = asm.titulo;
    $('bnSub').textContent = `${ATA.fmtDateBR(asm.data_assembleia)} · 1ª ch. ${asm.hora_1a_chamada || '—'}${asm.hora_2a_chamada ? ` · 2ª ch. ${asm.hora_2a_chamada}` : ''} · Pres.: ${asm.presidente_nome || '—'}`;
    $('bnPin').textContent = asm.codigo_sessao_pin || '------';
    if ($('lnkTelaoPin')) $('lnkTelaoPin').href = `../telao/?pin=${encodeURIComponent(asm.codigo_sessao_pin || '')}`;

    const presencas = (st.boot.presencas || []).filter(p => p.assembleia_id === asm.id);
    const pautas = (st.boot.pautas || []).filter(p => p.assembleia_id === asm.id).sort((a, b) => Number(a.ordem || 0) - Number(b.ordem || 0));
    const ativosTotal = (st.boot.membros || []).filter(m => m.status_ativo !== false).length;
    const est = (st.boot.config && st.boot.config.estatuto) || {};
    const q1Min = asm.tipo === 'extraordinaria'
      ? Math.floor(ativosTotal / 2) + 1
      : Math.ceil(ativosTotal * ((est.quorumOrdinaria1aPct || 25) / 100));

    const stLabel = { agendada: 'Agendada', aberta: 'ABERTA', encerrada: 'Encerrada' };
    $('kpiStatus').textContent = stLabel[asm.status] || asm.status;
    $('kpiStatus').style.color = asm.status === 'aberta' ? 'var(--ok)' : (asm.status === 'agendada' ? 'var(--warn)' : 'var(--mut)');
    const isAdmin = hasPerm('gerir_assembleias');
    $('kpiStatusAcoes').innerHTML = isAdmin ? (
      asm.status === 'agendada'
        ? `<button class="btn ok sm" id="btnAbrirAsm"><i class="bi bi-play-fill"></i> Abrir Assembleia</button>`
        : asm.status === 'aberta'
          ? `<button class="btn danger sm" id="btnEncerrarAsm"><i class="bi bi-stop-fill"></i> Encerrar Sessão</button>`
          : `<button class="btn sm" id="btnReabrirAsm"><i class="bi bi-arrow-counterclockwise"></i> Reabrir</button>`
    ) : '';

    if ($('btnAbrirAsm')) $('btnAbrirAsm').onclick = () => setAsmStatus(asm.id, 'aberta');
    if ($('btnEncerrarAsm')) $('btnEncerrarAsm').onclick = () => { if (confirm('Encerrar a assembleia agora e registrar horário de encerramento?')) setAsmStatus(asm.id, 'encerrada'); };
    if ($('btnReabrirAsm')) $('btnReabrirAsm').onclick = () => setAsmStatus(asm.id, 'aberta');

    $('kpiQuorum').textContent = `${presencas.length} / ${ativosTotal}`;
    $('kpiQuorumSub').textContent = presencas.length >= q1Min
      ? `Quórum 1ª ch. atingido (mín. ${q1Min})`
      : `1ª ch.: mín. ${q1Min} · 2ª ch.: ${asm.tipo === 'extraordinaria' ? Math.ceil(ativosTotal / 3) : 'qualquer nº'}`;
    $('kpiPautas').textContent = String(pautas.length);
    const abertas = pautas.filter(p => p.status === 'aberta').length;
    $('kpiPautasSub').textContent = abertas ? `${abertas} pauta(s) aberta(s) agora` : 'Nenhuma votação aberta';
    $('kpiValidacao').textContent = asm.modo_validacao === 'otp_email' ? 'OTP E-mail' : 'CPF+Nasc+PIN';
    $('kpiGmailSub').textContent = `Cota Gmail hoje: ${st.boot.email_quota_remaining ?? '—'} envios`;

    const wrap = $('listaPautasAdmin');
    if (!pautas.length) {
      wrap.innerHTML = '<div style="text-align:center;color:var(--mut);padding:16px">Nenhuma pauta cadastrada nesta assembleia.</div>';
      return;
    }

    const resMap = st.boot.votos_resumo || {};
    wrap.innerHTML = pautas.map(p => {
      const opcoes = (() => { try { return JSON.parse(p.opcoes_json || '[]'); } catch (_) { return []; } })();
      const rv = resMap[p.id] || { total: 0, contagem: {} };
      const isAberta = p.status === 'aberta';
      const isEnc = p.status === 'encerrada';
      const isInfo = p.tipo_voto === 'informativo';
      const isSec = p.tipo_voto === 'secreto';

      const bars = !isInfo ? opcoes.map(op => {
        const n = Number(rv.contagem[op] || 0);
        const pct = rv.total > 0 ? Math.round((n / rv.total) * 100) : 0;
        return `<div style="margin-top:6px"><div style="display:flex;justify-content:space-between;font-size:12px;font-weight:600"><span>${ATA.escH(op)}</span><span>${n} (${pct}%)</span></div><div class="prog-track" style="height:9px"><div class="prog-fill${isEnc ? ' ok' : ''}" style="width:${pct}%"></div></div></div>`;
      }).join('') : '';

      const acoes = isAdmin ? `
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          ${!isInfo && !isAberta ? `<button class="btn ok sm" data-pstatus="${ATA.escH(p.id)}" data-st="aberta"><i class="bi bi-play-fill"></i> Abrir Votação</button>` : ''}
          ${!isInfo && isAberta ? `<button class="btn warn sm" data-pstatus="${ATA.escH(p.id)}" data-st="encerrada"><i class="bi bi-stop-fill"></i> Encerrar Votação</button>` : ''}
          <button class="btn sm" data-psubst="${ATA.escH(p.id)}" title="Criar proposta substitutiva vinculada"><i class="bi bi-diagram-2"></i> Substitutiva</button>
          <button class="btn sm" data-pedit="${ATA.escH(p.id)}"><i class="bi bi-pencil"></i> Editar</button>
        </div>
      ` : '';

      return `
        <div class="pauta-adm${isAberta ? ' aberta' : ''}">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap">
            <div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:5px">
                <span class="badge ${isAberta ? 'ok' : (isEnc ? 'mut' : 'warn')}">${isAberta ? 'VOTAÇÃO ABERTA' : (isEnc ? 'Encerrada' : 'Aguardando')}</span>
                <span class="badge ${isSec ? 'brand' : 'info'}">${isInfo ? 'Informativo' : (isSec ? 'Voto Secreto (Sigilo)' : 'Voto Aberto')}</span>
                <span class="badge mut">${ATA.escH(p.categoria)}</span>
                ${p.somente_maiores_18 ? '<span class="badge warn">18+ (Art. 10)</span>' : ''}
              </div>
              <strong style="font-size:15px">${p.ordem}. ${ATA.escH(p.titulo)}</strong>
              ${p.descricao ? `<div style="font-size:12.5px;color:var(--txt2);margin-top:3px">${ATA.escH(p.descricao)}</div>` : ''}
            </div>
            ${acoes}
          </div>
          ${!isInfo ? `<div><div style="font-size:11.5px;font-weight:700;color:var(--mut)">Total apurado: ${rv.total} voto(s)</div>${bars}</div>` : ''}
        </div>
      `;
    }).join('');

    wrap.querySelectorAll('[data-pstatus]').forEach(btn => {
      btn.onclick = async () => {
        try {
          await ATA.apiPost('set_pauta_status', { pauta_id: btn.dataset.pstatus, status: btn.dataset.st });
          ATA.toast('Status da pauta atualizado!', 'ok');
          await loadBootstrap(true);
        } catch (err) { ATA.toast(err.message, 'bad'); }
      };
    });
    wrap.querySelectorAll('[data-pedit]').forEach(btn => {
      btn.onclick = () => openPautaModal(pautas.find(x => x.id === btn.dataset.pedit));
    });
    wrap.querySelectorAll('[data-psubst]').forEach(btn => {
      btn.onclick = () => {
        const orig = pautas.find(x => x.id === btn.dataset.psubst);
        if (!orig) return;
        openPautaModal({
          ordem: pautas.length + 1,
          categoria: orig.categoria,
          titulo: `Proposta Substitutiva: ${orig.titulo}`,
          descricao: '',
          tipo_voto: orig.tipo_voto,
          regra_aprovacao: orig.regra_aprovacao,
          somente_maiores_18: orig.somente_maiores_18,
          opcoes_json: orig.opcoes_json,
          dados_estruturados_json: JSON.stringify({ substitutiva_de: `item ${orig.ordem} (${orig.titulo})` })
        }, true);
      };
    });
  }

  async function setAsmStatus(asmId, status) {
    try {
      await ATA.apiPost('set_assembleia_status', { assembleia_id: asmId, status, registrar_2a_chamada: status === 'aberta' });
      ATA.toast(`Assembleia marcada como ${status.toUpperCase()}!`, 'ok');
      await loadBootstrap(true);
    } catch (err) { ATA.toast(err.message, 'bad'); }
  }

  // ── MODAIS DE ASSEMBLEIA E PAUTA ───────────────────────────────────────────
  function openAssembleiaModal(asm) {
    const cfg = st.boot.config || {};
    const dir = cfg.diretoria || {};
    const a = asm || {
      numero_ata: cfg.proximoNumeroAta || 291,
      tipo: 'ordinaria',
      titulo: `Assembleia Ordinária — Ata nº ${cfg.proximoNumeroAta || 291}`,
      data_assembleia: new Date().toISOString().slice(0, 10),
      hora_1a_chamada: '09:00',
      hora_2a_chamada: '',
      hora_encerramento: '',
      modalidade: 'hibrida',
      modo_validacao: (cfg.estatuto && cfg.estatuto.modoValidacaoPadrao) || 'cpf_nasc_pin',
      local_endereco: cfg.address || '',
      presidente_nome: dir.primeiroPresidente || '',
      presidente_cargo: dir.primeiroPresidenteCargo || 'Pastor e Presidente da Igreja',
      secretario_nome: dir.primeiroSecretario || '',
      secretario_cargo: dir.primeiroSecretarioCargo || 'primeira secretária',
      hino_abertura: '',
      oracao_abertura: '',
      oracao_encerramento: '',
      codigo_sessao_pin: String(Math.floor(100000 + Math.random() * 900000))
    };

    openModal(asm ? (a.modo_teste ? 'Editar Simulação / Teste' : `Editar Ata nº ${a.numero_ata}`) : 'Nova Assembleia', `
      <form id="frmAsmModal">
        ${!asm ? `
        <div class="f-group" style="margin-bottom:12px">
          <label class="chk-card" style="border-color:var(--warn);background:var(--warn-bg);padding:10px 12px">
            <input id="mAsmTeste" type="checkbox">
            <span><strong>🧪 Assembleia de Teste / Simulação (Treinamento)</strong> — não usa nº de Ata oficial, fica identificada como <code>[TESTE]</code> na Auditoria e pode ser excluída e limpa em 1 clique depois!</span>
          </label>
        </div>` : (a.modo_teste ? '<div class="alert warn" style="margin-bottom:12px"><i class="bi bi-cone-striped"></i><div><strong>Modo Teste / Simulação:</strong> esta assembleia não usa numeração oficial e pode ser excluída após o treinamento.</div></div>' : '')}
        <div class="f-row">
          <div class="f-group"><label>Número da Ata *</label><input id="mAsmNum" type="number" required value="${ATA.escH(a.numero_ata)}" ${a.modo_teste ? 'disabled' : ''}></div>
          <div class="f-group"><label>Tipo *</label>
            <select id="mAsmTipo">
              <option value="ordinaria" ${a.tipo === 'ordinaria' ? 'selected' : ''}>Ordinária (Art. 5º § 1º)</option>
              <option value="extraordinaria" ${a.tipo === 'extraordinaria' ? 'selected' : ''}>Extraordinária (Art. 6º — 8 dias)</option>
            </select>
          </div>
          <div class="f-group"><label>Data *</label><input id="mAsmData" type="date" required value="${ATA.escH(a.data_assembleia)}"></div>
        </div>
        <div class="f-group"><label>Título da Assembleia *</label><input id="mAsmTit" type="text" required value="${ATA.escH(a.titulo)}"></div>
        <div class="f-row">
          <div class="f-group"><label>Modalidade</label>
            <select id="mAsmMod">
              <option value="presencial" ${a.modalidade === 'presencial' ? 'selected' : ''}>Presencial (na Sede)</option>
              <option value="hibrida" ${a.modalidade === 'hibrida' ? 'selected' : ''}>Híbrida (Sede + Online)</option>
              <option value="online" ${a.modalidade === 'online' ? 'selected' : ''}>Online</option>
            </select>
          </div>
          <div class="f-group"><label>Validação dos Membros</label>
            <select id="mAsmVal">
              <option value="cpf_nasc_pin" ${a.modo_validacao !== 'otp_email' ? 'selected' : ''}>CPF + Nascimento + PIN (Zero cota Gmail)</option>
              <option value="otp_email" ${a.modo_validacao === 'otp_email' ? 'selected' : ''}>OTP por E-mail (Cota 100/dia)</option>
            </select>
          </div>
          <div class="f-group"><label>Código da Sessão (6 dígitos)</label><input id="mAsmPin" type="text" maxlength="6" value="${ATA.escH(a.codigo_sessao_pin)}"></div>
        </div>
        <div class="f-row">
          <div class="f-group"><label>1ª Chamada</label><input id="mAsmH1" type="time" value="${ATA.escH(a.hora_1a_chamada)}"></div>
          <div class="f-group"><label>2ª Chamada</label><input id="mAsmH2" type="time" value="${ATA.escH(a.hora_2a_chamada)}"></div>
          <div class="f-group"><label>Encerramento</label><input id="mAsmHf" type="time" value="${ATA.escH(a.hora_encerramento)}"></div>
        </div>
        <div class="f-row">
          <div class="f-group"><label>Presidente da Sessão</label><input id="mAsmPres" type="text" value="${ATA.escH(a.presidente_nome)}"></div>
          <div class="f-group"><label>Cargo do Presidente</label><input id="mAsmPresC" type="text" value="${ATA.escH(a.presidente_cargo)}"></div>
        </div>
        <div class="f-row">
          <div class="f-group"><label>Secretário(a) da Ata</label><input id="mAsmSec" type="text" value="${ATA.escH(a.secretario_nome)}"></div>
          <div class="f-group"><label>Cargo do Secretário(a)</label><input id="mAsmSecC" type="text" value="${ATA.escH(a.secretario_cargo)}"></div>
        </div>
        <div class="f-row">
          <div class="f-group"><label>Hino de Abertura (ex: hino 32 do HCC)</label><input id="mAsmHino" type="text" value="${ATA.escH(a.hino_abertura)}"></div>
          <div class="f-group"><label>Oração de Abertura (quem orou)</label><input id="mAsmOrAb" type="text" value="${ATA.escH(a.oracao_abertura)}"></div>
          <div class="f-group"><label>Oração de Encerramento (quem orou)</label><input id="mAsmOrEn" type="text" value="${ATA.escH(a.oracao_encerramento)}"></div>
        </div>
        <div class="f-group"><label>Endereço / Local</label><input id="mAsmEnd" type="text" value="${ATA.escH(a.local_endereco)}"></div>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px">
          <button type="button" class="btn" id="mAsmCancel">Cancelar</button>
          <button type="submit" class="btn pri"><i class="bi bi-save"></i> Salvar Assembleia</button>
        </div>
      </form>
    `);

    $('mAsmCancel').onclick = closeModal;
    if ($('mAsmTeste')) {
      const origNum = a.numero_ata;
      const origTit = a.titulo;
      $('mAsmTeste').onchange = () => {
        const on = $('mAsmTeste').checked;
        $('mAsmNum').disabled = on;
        $('mAsmNum').value = on ? 0 : origNum;
        if (on && $('mAsmTit').value === origTit) $('mAsmTit').value = 'Simulação / Treinamento da Secretaria (TESTE)';
        else if (!on && $('mAsmTit').value.includes('Simulação / Treinamento')) $('mAsmTit').value = origTit;
      };
    }
    $('frmAsmModal').onsubmit = async e => {
      e.preventDefault();
      try {
        const isTeste = Boolean(a.modo_teste || ($('mAsmTeste') && $('mAsmTeste').checked));
        const res = await ATA.apiPost('save_assembleia', {
          id: a.id || '',
          modo_teste: isTeste,
          numero_ata: isTeste ? 0 : Number($('mAsmNum').value),
          tipo: $('mAsmTipo').value,
          titulo: $('mAsmTit').value.trim(),
          data_assembleia: $('mAsmData').value,
          modalidade: $('mAsmMod').value,
          modo_validacao: $('mAsmVal').value,
          codigo_sessao_pin: ATA.onlyDigits($('mAsmPin').value).slice(0, 6) || '123456',
          hora_1a_chamada: $('mAsmH1').value,
          hora_2a_chamada: $('mAsmH2').value,
          hora_encerramento: $('mAsmHf').value,
          presidente_nome: $('mAsmPres').value.trim(),
          presidente_cargo: $('mAsmPresC').value.trim(),
          secretario_nome: $('mAsmSec').value.trim(),
          secretario_cargo: $('mAsmSecC').value.trim(),
          hino_abertura: $('mAsmHino').value.trim(),
          oracao_abertura: $('mAsmOrAb').value.trim(),
          oracao_encerramento: $('mAsmOrEn').value.trim(),
          local_endereco: $('mAsmEnd').value.trim()
        });
        st.selectedAsmId = res.assembleia.id;
        closeModal();
        ATA.toast('Assembleia salva com sucesso!', 'ok');
        await loadBootstrap(true);
      } catch (err) { ATA.toast(err.message, 'bad'); }
    };
  }

  function openPautaModal(pauta, isCloneNew) {
    const asm = getSelectedAsm();
    if (!asm) return ATA.toast('Selecione ou crie uma assembleia primeiro.', 'warn');
    const pautasAsm = (st.boot.pautas || []).filter(x => x.assembleia_id === asm.id);
    const p = pauta || {
      ordem: pautasAsm.length + 1,
      categoria: 'deliberativo',
      titulo: '',
      descricao: '',
      tipo_voto: 'aberto',
      regra_aprovacao: 'maioria_simples',
      somente_maiores_18: false,
      opcoes_json: JSON.stringify(['Aprovar', 'Rejeitar', 'Abster-se']),
      dados_estruturados_json: '{}'
    };
    const isEdit = Boolean(pauta && pauta.id && !isCloneNew);
    const opcoesTxt = (() => { try { return JSON.parse(p.opcoes_json || '[]').join('\n'); } catch (_) { return 'Aprovar\nRejeitar\nAbster-se'; } })();
    const dEst = (() => { try { return JSON.parse(p.dados_estruturados_json || '{}'); } catch (_) { return {}; } })();
    const dir = (st.boot.config && st.boot.config.diretoria) || {};

    openModal(isEdit ? `Editar Pauta #${p.ordem}` : 'Nova Pauta da Ordem do Dia', `
      <form id="frmPautaModal">
        <div class="f-row">
          <div class="f-group"><label>Ordem *</label><input id="mpOrdem" type="number" min="1" required value="${ATA.escH(p.ordem)}"></div>
          <div class="f-group"><label>Categoria</label>
            <select id="mpCat">
              <option value="ata_anterior" ${p.categoria === 'ata_anterior' ? 'selected' : ''}>Ata Anterior</option>
              <option value="financeiro" ${p.categoria === 'financeiro' ? 'selected' : ''}>Relatório Financeiro (Importar PDF / Extenso)</option>
              <option value="movimentacao_membros" ${p.categoria === 'movimentacao_membros' ? 'selected' : ''}>Movimentação de Membros</option>
              <option value="deliberativo" ${p.categoria === 'deliberativo' ? 'selected' : ''}>Assunto Deliberativo</option>
              <option value="eleicao" ${p.categoria === 'eleicao' ? 'selected' : ''}>Eleição / Posse</option>
              <option value="informativo" ${p.categoria === 'informativo' ? 'selected' : ''}>Informativo / Aviso</option>
            </select>
          </div>
          <div class="f-group"><label>Tipo de Voto</label>
            <select id="mpTipo">
              <option value="aberto" ${p.tipo_voto === 'aberto' ? 'selected' : ''}>Voto Aberto</option>
              <option value="secreto" ${p.tipo_voto === 'secreto' ? 'selected' : ''}>Voto Secreto (Sigilo Absoluto)</option>
              <option value="informativo" ${p.tipo_voto === 'informativo' ? 'selected' : ''}>Informativo (sem votação)</option>
            </select>
          </div>
        </div>
        <div class="f-group"><label>Título da Pauta *</label><input id="mpTit" type="text" required value="${ATA.escH(p.titulo)}" placeholder="Ex: Relatório financeiro do mês de novembro de 2026"></div>
        <div class="f-group"><label>Descrição / Texto Base para a Ata</label><textarea id="mpDesc" rows="2">${ATA.escH(p.descricao)}</textarea></div>

        <!-- Bloco estruturado para Relatório Financeiro + Importador 1-Clique do PDF da Tesouraria -->
        <div id="boxFinFields" style="display:${p.categoria === 'financeiro' ? 'block' : 'none'};background:var(--bg-subtle);border:1.5px solid var(--borda);border-radius:12px;padding:12px;margin-bottom:12px">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:8px">
            <strong style="font-size:12.5px;color:var(--brand)"><i class="bi bi-file-earmark-spreadsheet"></i> Relatório Financeiro (valores por extenso automáticos)</strong>
            <label class="btn ok sm" style="cursor:pointer;margin:0"><i class="bi bi-file-earmark-pdf-fill"></i> Importar PDF da Tesouraria<input id="finPdfFile" type="file" accept=".pdf,image/*" style="display:none"></label>
          </div>
          <div id="finImportStatus" style="display:none;margin-bottom:8px"></div>
          <div class="f-row">
            <div class="f-group"><label>Entradas (R$)</label><input id="finEnt" type="number" step="0.01" value="${dEst.entradas ?? ''}"></div>
            <div class="f-group"><label>Saldo Anterior (R$)</label><input id="finSalAnt" type="number" step="0.01" value="${dEst.saldoAnterior ?? ''}"></div>
            <div class="f-group"><label>Saídas do Mês (R$)</label><input id="finSai" type="number" step="0.01" value="${dEst.saidas ?? ''}"></div>
          </div>
          <div class="f-group" style="margin-bottom:6px"><label>Lido por (Tesoureiro/a)</label><input id="finPor" type="text" value="${ATA.escH(dEst.apresentadoPor || (`primeira tesoureira da igreja, ${dir.primeiroTesoureiro || ''}`))}"></div>
          <div id="finPreviewExt" style="font-size:11.5px;color:var(--txt2)"></div>
        </div>

        <!-- Rito Parlamentar Batista (Proponente, Apoiamento, Notas da Discussão, Sobre a Mesa) -->
        <div style="background:var(--bg-subtle);border:1px solid var(--borda);border-radius:12px;padding:11px 12px;margin-bottom:12px">
          <strong style="font-size:12px;color:var(--brand)"><i class="bi bi-chat-left-quote"></i> Rito Parlamentar Batista (opcional — entra automático na Ata):</strong>
          <div class="f-row" style="margin-top:8px">
            <div class="f-group"><label>Proponente (quem propôs)</label><input id="mpProp" type="text" value="${ATA.escH(dEst.proponente || '')}" placeholder="Ex: Diretoria, Pr. Edson ou nome do membro"></div>
            <div class="f-group"><label>Apoiamento (falado em plenário)</label><input id="mpApoio" type="text" value="${ATA.escH(dEst.apoiamento || '')}" placeholder="Ex: apoiado em plenário"></div>
          </div>
          <div class="f-group"><label>Anotações da Discussão / Esclarecimentos (para a Ata)</label><textarea id="mpNotas" rows="2" placeholder="Ex: O presidente explicou o parcelamento em 3 vezes sem juros...">${ATA.escH(dEst.notas_discussao || '')}</textarea></div>
          <div class="f-row">
            <div class="f-group" style="margin:0"><label>Proposta Substitutiva de (opcional)</label><input id="mpSubstDe" type="text" value="${ATA.escH(dEst.substitutiva_de || '')}" placeholder="Ex: item 2.4"></div>
            <div class="f-group" style="margin:0;justify-content:flex-end"><label class="chk-card"><input id="mpSobreMesa" type="checkbox" ${dEst.sobre_a_mesa ? 'checked' : ''}> Deixar sobre a mesa (adiar p/ próxima assembleia)</label></div>
          </div>
        </div>

        <div class="f-row">
          <div class="f-group"><label>Regra de Aprovação (Estatuto)</label>
            <select id="mpRegra">
              <option value="maioria_simples" ${p.regra_aprovacao === 'maioria_simples' ? 'selected' : ''}>Maioria Simples</option>
              <option value="maioria_absoluta" ${p.regra_aprovacao === 'maioria_absoluta' ? 'selected' : ''}>Maioria Absoluta (Art. 5º § 5º / Art. 9º)</option>
              <option value="dois_tercos" ${p.regra_aprovacao === 'dois_tercos' ? 'selected' : ''}>Dois Terços — 2/3 (Art. 27/28)</option>
              <option value="aclamacao" ${p.regra_aprovacao === 'aclamacao' ? 'selected' : ''}>Aclamação</option>
            </select>
          </div>
          <div class="f-group" style="justify-content:flex-end">
            <label class="chk-card"><input id="mpMaior18" type="checkbox" ${p.somente_maiores_18 ? 'checked' : ''}> Restringir a maiores de 18 anos (Art. 10 Estatuto)</label>
          </div>
        </div>
        <div class="f-group"><label>Opções de Voto (1 opção por linha)</label><textarea id="mpOpcoes" rows="3">${ATA.escH(opcoesTxt)}</textarea></div>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px">
          <button type="button" class="btn" id="mpCancel">Cancelar</button>
          <button type="submit" class="btn pri"><i class="bi bi-save"></i> Salvar Pauta</button>
        </div>
      </form>
    `);

    const updateFinPrev = () => {
      const ent = Number($('finEnt').value) || 0;
      const salAnt = Number($('finSalAnt').value) || 0;
      const sai = Number($('finSai').value) || 0;
      const totEnt = +(ent + salAnt).toFixed(2);
      const salTransp = +(totEnt - sai).toFixed(2);
      $('finPreviewExt').innerHTML = `Total das entradas: <strong>${ATA.fmtMoneyBR(totEnt)}</strong> (${ATA.valorPorExtenso(totEnt)}) · Saldo a transportar: <strong>${ATA.fmtMoneyBR(salTransp)}</strong> (${ATA.valorPorExtenso(salTransp)})`;
    };
    ['finEnt', 'finSalAnt', 'finSai'].forEach(id => $(id).addEventListener('input', updateFinPrev));
    updateFinPrev();
    $('mpCat').onchange = () => { $('boxFinFields').style.display = $('mpCat').value === 'financeiro' ? 'block' : 'none'; };

    // Importador 1-Clique do PDF da Tesouraria (zero tokens IA + prova real matemática)
    if ($('finPdfFile')) {
      $('finPdfFile').onchange = async e => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const stBox = $('finImportStatus');
        stBox.style.display = 'flex';
        stBox.className = 'alert info';
        stBox.innerHTML = '<i class="bi bi-hourglass-split"></i><div>Lendo totais consolidados do relatório da Tesouraria...</div>';
        try {
          const res = await window.ATAFinanceiro.importTreasuryFile(file);
          const d = res.dados;
          $('finEnt').value = d.entradas.toFixed(2);
          $('finSalAnt').value = d.saldoAnterior.toFixed(2);
          $('finSai').value = d.saidas.toFixed(2);
          if (d.mesReferencia && (!$('mpTit').value.trim() || /^Relatório financeiro/i.test($('mpTit').value.trim()))) {
            $('mpTit').value = `Relatório financeiro do mês de ${d.mesReferencia}`;
          }
          updateFinPrev();
          if (d.conferenciaOk === true) {
            stBox.className = 'alert ok';
            stBox.innerHTML = `<i class="bi bi-check-circle-fill"></i><div><strong>✓ Conferência Matemática 100% OK</strong> (${ATA.escH(res.engine)}) — Saldo a transportar validado: <strong>${ATA.fmtMoneyBR(d.saldoTransportar)}</strong>.</div>`;
          } else if (d.conferenciaOk === false) {
            stBox.className = 'alert warn';
            stBox.innerHTML = `<i class="bi bi-exclamation-triangle-fill"></i><div>Valores importados (${ATA.escH(res.engine)}), mas o saldo calculado (${ATA.fmtMoneyBR(d.saldoCalculado)}) difere do saldo no PDF (${ATA.fmtMoneyBR(d.saldoTransportar)}). Confira antes de salvar.</div>`;
          } else {
            stBox.className = 'alert ok';
            stBox.innerHTML = `<i class="bi bi-check-circle-fill"></i><div>Valores extraídos com sucesso (${ATA.escH(res.engine)}). Confira abaixo antes de salvar.</div>`;
          }
          ATA.toast('Relatório da Tesouraria importado!', 'ok');
        } catch (err) {
          stBox.className = 'alert bad';
          stBox.innerHTML = `<i class="bi bi-x-circle-fill"></i><div>${ATA.escH(err.message)}</div>`;
        } finally {
          e.target.value = '';
        }
      };
    }

    $('mpCancel').onclick = closeModal;

    $('frmPautaModal').onsubmit = async e => {
      e.preventDefault();
      let dadosEst = Object.assign({}, dEst, {
        proponente: $('mpProp').value.trim(),
        apoiamento: $('mpApoio').value.trim(),
        notas_discussao: $('mpNotas').value.trim(),
        substitutiva_de: $('mpSubstDe').value.trim(),
        sobre_a_mesa: $('mpSobreMesa').checked
      });
      if ($('mpCat').value === 'financeiro') {
        const ent = Number($('finEnt').value) || 0;
        const salAnt = Number($('finSalAnt').value) || 0;
        const sai = Number($('finSai').value) || 0;
        const totEnt = +(ent + salAnt).toFixed(2);
        const salTransp = +(totEnt - sai).toFixed(2);
        Object.assign(dadosEst, { entradas: ent, saldoAnterior: salAnt, totalEntradas: totEnt, saidas: sai, saldoTransportar: salTransp, apresentadoPor: $('finPor').value.trim() });
      }
      const opcoes = $('mpOpcoes').value.split('\n').map(s => s.trim()).filter(Boolean);
      try {
        await ATA.apiPost('save_pauta', {
          id: isEdit ? p.id : '',
          assembleia_id: asm.id,
          ordem: Number($('mpOrdem').value) || 1,
          categoria: $('mpCat').value,
          titulo: $('mpTit').value.trim(),
          descricao: $('mpDesc').value.trim(),
          dados_estruturados: dadosEst,
          tipo_voto: $('mpTipo').value,
          regra_aprovacao: $('mpRegra').value,
          somente_maiores_18: $('mpMaior18').checked,
          opcoes
        });
        closeModal();
        ATA.toast('Pauta salva!', 'ok');
        await loadBootstrap(true);
      } catch (err) { ATA.toast(err.message, 'bad'); }
    };
  }

  // ── ABA 2: MODO MESÁRIO ────────────────────────────────────────────────────
  function renderMesarioTab() {
    const asm = getSelectedAsm();
    const presencas = asm ? (st.boot.presencas || []).filter(p => p.assembleia_id === asm.id) : [];
    const presSet = new Set(presencas.map(p => p.membro_id));
    $('txtCountPresMes').textContent = String(presencas.length);

    $('tbodyPresencas').innerHTML = presencas.length
      ? presencas.slice().reverse().map(p => `
        <tr>
          <td><strong>${ATA.escH(p.membro_nome)}</strong><div style="font-size:11px;color:var(--mut)">${ATA.escH(p.cpf_mascarado)}</div></td>
          <td style="font-size:11.5px">${ATA.escH(String(p.timestamp_brasilia || '').replace('T', ' ').slice(0, 19))}</td>
          <td><span class="badge ${p.metodo_validacao === 'mesario' ? 'warn' : 'ok'}">${p.metodo_validacao === 'mesario' ? `Mesário (${ATA.escH(p.mesario_nome)})` : 'App Membro'}</span></td>
        </tr>
      `).join('')
      : '<tr><td colspan="3" style="text-align:center;color:var(--mut)">Nenhuma presença registrada ainda.</td></tr>';

    const q = ($('inpBuscaMesario').value || '').toLowerCase().trim();
    const ativos = (st.boot.membros || []).filter(m => m.status_ativo !== false);
    const filtrados = ativos.filter(m => !q || m.nome_completo.toLowerCase().includes(q) || String(m.cpf).includes(ATA.onlyDigits(q) || q));
    const pautasAbertas = asm ? (st.boot.pautas || []).filter(p => p.assembleia_id === asm.id && p.status === 'aberta' && p.tipo_voto !== 'informativo') : [];

    $('listaMesarioBusca').innerHTML = filtrados.slice(0, 40).map(m => {
      const jaPres = presSet.has(m.id);
      const idade = ATA.calcAge(m.data_nascimento);
      return `
        <div style="border:1px solid var(--borda);border-radius:11px;padding:10px 12px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;background:var(--bg-subtle)">
          <div>
            <strong>${ATA.escH(m.nome_completo)}</strong>
            <div style="font-size:11.5px;color:var(--mut)">CPF ${ATA.maskCPF(m.cpf)}${idade !== null ? ` · ${idade} anos` : ''}</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            ${jaPres
              ? '<span class="badge ok"><i class="bi bi-check2"></i> Presente</span>'
              : `<button class="btn ok sm" data-mes-pres="${ATA.escH(m.id)}" ${!asm || asm.status !== 'aberta' ? 'disabled' : ''}><i class="bi bi-person-check"></i> Presença</button>`}
            ${pautasAbertas.length
              ? `<button class="btn pri sm" data-mes-voto="${ATA.escH(m.id)}"><i class="bi bi-ui-checks"></i> Voto Assistido</button>`
              : ''}
          </div>
        </div>
      `;
    }).join('') || '<div style="color:var(--mut);text-align:center;padding:16px">Nenhum membro encontrado.</div>';

    $('listaMesarioBusca').querySelectorAll('[data-mes-pres]').forEach(btn => {
      btn.onclick = async () => {
        try {
          await ATA.apiPost('mesario_presenca', { assembleia_id: asm.id, membro_id: btn.dataset.mesPres });
          ATA.toast('Presença registrada via Modo Mesário!', 'ok');
          await loadBootstrap(true);
        } catch (err) { ATA.toast(err.message, 'bad'); }
      };
    });

    $('listaMesarioBusca').querySelectorAll('[data-mes-voto]').forEach(btn => {
      btn.onclick = () => {
        const m = ativos.find(x => x.id === btn.dataset.mesVoto);
        openMesarioVotoModal(asm, m, pautasAbertas);
      };
    });
  }

  function openMesarioVotoModal(asm, membro, pautasAbertas) {
    openModal(`Voto Assistido — ${membro.nome_completo}`, `
      <div class="alert warn" style="margin-bottom:12px">
        <i class="bi bi-shield-lock-fill"></i>
        <div>Confirme verbalmente a escolha com o membro. Em pautas de <strong>Voto Secreto</strong>, o sistema não grava o nome nem o CPF junto ao voto.</div>
      </div>
      <div class="f-group">
        <label>Pauta Aberta</label>
        <select id="mvPautaSel">${pautasAbertas.map(p => `<option value="${ATA.escH(p.id)}">${p.ordem}. ${ATA.escH(p.titulo)} (${p.tipo_voto})</option>`).join('')}</select>
      </div>
      <div id="mvOpcoesWrap" style="display:flex;flex-direction:column;gap:8px;margin-top:10px"></div>
    `);

    const renderOpts = () => {
      const p = pautasAbertas.find(x => x.id === $('mvPautaSel').value);
      const ops = (() => { try { return JSON.parse(p.opcoes_json || '[]'); } catch (_) { return []; } })();
      $('mvOpcoesWrap').innerHTML = ops.map(op => `
        <button type="button" class="btn block" data-mv-op="${ATA.escH(op)}" style="justify-content:flex-start;padding:12px 14px">${ATA.escH(op)}</button>
      `).join('');
      $('mvOpcoesWrap').querySelectorAll('[data-mv-op]').forEach(b => {
        b.onclick = async () => {
          if (!confirm(`Confirmar voto de ${membro.nome_completo} em "${b.dataset.mvOp}"?`)) return;
          try {
            const res = await ATA.apiPost('mesario_voto', {
              assembleia_id: asm.id,
              pauta_id: p.id,
              membro_id: membro.id,
              opcao_escolhida: b.dataset.mvOp
            });
            closeModal();
            ATA.toast(`Voto assistido computado! Recibo: ${res.recibo_token}`, 'ok', 5000);
            await loadBootstrap(true);
          } catch (err) { ATA.toast(err.message, 'bad'); }
        };
      });
    };
    $('mvPautaSel').onchange = renderOpts;
    renderOpts();
  }

  // ── ABA 3: ROL DE MEMBROS ──────────────────────────────────────────────────
  function renderMembrosTab() {
    const q = ($('inpBuscaMembro').value || '').toLowerCase().trim();
    const list = (st.boot.membros || []).filter(m => !q || m.nome_completo.toLowerCase().includes(q) || String(m.cpf).includes(ATA.onlyDigits(q) || q));
    $('tbodyMembros').innerHTML = list.map(m => {
      const idade = ATA.calcAge(m.data_nascimento);
      return `
        <tr>
          <td><strong>${ATA.escH(m.nome_completo)}</strong><div style="font-size:11px;color:var(--mut)">${ATA.escH(m.email || m.telefone_whatsapp || '')}</div></td>
          <td>${ATA.maskCPF(m.cpf)}</td>
          <td>${ATA.fmtDateBR(m.data_nascimento) || '—'}${idade !== null ? ` <span class="badge ${idade >= 18 ? 'mut' : 'warn'}">${idade}a</span>` : ''}</td>
          <td>${ATA.escH(m.cargo_igreja || 'Membro')}</td>
          <td><span class="badge ${m.status_ativo !== false ? 'ok' : 'bad'}">${m.status_ativo !== false ? 'Ativo' : 'Inativo'}</span></td>
          <td style="white-space:nowrap">
            <button class="btn sm" data-medit="${ATA.escH(m.id)}" title="Editar"><i class="bi bi-pencil"></i></button>
            <button class="btn danger sm" data-mdel="${ATA.escH(m.id)}" title="Excluir cadastro (apenas erros sem histórico em atas)"><i class="bi bi-trash"></i></button>
          </td>
        </tr>
      `;
    }).join('') || '<tr><td colspan="6" style="text-align:center;color:var(--mut)">Nenhum membro encontrado.</td></tr>';

    $('tbodyMembros').querySelectorAll('[data-medit]').forEach(btn => {
      btn.onclick = () => openMembroModal((st.boot.membros || []).find(x => x.id === btn.dataset.medit));
    });
    $('tbodyMembros').querySelectorAll('[data-mdel]').forEach(btn => {
      btn.onclick = async () => {
        const m = (st.boot.membros || []).find(x => x.id === btn.dataset.mdel);
        if (!m || !confirm(`Excluir o cadastro de "${m.nome_completo}"?\n\n(Obs.: se o irmão saiu/transferiu e já participou de atas, prefira Editar → desmarcar "Membro Ativo" para preservar o histórico.)`)) return;
        try {
          await ATA.apiPost('delete_membro', { id: m.id });
          ATA.toast('Cadastro excluído!', 'ok');
          await loadBootstrap(true);
        } catch (err) { ATA.toast(err.message, 'bad', 6000); }
      };
    });
  }

  function openMembroModal(membro) {
    const m = membro || { nome_completo: '', cpf: '', data_nascimento: '', telefone_whatsapp: '', email: '', cargo_igreja: 'Membro', status_ativo: true };
    openModal(membro ? 'Editar Membro' : 'Novo Membro', `
      <form id="frmMemModal">
        <div class="f-group"><label>Nome Completo *</label><input id="mmNome" type="text" required value="${ATA.escH(m.nome_completo)}"></div>
        <div class="f-row">
          <div class="f-group"><label>CPF *</label><input id="mmCpf" type="text" maxlength="14" required value="${ATA.formatCPF(m.cpf)}"></div>
          <div class="f-group"><label>Data de Nascimento *</label><input id="mmNasc" type="date" value="${ATA.escH(m.data_nascimento)}"></div>
        </div>
        <div class="f-row">
          <div class="f-group"><label>WhatsApp</label><input id="mmZap" type="text" value="${ATA.escH(m.telefone_whatsapp)}"></div>
          <div class="f-group"><label>E-mail (p/ OTP opcional)</label><input id="mmEmail" type="email" value="${ATA.escH(m.email)}"></div>
        </div>
        <div class="f-row">
          <div class="f-group"><label>Cargo / Função na Igreja</label><input id="mmCargo" type="text" value="${ATA.escH(m.cargo_igreja || 'Membro')}"></div>
          <div class="f-group" style="justify-content:flex-end"><label class="chk-card"><input id="mmAtivo" type="checkbox" ${m.status_ativo !== false ? 'checked' : ''}> Membro Ativo no Rol</label></div>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px">
          <button type="button" class="btn" id="mmCancel">Cancelar</button>
          <button type="submit" class="btn pri"><i class="bi bi-save"></i> Salvar Membro</button>
        </div>
      </form>
    `);
    $('mmCpf').oninput = e => { e.target.value = ATA.formatCPF(e.target.value); };
    $('mmCancel').onclick = closeModal;
    $('frmMemModal').onsubmit = async e => {
      e.preventDefault();
      const cpf = ATA.onlyDigits($('mmCpf').value);
      if (!ATA.validateCPF(cpf)) return ATA.toast('CPF inválido. Confira os 11 dígitos.', 'bad');
      try {
        await ATA.apiPost('save_membro', {
          id: m.id || '',
          nome_completo: $('mmNome').value.trim(),
          cpf,
          data_nascimento: $('mmNasc').value,
          telefone_whatsapp: $('mmZap').value,
          email: $('mmEmail').value.trim(),
          cargo_igreja: $('mmCargo').value.trim(),
          status_ativo: $('mmAtivo').checked
        });
        closeModal();
        ATA.toast('Membro salvo!', 'ok');
        await loadBootstrap(true);
      } catch (err) { ATA.toast(err.message, 'bad'); }
    };
  }

  function openImportMembrosModal() {
    openModal('Importar Membros em Lote (CSV / Planilha)', `
      <p style="margin:0 0 10px;font-size:12.5px;color:var(--txt2)">
        Cole abaixo uma linha por membro no formato separado por ponto e vírgula (<code>;</code>) ou vírgula:<br>
        <code>Nome Completo; CPF; Data Nascimento (AAAA-MM-DD ou DD/MM/AAAA); WhatsApp; E-mail; Cargo</code>
      </p>
      <textarea id="txtCsvMembros" rows="9" style="width:100%;font-family:monospace;font-size:12px;padding:10px;border-radius:10px;border:1.5px solid var(--borda)" placeholder="João da Silva; 111.444.777-35; 15/03/1980; 11999990000; joao@email.com; Diácono"></textarea>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px">
        <button type="button" class="btn" id="impCancel">Cancelar</button>
        <button type="button" class="btn pri" id="impGo"><i class="bi bi-upload"></i> Importar Agora</button>
      </div>
    `);
    $('impCancel').onclick = closeModal;
    $('impGo').onclick = async () => {
      const lines = $('txtCsvMembros').value.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      const membros = lines.map(l => {
        const p = l.split(/[;\t,]/).map(s => s.trim());
        let dt = p[2] || '';
        const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(dt);
        if (br) dt = `${br[3]}-${br[2]}-${br[1]}`;
        return { nome_completo: p[0], cpf: p[1], data_nascimento: dt, telefone_whatsapp: p[3] || '', email: p[4] || '', cargo_igreja: p[5] || 'Membro' };
      });
      try {
        const res = await ATA.apiPost('import_membros', { membros });
        closeModal();
        ATA.toast(`Importação concluída: ${res.inseridos} novo(s), ${res.atualizados} atualizado(s), ${res.ignorados} ignorado(s).`, 'ok', 5000);
        await loadBootstrap(true);
      } catch (err) { ATA.toast(err.message, 'bad'); }
    };
  }

  // ── ABA 4: ATA & PDF SHA-256 ───────────────────────────────────────────────
  function renderAtaTab() {
    const asm = getSelectedAsm();
    const box = $('boxStatusPdf');
    if (!asm) {
      box.innerHTML = `<div class="alert warn"><i class="bi bi-exclamation-triangle-fill" style="font-size:18px"></i><div style="flex:1"><strong>Nenhuma assembleia criada ainda.</strong> Para gerar o rascunho da Ata e o PDF com SHA-256, crie primeiro uma assembleia na aba <strong>Assembleia &amp; Pautas</strong> (ou clique no botão ao lado).</div><button type="button" class="btn pri sm" id="btnCriarAsmDaAta"><i class="bi bi-plus-lg"></i> Nova Assembleia</button></div>`;
      if ($('btnCriarAsmDaAta')) $('btnCriarAsmDaAta').onclick = () => openAssembleiaModal(null);
      $('txtAtaEditor').value = '';
      $('boxPreviewAta').innerHTML = '<div style="text-align:center;color:#64748B;padding:24px">Crie uma assembleia primeiro para visualizar o documento oficial da Ata.</div>';
      return;
    }
    if (!$('txtAtaEditor').value || $('txtAtaEditor').dataset.asmId !== asm.id) {
      $('txtAtaEditor').value = asm.ata_texto_final || '';
      $('txtAtaEditor').dataset.asmId = asm.id;
    }
    const travada = Boolean(asm.ata_travada);
    const boxTrav = $('boxAtaTravada');
    if (boxTrav) {
      if (travada) {
        boxTrav.style.display = 'block';
        boxTrav.innerHTML = `<div class="alert ok" style="align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px">
          <div style="display:flex;align-items:center;gap:10px"><i class="bi bi-lock-fill" style="font-size:20px"></i>
            <div><strong>Ata nº ${asm.numero_ata} Aprovada, Assinada e TRAVADA!</strong><div style="font-size:12px">Protegida contra edições ou sobrescritas acidentais${asm.ata_aprovada_em ? ' desde ' + ATA.escH(String(asm.ata_aprovada_em).replace('T', ' ').slice(0, 16)) : ''}.</div></div>
          </div>
          ${hasPerm('gerir_config') ? '<button type="button" class="btn sm" id="btnDestravarAta"><i class="bi bi-unlock"></i> Destravar (Auditoria)</button>' : ''}
        </div>`;
        if ($('btnDestravarAta')) {
          $('btnDestravarAta').onclick = async () => {
            const motivo = prompt('Informe o motivo excepcional para destravar esta Ata assinada (ficará registrado no Log de Auditoria):');
            if (!motivo || motivo.trim().length < 5) return ATA.toast('Destravamento cancelado (motivo obrigatório).', 'warn');
            try {
              await ATA.apiPost('destravar_ata', { assembleia_id: asm.id, motivo: motivo.trim() });
              ATA.toast('Ata destravada com registro em Auditoria.', 'warn');
              await loadBootstrap(true);
              renderAtaTab();
            } catch (err) { ATA.toast(err.message, 'bad'); }
          };
        }
      } else {
        boxTrav.style.display = 'none';
        boxTrav.innerHTML = '';
      }
    }
    ['txtAtaEditor', 'btnGerarRascunho', 'btnRevisarIa', 'btnSalvarTextoAta', 'btnEmitirPdf'].forEach(id => {
      if ($(id)) $(id).disabled = travada;
    });

    if (asm.hash_conteudo_sha256) {
      box.innerHTML = `<div class="alert ok"><i class="bi bi-shield-check" style="font-size:18px"></i><div style="word-break:break-all"><strong>Ata nº ${asm.numero_ata} (${ATA.escH(asm.titulo)}) · Hash SHA-256:</strong> <code>${ATA.escH(asm.hash_conteudo_sha256)}</code>${asm.pdf_url ? `<br><a href="${ATA.escH(asm.pdf_url)}" target="_blank" rel="noopener" style="font-weight:700">Abrir PDF Oficial no Google Drive</a>` : ' (Simulador Local: use o botão Imprimir / Salvar PDF abaixo)'}</div></div>`;
    } else {
      box.innerHTML = `<div class="alert info"><i class="bi bi-info-circle"></i><div>Editando <strong>Ata nº ${asm.numero_ata} — ${ATA.escH(asm.titulo)}</strong>. Clique em <strong>Gerar Rascunho Padrão IBJP</strong>, revise com calma em casa, publique para Apreciação Prévia e, após aprovada, clique em <strong>Emitir PDF com SHA-256</strong>.</div></div>`;
    }
    renderAssinaturaGovCard(asm);
    renderApreciacaoAdmin(asm);
    renderAtaPreview();
  }

  function renderAssinaturaGovCard(asm) {
    if (!asm || !$('bdgStatusAssinatura')) return;
    const stAss = asm.ata_status_assinatura || (asm.pdf_url ? 'pdf_emitido' : '');
    const mapLbl = {
      '': ['Aguardando PDF', 'mut'],
      pdf_emitido: ['PDF Emitido · Falta assinar', 'info'],
      assinada_secretaria: ['1/2 Assinada pela Secretária', 'warn'],
      assinada_final: ['2/2 Final Assinada & Travada ✓', 'ok'],
      registrada_cartorio: ['Registrada em Cartório RCPJ ✓', 'ok']
    };
    const [txt, cls] = mapLbl[stAss] || ['Aguardando PDF', 'mut'];
    $('bdgStatusAssinatura').className = `badge ${cls}`;
    $('bdgStatusAssinatura').textContent = txt;

    if ($('btnEnviarPastorZap')) {
      $('btnEnviarPastorZap').style.display = asm.pdf_assinado_sec_url ? 'inline-flex' : 'none';
    }
    if ($('txtPdfSecStatus')) {
      $('txtPdfSecStatus').innerHTML = asm.pdf_assinado_sec_url
        ? `<i class="bi bi-check-circle-fill" style="color:var(--ok)"></i> Salvo no Drive: <a href="${ATA.escH(asm.pdf_assinado_sec_url)}" target="_blank" rel="noopener">Abrir PDF (Secretária)</a>`
        : 'Renomeia automaticamente para <code>ATA_' + asm.numero_ata + '_1_ASSINADA_SECRETARIA.pdf</code>.';
    }
    if ($('txtPdfFinalStatus')) {
      $('txtPdfFinalStatus').innerHTML = asm.pdf_assinado_final_url
        ? `<i class="bi bi-lock-fill"></i> <strong>Arquivado &amp; Travado:</strong> <a href="${ATA.escH(asm.pdf_assinado_final_url)}" target="_blank" rel="noopener">Abrir PDF Final Assinado</a>`
        : 'Renomeia para <code>ATA_' + asm.numero_ata + '_2_FINAL_ASSINADA_GOVBR.pdf</code> + envia backup automático.';
    }
    if ($('txtPdfCartStatus')) {
      $('txtPdfCartStatus').innerHTML = asm.pdf_cartorio_url
        ? `<i class="bi bi-award-fill" style="color:var(--ok)"></i> <a href="${ATA.escH(asm.pdf_cartorio_url)}" target="_blank" rel="noopener">Abrir Certidão Cartório</a>`
        : 'Salvo em <code>03_Registradas_Cartorio</code>.';
    }
  }

  function renderApreciacaoAdmin(asm) {
    if (!asm || !$('tbodyApreciacoes')) return;
    $('inpAprPrazo').value = asm.apreciacao_prazo || 'até sábado às 21h';
    if (!$('inpAprResumo').value || $('inpAprResumo').dataset.asmId !== asm.id) {
      const pautasAsm = (st.boot.pautas || []).filter(p => p.assembleia_id === asm.id).sort((a, b) => Number(a.ordem || 0) - Number(b.ordem || 0));
      $('inpAprResumo').value = asm.apreciacao_resumo || pautasAsm.slice(0, 5).map(p => `• ${p.titulo}`).join('\n');
      $('inpAprResumo').dataset.asmId = asm.id;
    }
    if ($('lnkVerApr')) $('lnkVerApr').href = `../?apreciar=${encodeURIComponent(asm.numero_ata)}`;

    const aprs = (st.boot.apreciacoes || []).filter(x => x.assembleia_id === asm.id);
    const conc = aprs.filter(x => x.tipo === 'concordancia');
    const pars = aprs.filter(x => x.tipo === 'parecer');
    $('bdgAprConcAdm').textContent = `${conc.length} leitura(s) confirmada(s)`;
    $('bdgAprParAdm').textContent = `${pars.length} parecer(es)`;

    $('tbodyApreciacoes').innerHTML = aprs.length ? aprs.slice().reverse().map(x => `
      <tr>
        <td><strong>${ATA.escH(x.membro_nome)}</strong><div style="font-size:11px;color:var(--mut)">${ATA.escH(String(x.timestamp_brasilia || '').replace('T', ' ').slice(0, 16))}</div></td>
        <td><span class="badge ${x.tipo === 'parecer' ? 'warn' : 'ok'}">${x.tipo === 'parecer' ? 'Sugestão / Parecer' : 'Li e concordo'}</span></td>
        <td style="font-size:12px">${ATA.escH(x.comentario || '—')}</td>
        <td><span class="badge ${x.status === 'atendido' || x.status === 'registrado' ? 'ok' : (x.status === 'pendente' ? 'warn' : 'mut')}">${ATA.escH(x.status)}</span></td>
        <td>${x.tipo === 'parecer' && x.status === 'pendente' ? `<button class="btn ok sm" data-par-ok="${ATA.escH(x.id)}"><i class="bi bi-check2"></i> Atendido</button>` : '—'}</td>
      </tr>
    `).join('') : '<tr><td colspan="5" style="text-align:center;color:var(--mut)">Nenhuma leitura ou parecer registrado ainda. Clique em "Publicar para Apreciação" e envie o link no WhatsApp!</td></tr>';

    $('tbodyApreciacoes').querySelectorAll('[data-par-ok]').forEach(b => {
      b.onclick = async () => {
        try {
          await ATA.apiPost('atualizar_parecer', { id: b.dataset.parOk, status: 'atendido' });
          ATA.toast('Parecer marcado como atendido!', 'ok');
          await loadBootstrap(true);
          renderAtaTab();
        } catch (err) { ATA.toast(err.message, 'bad'); }
      };
    });
  }

  function renderAtaPreview() {
    const asm = getSelectedAsm();
    const cfg = (st.boot && st.boot.config) || {};
    const lay = cfg.ataLayout || {};
    const paper = $('boxPreviewAta');
    if (!asm) { paper.innerHTML = ''; return; }
    const isTimb = lay.estiloDocumento !== 'puro';
    paper.className = 'ata-preview-paper' + (isTimb ? ' timbrado' : '');
    paper.style.fontFamily = lay.fonteDocumento || 'Arial, sans-serif';
    paper.style.fontSize = `${lay.tamanhoFontePt || 11}pt`;

    const headHtml = (isTimb && lay.exibirCabecalhoInstitucional !== false) ? `
      <div class="paper-head" style="${lay.exibirLinhaSeparadora === false ? 'border-bottom:0' : ''}">
        ${lay.exibirLogoCabecalho !== false ? `<img src="../assets/logo-claro.png" alt="Logo" style="height:52px;margin-bottom:6px"><br>` : ''}
        <strong style="font-size:13pt;color:${ATA.escH(cfg.primaryColor || '#8B1E1A')}">${ATA.escH((cfg.churchName || '').toUpperCase())}</strong><br>
        <span style="font-size:8.5pt;color:#475467">${ATA.escH(cfg.address || '')}${lay.exibirCnpjNoCabecalho && cfg.cnpj ? ` · CNPJ: ${ATA.escH(cfg.cnpj)}` : ''}${cfg.secretariaEmail ? ` · ${ATA.escH(cfg.secretariaEmail)}` : ''}</span>
      </div>` : '';

    const txt = $('txtAtaEditor').value || asm.ata_texto_final || '(Clique em "Gerar Rascunho Padrão IBJP" acima)';

    const assHtml = lay.incluirQuadroAssinaturas !== false ? `
      <div style="margin-top:26px">
        <p style="margin:0 0 28px">${ATA.escH(cfg.cityState || 'Várzea Paulista/SP')}, ${ATA.escH(ATA.dataPorExtenso(asm.data_assembleia))}.</p>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:28px;text-align:center;font-size:10pt">
          <div><div style="border-top:1px solid #334155;padding-top:6px"><strong>${ATA.escH(asm.presidente_nome || 'Presidente da Igreja')}</strong><br><span style="font-size:9pt;color:#475467">${ATA.escH(asm.presidente_cargo || 'Presidente')}</span></div></div>
          <div><div style="border-top:1px solid #334155;padding-top:6px"><strong>${ATA.escH(asm.secretario_nome || 'Secretário(a)')}</strong><br><span style="font-size:9pt;color:#475467">${ATA.escH(asm.secretario_cargo || 'Secretário(a)')}</span></div></div>
        </div>
        <p style="margin:14px 0 0;text-align:center;font-size:8.5pt;font-style:italic;color:#475467">Documento preparado para assinatura eletrônica avançada (Gov.br Prata/Ouro) ou qualificada (e-CPF ICP-Brasil), nos termos da MP 2.200-2/2001 e Lei 14.063/2020.</p>
      </div>` : '';

    const presencas = (st.boot.presencas || []).filter(p => p.assembleia_id === asm.id);
    const anexoPresHtml = lay.incluirAnexoPresenca !== false ? `
      <div class="page-break" style="margin-top:28px;padding-top:16px;border-top:2px dashed #CBD5E1">
        <h3 style="margin:0 0 4px;font-size:11pt;color:${ATA.escH(cfg.primaryColor || '#8B1E1A')}">ANEXO I — LISTA DE PRESENÇA E TRILHA DE AUDITORIA ELETRÔNICA (ATA Nº ${asm.numero_ata})</h3>
        <div style="font-size:8.5pt;color:#475467;margin-bottom:10px">Total de membros presentes validados: <strong>${presencas.length}</strong> · Modalidade: ${ATA.escH(asm.modalidade)} · Horário oficial: Brasília (America/Sao_Paulo).</div>
        <table style="width:100%;border-collapse:collapse;font-size:8.5pt">
          <thead><tr style="background:#F1F5F9"><th style="border:1px solid #CBD5E1;padding:5px;text-align:left">#</th><th style="border:1px solid #CBD5E1;padding:5px;text-align:left">Nome Completo</th><th style="border:1px solid #CBD5E1;padding:5px;text-align:left">CPF</th><th style="border:1px solid #CBD5E1;padding:5px;text-align:left">Data/Hora (Brasília)</th><th style="border:1px solid #CBD5E1;padding:5px;text-align:left">Validação / Auditoria</th></tr></thead>
          <tbody>${presencas.length ? presencas.map((p, i) => {
            const aud = [
              p.metodo_validacao === 'mesario' ? `Mesário: ${p.mesario_nome}` : `App (${p.metodo_validacao})`,
              p.ip_address ? `IP: ${p.ip_address}` : '',
              (p.latitude && p.longitude) ? `GPS: ${p.latitude},${p.longitude}` : ''
            ].filter(Boolean).join(' | ');
            return `<tr><td style="border:1px solid #CBD5E1;padding:4px 5px">${i + 1}</td><td style="border:1px solid #CBD5E1;padding:4px 5px">${ATA.escH(p.membro_nome)}</td><td style="border:1px solid #CBD5E1;padding:4px 5px">${ATA.escH(p.cpf_mascarado)}</td><td style="border:1px solid #CBD5E1;padding:4px 5px">${ATA.escH(p.timestamp_brasilia)}</td><td style="border:1px solid #CBD5E1;padding:4px 5px">${ATA.escH(aud)}</td></tr>`;
          }).join('') : '<tr><td colspan="5" style="border:1px solid #CBD5E1;padding:6px;text-align:center;color:#64748B">Nenhuma presença registrada ainda.</td></tr>'}</tbody>
        </table>
      </div>` : '';

    const pautas = (st.boot.pautas || []).filter(p => p.assembleia_id === asm.id).sort((a, b) => Number(a.ordem || 0) - Number(b.ordem || 0));
    const resMap = st.boot.votos_resumo || {};
    const anexoVotHtml = (lay.incluirAnexoVotacao !== false && pautas.length) ? `
      <div style="margin-top:22px">
        <h3 style="margin:0 0 8px;font-size:11pt;color:${ATA.escH(cfg.primaryColor || '#8B1E1A')}">ANEXO II — APURAÇÃO CONSOLIDADA DAS PAUTAS (ATA Nº ${asm.numero_ata})</h3>
        <table style="width:100%;border-collapse:collapse;font-size:8.5pt">
          <thead><tr style="background:#F1F5F9"><th style="border:1px solid #CBD5E1;padding:5px;text-align:left">Ordem</th><th style="border:1px solid #CBD5E1;padding:5px;text-align:left">Pauta</th><th style="border:1px solid #CBD5E1;padding:5px;text-align:left">Tipo</th><th style="border:1px solid #CBD5E1;padding:5px;text-align:left">Total</th><th style="border:1px solid #CBD5E1;padding:5px;text-align:left">Resultado Consolidado</th></tr></thead>
          <tbody>${pautas.map(p => {
            const rv = resMap[p.id] || { total: 0, contagem: {} };
            const resTxt = Object.keys(rv.contagem || {}).map(k => `${k}: ${rv.contagem[k]}`).join(' | ') || (p.tipo_voto === 'informativo' ? 'Informativo' : 'Sem votos');
            const tipoTxt = p.tipo_voto === 'secreto' ? 'Secreto (Anônimo)' : (p.tipo_voto === 'aberto' ? 'Aberto' : 'Informativo');
            return `<tr><td style="border:1px solid #CBD5E1;padding:4px 5px">${p.ordem}</td><td style="border:1px solid #CBD5E1;padding:4px 5px">${ATA.escH(p.titulo)}</td><td style="border:1px solid #CBD5E1;padding:4px 5px">${tipoTxt}</td><td style="border:1px solid #CBD5E1;padding:4px 5px">${rv.total}</td><td style="border:1px solid #CBD5E1;padding:4px 5px">${ATA.escH(resTxt)}</td></tr>`;
          }).join('')}</tbody>
        </table>
      </div>` : '';

    const hashFoot = (lay.exibirRodapeHashSha256 !== false)
      ? `<div class="pdf-footer-hash" style="margin-top:24px;padding-top:8px;border-top:1px solid #CBD5E1;font-family:monospace;font-size:7.8pt;color:#475467;text-align:center;word-break:break-all">Ata nº ${asm.numero_ata} (${ATA.escH(cfg.shortName || 'IBJP')}) · Integridade SHA-256: ${ATA.escH(asm.hash_conteudo_sha256 || '(clique em Emitir PDF com SHA-256 para selar o hash)')}</div>`
      : '';

    paper.innerHTML = `${headHtml}<div style="text-align:justify;white-space:pre-line">${ATA.escH(txt)}</div>${assHtml}${anexoPresHtml}${anexoVotHtml}${hashFoot}`;
  }

  // ── ABA 5: CONFIGURAÇÕES (TUDO EDITÁVEL) ───────────────────────────────────
  function populateConfigForm() {
    const c = (st.boot && st.boot.config) || {};
    const d = c.diretoria || {};
    const e = c.estatuto || {};
    const l = c.ataLayout || {};
    const ig = c.integracoes || {};

    $('cfgChurchName').value = c.churchName || '';
    $('cfgShortName').value = c.shortName || '';
    $('cfgCnpj').value = c.cnpj || '';
    $('cfgNextAta').value = c.proximoNumeroAta || 291;
    $('cfgAddress').value = c.address || '';
    $('cfgCityState').value = c.cityState || '';
    $('cfgEmail').value = c.secretariaEmail || '';
    $('cfgPublicUrl').value = c.publicUrl || '';
    $('cfgLogoDrive').value = c.logoDriveFileId || '';
    $('cfgPriColor').value = c.primaryColor || '#8B1E1A';
    $('cfgAccColor').value = c.accentColor || '#DF5A2B';

    $('cfgEstiloDoc').value = l.estiloDocumento || 'timbrado';
    $('cfgFonteDoc').value = l.fonteDocumento || 'Arial';
    $('cfgFonteTam').value = l.tamanhoFontePt || 11;
    $('cfgExibirLogo').checked = l.exibirLogoCabecalho !== false;
    $('cfgExibirCab').checked = l.exibirCabecalhoInstitucional !== false;
    $('cfgExibirCnpj').checked = l.exibirCnpjNoCabecalho !== false;
    $('cfgExibirLinha').checked = l.exibirLinhaSeparadora !== false;
    $('cfgExibirHash').checked = l.exibirRodapeHashSha256 !== false;
    $('cfgAnexoPres').checked = l.incluirAnexoPresenca !== false;
    $('cfgAnexoVot').checked = l.incluirAnexoVotacao !== false;
    $('cfgQuadroAss').checked = l.incluirQuadroAssinaturas !== false;
    $('cfgModAbertura').value = l.modeloAbertura || '';
    $('cfgModFechamento').value = l.modeloFechamento || '';

    $('cfgDirP1').value = d.primeiroPresidente || '';
    $('cfgDirP1Cargo').value = d.primeiroPresidenteCargo || '';
    $('cfgDirP2').value = d.segundoPresidente || '';
    $('cfgDirP3').value = d.terceiroPresidente || '';
    $('cfgDirS1').value = d.primeiroSecretario || '';
    $('cfgDirS1Cargo').value = d.primeiroSecretarioCargo || '';
    $('cfgDirS2').value = d.segundoSecretario || '';
    $('cfgDirT1').value = d.primeiroTesoureiro || '';
    $('cfgDirT2').value = d.segundoTesoureiro || '';
    $('cfgMandatoIni').value = d.mandatoInicio || '';
    $('cfgMandatoFim').value = d.mandatoFim || '';

    $('cfgQOrd').value = e.quorumOrdinaria1aPct || 25;
    $('cfgInt2').value = e.intervalo2aChamadaMin || 30;
    $('cfgIdade18').value = e.idadeMaioridadeCivil || 18;
    $('cfgModoVal').value = e.modoValidacaoPadrao || 'cpf_nasc_pin';
    $('cfgGeminiKey').value = '';
    $('cfgGeminiKey').placeholder = ig.geminiApiKeyConfigured ? 'Chave já configurada (preencha só para trocar)' : 'Cole sua Gemini API Key gratuita';
    $('cfgGeminiModel').value = ig.geminiModel || 'auto';
    const bk = c.backup || {};
    if ($('cfgBackupEmails')) $('cfgBackupEmails').value = bk.emailsBackup || '';
    if ($('cfgBackupDriveShare')) $('cfgBackupDriveShare').checked = bk.compartilharDriveLeitura !== false;
    renderPerfisTable();
    renderOperadoresTable();
  }

  function renderPerfisTable() {
    const tbody = $('tbodyPerfis');
    if (!tbody || !st.boot) return;
    const canOp = hasPerm('gerir_operadores');
    if ($('cardPerfis')) $('cardPerfis').style.display = canOp ? 'block' : 'none';
    const list = st.boot.perfis || [];
    tbody.innerHTML = list.map(p => {
      const ativos = PERM_META.filter(m => m.key !== 'receber_email_otp' && p.perms && p.perms[m.key]).map(m => m.label.split(' (')[0]);
      const emailOk = Boolean(p.perms && p.perms.receber_email_otp);
      return `
        <tr>
          <td>
            <strong>${ATA.escH(p.nome)}</strong> ${p.sistema ? '<span class="badge mut">Padrão</span>' : '<span class="badge info">Personalizado</span>'}
            <div style="font-size:11px;color:var(--mut)">${ATA.escH(p.descricao || p.id)}</div>
          </td>
          <td style="font-size:11.5px;color:var(--txt2)">${ativos.length ? ativos.map(a => `<span class="badge mut" style="margin:2px 2px 2px 0">${ATA.escH(a)}</span>`).join('') : '<em>Nenhuma</em>'}</td>
          <td><span class="badge ${emailOk ? 'ok' : 'mut'}">${emailOk ? 'Autorizado (OTP)' : 'Bloqueado (0 cota)'}</span></td>
          <td style="white-space:nowrap">
            <button class="btn sm" data-pfedit="${ATA.escH(p.id)}" title="Editar permissões"><i class="bi bi-pencil"></i></button>
            ${!p.sistema ? `<button class="btn danger sm" data-pfdel="${ATA.escH(p.id)}" title="Excluir perfil"><i class="bi bi-trash"></i></button>` : ''}
          </td>
        </tr>
      `;
    }).join('');
    tbody.querySelectorAll('[data-pfedit]').forEach(btn => {
      btn.onclick = () => openPerfilModal(list.find(x => x.id === btn.dataset.pfedit));
    });
    tbody.querySelectorAll('[data-pfdel]').forEach(btn => {
      btn.onclick = async () => {
        if (!confirm('Excluir este perfil personalizado?')) return;
        try {
          await ATA.apiPost('delete_perfil', { id: btn.dataset.pfdel });
          ATA.toast('Perfil excluído!', 'ok');
          await loadBootstrap(true);
          renderPerfisTable();
        } catch (err) { ATA.toast(err.message, 'bad'); }
      };
    });
  }

  function openPerfilModal(perfil) {
    const p = perfil || { id: '', nome: '', descricao: '', sistema: false, perms: { modo_mesario: true, receber_email_otp: false } };
    const isAdminSys = p.id === 'admin';
    openModal(perfil ? `Editar Perfil: ${p.nome}` : 'Novo Perfil de Permissões', `
      <form id="frmPerfilModal">
        <div class="f-row">
          <div class="f-group"><label>Nome do Perfil *</label><input id="pfNome" type="text" required value="${ATA.escH(p.nome)}" placeholder="Ex: Tesoureiro, Pastor, Diácono Apoio"></div>
          <div class="f-group"><label>Descrição</label><input id="pfDesc" type="text" value="${ATA.escH(p.descricao || '')}" placeholder="Resumo das atribuições"></div>
        </div>
        <div style="font-size:12px;font-weight:700;color:var(--brand);margin:8px 0">Permissões deste Perfil:</div>
        <div class="chk-grid" style="margin-bottom:14px">
          ${PERM_META.map(m => `
            <label class="chk-card" style="${m.key === 'receber_email_otp' ? 'border-color:var(--warn);background:var(--warn-bg)' : ''}">
              <input type="checkbox" data-pfperm="${m.key}" ${(isAdminSys || (p.perms && p.perms[m.key])) ? 'checked' : ''} ${isAdminSys ? 'disabled' : ''}>
              <span>${ATA.escH(m.label)}</span>
            </label>
          `).join('')}
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="btn" id="pfCancel">Cancelar</button>
          <button type="submit" class="btn pri"><i class="bi bi-save"></i> Salvar Perfil</button>
        </div>
      </form>
    `);
    $('pfCancel').onclick = closeModal;
    $('frmPerfilModal').onsubmit = async e => {
      e.preventDefault();
      const perms = {};
      document.querySelectorAll('[data-pfperm]').forEach(chk => { perms[chk.dataset.pfperm] = chk.checked; });
      try {
        await ATA.apiPost('save_perfil', {
          id: p.id || '',
          nome: $('pfNome').value.trim(),
          descricao: $('pfDesc').value.trim(),
          perms
        });
        closeModal();
        ATA.toast('Perfil de permissões salvo!', 'ok');
        await loadBootstrap(true);
        renderPerfisTable();
      } catch (err) { ATA.toast(err.message, 'bad'); }
    };
  }

  function genLocalTempPwd() {
    const rawShort = ((st.boot && st.boot.config && st.boot.config.shortName) || 'IBJP')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5) || 'IBJP';
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let r = '';
    for (let i = 0; i < 6; i++) r += chars[Math.floor(Math.random() * chars.length)];
    return `${rawShort}-${r}`;
  }

  function showInviteReadyModal(info, titleLbl) {
    const cfg = (st.boot && st.boot.config) || {};
    const church = cfg.churchName || 'Igreja Batista no Jardim Paulista';
    const short = cfg.shortName || 'IBJP';
    const baseUrl = (cfg.publicUrl || (location.origin + location.pathname.replace(/admin\/.*$/, ''))).replace(/\/$/, '');
    const adminUrl = `${baseUrl}/admin/`;
    const pubUrl = `${baseUrl}/`;
    const perfObj = ((st.boot && st.boot.perfis) || []).find(p => p.id === info.perfil);
    const roleTxt = info.perfilNome || (perfObj ? perfObj.nome : (info.perfil || 'Operador'));
    const msgReady = [
      `⛪ *${church} (${short})*`,
      `Olá, *${info.nome}*! Segue seu acesso ao *Painel de Assembleias e Atas*:`,
      '',
      `🔐 *Painel Administrativo (Secretaria / Mesário):*`,
      adminUrl,
      '',
      `📲 *App do Membro (Presença e Votação):*`,
      pubUrl,
      '',
      `👤 *Usuário:* ${info.login}`,
      `🔑 *Senha de 1º acesso:* ${info.temp_password}`,
      `🛡️ *Perfil:* ${roleTxt}`,
      '',
      `🔒 _Por segurança, ao entrar pela primeira vez o sistema pedirá para você criar sua própria senha pessoal._`
    ].join('\n');

    openModal(titleLbl || 'Convite de Acesso Pronto!', `
      <div class="alert warn" style="margin-bottom:12px">
        <i class="bi bi-shield-lock-fill" style="font-size:18px"></i>
        <div><strong>Importante:</strong> esta senha temporária é exibida <strong>apenas agora</strong>. Na planilha foi salvo somente o <strong>hash criptografado</strong>, e no próximo acesso o usuário criará a própria senha pessoal.</div>
      </div>
      <div style="background:var(--bg-subtle);border:2px dashed var(--brand);border-radius:14px;padding:14px;text-align:center;margin:10px 0">
        <div style="font-size:10.5px;color:var(--mut);text-transform:uppercase;font-weight:700">Usuário &amp; Senha Temporária</div>
        <div style="font-size:14.5px;font-weight:700;margin-top:4px">Login: <code>${ATA.escH(info.login)}</code></div>
        <div style="font-size:26px;font-weight:800;letter-spacing:2px;font-family:monospace;color:var(--brand);margin-top:4px">${ATA.escH(info.temp_password)}</div>
        ${info.email_enviado ? '<div style="font-size:11.5px;color:var(--ok);margin-top:6px"><i class="bi bi-envelope-check-fill"></i> Também enviada automaticamente para o e-mail do operador.</div>' : ''}
      </div>
      <div class="f-group">
        <label for="txtInviteMsg">Mensagem Pronta (você pode ajustar antes de enviar)</label>
        <textarea id="txtInviteMsg" rows="9" style="font-size:12.5px;line-height:1.5">${ATA.escH(msgReady)}</textarea>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
        <button type="button" class="btn zap" style="flex:1" id="btnZapInvite"><i class="bi bi-whatsapp"></i> Enviar no WhatsApp</button>
        <button type="button" class="btn pri" style="flex:1" id="btnCopyInvite"><i class="bi bi-clipboard"></i> Copiar Mensagem</button>
        ${info.email ? `<a class="btn" style="flex:1" href="mailto:${encodeURIComponent(info.email)}?subject=${encodeURIComponent(`[${short}] Seu acesso ao Painel de Assembleias`)}&body=${encodeURIComponent(msgReady.replace(/\*/g, '').replace(/_/g, ''))}"><i class="bi bi-envelope"></i> Abrir E-mail</a>` : ''}
      </div>
    `);
    $('btnCopyInvite').onclick = async () => {
      try {
        await navigator.clipboard.writeText($('txtInviteMsg').value);
        ATA.toast('Mensagem de acesso copiada!', 'ok');
      } catch (_) {
        prompt('Copie a mensagem:', $('txtInviteMsg').value);
      }
    };
    $('btnZapInvite').onclick = () => ATA.openWhatsApp($('txtInviteMsg').value);
  }

  function renderOperadoresTable() {
    const tbody = $('tbodyOperadores');
    if (!tbody || !st.boot) return;
    const canOp = hasPerm('gerir_operadores');
    if ($('cardOperadores')) $('cardOperadores').style.display = canOp ? 'block' : 'none';
    const list = st.boot.usuarios_admin || [];
    const perfMap = new Map((st.boot.perfis || []).map(p => [p.id, p]));
    tbody.innerHTML = list.map(u => {
      const pObj = perfMap.get(u.perfil);
      return `
        <tr>
          <td><strong>${ATA.escH(u.nome)}</strong><div style="font-size:11px;color:var(--mut)">${ATA.escH(u.email || '')}</div></td>
          <td><code>${ATA.escH(u.login)}</code></td>
          <td><span class="badge ${u.perfil === 'admin' ? 'brand' : 'info'}">${ATA.escH(pObj ? pObj.nome : u.perfil)}</span></td>
          <td><span class="badge ${u.ativo ? 'ok' : 'bad'}">${u.ativo ? 'Ativo' : 'Inativo'}</span>${u.must_change_password ? ' <span class="badge warn">Troca obrig.</span>' : ''}</td>
          <td style="font-size:11.5px">${ATA.escH(String(u.last_login_at || '—').replace('T', ' ').slice(0, 19))}</td>
          <td style="white-space:nowrap">
            <button class="btn sm" data-opedit="${ATA.escH(u.id)}" title="Editar"><i class="bi bi-pencil"></i></button>
            <button class="btn sm" data-opreset="${ATA.escH(u.id)}" title="Definir/gerar senha temporária e abrir mensagem pronta"><i class="bi bi-send"></i> Enviar / Resetar</button>
          </td>
        </tr>
      `;
    }).join('');
    tbody.querySelectorAll('[data-opedit]').forEach(btn => {
      btn.onclick = () => openOperadorModal(list.find(x => x.id === btn.dataset.opedit));
    });
    tbody.querySelectorAll('[data-opreset]').forEach(btn => {
      btn.onclick = () => {
        const u = list.find(x => x.id === btn.dataset.opreset);
        if (!u) return;
        const pObj = perfMap.get(u.perfil);
        const podeEmail = Boolean(u.email && pObj && pObj.perms && pObj.perms.receber_email_otp);
        const suggested = genLocalTempPwd();
        openModal(`Enviar / Resetar Acesso — ${u.nome}`, `
          <div class="alert ok" style="margin-bottom:12px">
            <i class="bi bi-shield-check" style="font-size:18px"></i>
            <div>Como as senhas salvas na planilha são <strong>criptografadas e irreversíveis</strong>, para enviar um acesso ou ajudar quem esqueceu a senha basta gerar/definir uma <strong>senha temporária</strong> abaixo. Ao entrar, a pessoa criará a própria senha pessoal!</div>
          </div>
          <form id="frmRstOp">
            <div class="f-group">
              <label for="ruPwd">Nova Senha Temporária de 1º Acesso * (mín. 6 caracteres)</label>
              <div style="display:flex;gap:6px">
                <input id="ruPwd" type="text" required minlength="6" value="${ATA.escH(suggested)}" style="font-weight:700;letter-spacing:1px;font-family:monospace">
                <button type="button" class="btn sm" id="btnRuGen" title="Gerar outra senha"><i class="bi bi-shuffle"></i></button>
              </div>
            </div>
            ${podeEmail ? `
            <div class="f-group" style="margin-top:8px">
              <label class="chk-card">
                <input id="ruSendEm" type="checkbox" checked>
                <span>Enviar também por e-mail automaticamente (${ATA.escH(u.email)})</span>
              </label>
            </div>` : `
            <div class="alert info" style="margin-top:8px;font-size:12px">
              <i class="bi bi-whatsapp"></i>
              <div>Este perfil não dispara e-mail automático (proteção de cota Gmail). No próximo passo você já envia a mensagem pronta pelo <strong>WhatsApp</strong> ou copia em 1 clique!</div>
            </div>`}
            <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:14px">
              <button type="button" class="btn" id="btnRuCancel">Cancelar</button>
              <button type="submit" class="btn pri"><i class="bi bi-key"></i> Salvar &amp; Gerar Mensagem Pronta</button>
            </div>
          </form>
        `);
        $('btnRuCancel').onclick = closeModal;
        $('btnRuGen').onclick = () => { $('ruPwd').value = genLocalTempPwd(); };
        $('frmRstOp').onsubmit = async e => {
          e.preventDefault();
          const pwd = $('ruPwd').value.trim();
          const enviarEmail = Boolean($('ruSendEm') && $('ruSendEm').checked);
          try {
            const res = await ATA.apiPost('admin_reset_password', {
              user_id: u.id,
              temp_password: pwd,
              enviar_email: enviarEmail
            });
            await loadBootstrap(true);
            renderOperadoresTable();
            showInviteReadyModal({
              nome: u.nome,
              login: res.login || u.login,
              email: u.email || '',
              perfil: u.perfil,
              perfilNome: pObj ? pObj.nome : u.perfil,
              temp_password: res.temp_password || pwd,
              email_enviado: Boolean(res.email_enviado)
            }, 'Senha Temporária Gerada — Envie ao Usuário');
          } catch (err) { ATA.toast(err.message, 'bad'); }
        };
      };
    });
  }

  function openOperadorModal(op) {
    const isNew = !op;
    const u = op || { nome: '', login: '', email: '', perfil: 'mesario', ativo: true };
    const perfis = (st.boot && st.boot.perfis) || [];
    const suggested = isNew ? genLocalTempPwd() : '';
    openModal(op ? `Editar Operador (${u.login})` : 'Novo Operador — Acesso ao Painel', `
      <form id="frmOpModal">
        <div class="f-row">
          <div class="f-group"><label>Nome Completo *</label><input id="opNome" type="text" required placeholder="Ex.: Irmã Mariseuma, Pr. Edson" value="${ATA.escH(u.nome)}"></div>
          <div class="f-group"><label>Usuário (Login) *</label><input id="opLogin" type="text" required placeholder="Ex.: mariseuma, mesario2" value="${ATA.escH(u.login)}"></div>
        </div>
        <div class="f-row">
          <div class="f-group"><label>E-mail (OTP apenas se o perfil autorizar)</label><input id="opEmail" type="email" placeholder="opcional@email.com" value="${ATA.escH(u.email || '')}"></div>
          <div class="f-group"><label>Perfil de Permissões *</label>
            <select id="opPerfil">
              ${perfis.map(p => `<option value="${ATA.escH(p.id)}" ${u.perfil === p.id ? 'selected' : ''}>${ATA.escH(p.nome)}${p.perms && p.perms.receber_email_otp ? ' (OTP ✓)' : ''}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="f-row">
          <div class="f-group">
            <label>${isNew ? 'Senha de 1º Acesso * (troca obrigatória no login)' : 'Nova Senha Temporária (deixe em branco para manter)'}</label>
            <div style="display:flex;gap:6px">
              <input id="opPass" type="${isNew ? 'text' : 'password'}" ${isNew ? 'required minlength="6"' : ''} value="${ATA.escH(suggested)}" style="${isNew ? 'font-weight:700;letter-spacing:1px;font-family:monospace' : ''}">
              ${isNew ? '<button type="button" class="btn sm" id="btnOpGen" title="Gerar outra senha"><i class="bi bi-shuffle"></i></button>' : ''}
            </div>
          </div>
          <div class="f-group" style="justify-content:flex-end"><label class="chk-card"><input id="opAtivo" type="checkbox" ${u.ativo !== false ? 'checked' : ''}> Operador Ativo</label></div>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px">
          <button type="button" class="btn" id="opCancel">Cancelar</button>
          <button type="submit" class="btn pri"><i class="bi ${isNew ? 'bi-person-check' : 'bi-save'}"></i> ${isNew ? 'Criar Operador & Gerar Mensagem' : 'Salvar Operador'}</button>
        </div>
      </form>
    `);
    $('opCancel').onclick = closeModal;
    if ($('btnOpGen')) $('btnOpGen').onclick = () => { $('opPass').value = genLocalTempPwd(); };
    $('frmOpModal').onsubmit = async e => {
      e.preventDefault();
      const nome = $('opNome').value.trim();
      const login = $('opLogin').value.trim().toLowerCase();
      const email = $('opEmail').value.trim();
      const perfil = $('opPerfil').value;
      const password = $('opPass').value.trim();
      try {
        await ATA.apiPost('save_usuario_admin', {
          id: u.id || '',
          nome,
          login,
          email,
          perfil,
          password,
          must_change_password: Boolean(password),
          ativo: $('opAtivo').checked
        });
        await loadBootstrap(true);
        renderOperadoresTable();
        if (password) {
          const pObj = ((st.boot && st.boot.perfis) || []).find(p => p.id === perfil);
          showInviteReadyModal({
            nome,
            login,
            email,
            perfil,
            perfilNome: pObj ? pObj.nome : perfil,
            temp_password: password,
            email_enviado: false
          }, isNew ? 'Operador Criado — Envie o 1º Acesso' : 'Nova Senha Temporária — Envie ao Operador');
        } else {
          closeModal();
          ATA.toast('Operador atualizado com sucesso!', 'ok');
        }
      } catch (err) { ATA.toast(err.message, 'bad'); }
    };
  }

  function openChangePassModal(obrigatorio) {
    openModal(obrigatorio ? 'Troca Obrigatória de Senha Temporária' : 'Alterar Minha Senha', `
      ${obrigatorio ? '<div class="alert warn" style="margin-bottom:12px"><i class="bi bi-shield-exclamation"></i><div>Você entrou com uma senha temporária. Crie sua senha pessoal definitiva agora.</div></div>' : ''}
      <form id="frmChPass">
        <div class="f-group"><label>Senha Atual (ou Temporária) *</label><input id="cpAtual" type="password" required></div>
        <div class="f-group"><label>Nova Senha Pessoal (mín. 6 caracteres) *</label><input id="cpNova" type="password" required minlength="6"></div>
        <div class="f-group"><label>Confirmar Nova Senha *</label><input id="cpConf" type="password" required minlength="6"></div>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px">
          ${obrigatorio ? '' : '<button type="button" class="btn" id="cpCancel">Cancelar</button>'}
          <button type="submit" class="btn pri"><i class="bi bi-key-fill"></i> Atualizar Senha</button>
        </div>
      </form>
    `);
    if ($('cpCancel')) $('cpCancel').onclick = closeModal;
    $('frmChPass').onsubmit = async e => {
      e.preventDefault();
      if ($('cpNova').value !== $('cpConf').value) return ATA.toast('As novas senhas não conferem.', 'bad');
      try {
        await ATA.apiPost('change_password', { current_password: $('cpAtual').value, new_password: $('cpNova').value });
        closeModal();
        ATA.toast('Senha pessoal atualizada com sucesso!', 'ok');
      } catch (err) { ATA.toast(err.message, 'bad'); }
    };
  }

  async function saveConfigForm(ev) {
    ev.preventDefault();
    const pri = $('cfgPriColor').value || '#8B1E1A';
    const payload = {
      config: {
        churchName: $('cfgChurchName').value.trim(),
        shortName: $('cfgShortName').value.trim(),
        cnpj: $('cfgCnpj').value.trim(),
        proximoNumeroAta: Number($('cfgNextAta').value) || 291,
        address: $('cfgAddress').value.trim(),
        cityState: $('cfgCityState').value.trim(),
        secretariaEmail: $('cfgEmail').value.trim(),
        publicUrl: $('cfgPublicUrl').value.trim(),
        logoDriveFileId: $('cfgLogoDrive').value.trim(),
        primaryColor: pri,
        primaryDark: ATA.darkenHex(pri, 0.36),
        accentColor: $('cfgAccColor').value || '#DF5A2B',
        ataLayout: {
          estiloDocumento: $('cfgEstiloDoc').value,
          fonteDocumento: $('cfgFonteDoc').value,
          tamanhoFontePt: Number($('cfgFonteTam').value) || 11,
          exibirLogoCabecalho: $('cfgExibirLogo').checked,
          exibirCabecalhoInstitucional: $('cfgExibirCab').checked,
          exibirCnpjNoCabecalho: $('cfgExibirCnpj').checked,
          exibirLinhaSeparadora: $('cfgExibirLinha').checked,
          exibirRodapeHashSha256: $('cfgExibirHash').checked,
          incluirAnexoPresenca: $('cfgAnexoPres').checked,
          incluirAnexoVotacao: $('cfgAnexoVot').checked,
          incluirQuadroAssinaturas: $('cfgQuadroAss').checked,
          modeloAbertura: $('cfgModAbertura').value,
          modeloFechamento: $('cfgModFechamento').value
        },
        diretoria: {
          primeiroPresidente: $('cfgDirP1').value.trim(),
          primeiroPresidenteCargo: $('cfgDirP1Cargo').value.trim(),
          segundoPresidente: $('cfgDirP2').value.trim(),
          terceiroPresidente: $('cfgDirP3').value.trim(),
          primeiroSecretario: $('cfgDirS1').value.trim(),
          primeiroSecretarioCargo: $('cfgDirS1Cargo').value.trim(),
          segundoSecretario: $('cfgDirS2').value.trim(),
          primeiroTesoureiro: $('cfgDirT1').value.trim(),
          segundoTesoureiro: $('cfgDirT2').value.trim(),
          mandatoInicio: $('cfgMandatoIni').value,
          mandatoFim: $('cfgMandatoFim').value
        },
        estatuto: {
          quorumOrdinaria1aPct: Number($('cfgQOrd').value) || 25,
          intervalo2aChamadaMin: Number($('cfgInt2').value) || 30,
          idadeMaioridadeCivil: Number($('cfgIdade18').value) || 18,
          modoValidacaoPadrao: $('cfgModoVal').value
        },
        backup: {
          emailsBackup: $('cfgBackupEmails') ? $('cfgBackupEmails').value.trim() : '',
          compartilharDriveLeitura: $('cfgBackupDriveShare') ? $('cfgBackupDriveShare').checked : true
        }
      },
      geminiApiKey: $('cfgGeminiKey').value.trim(),
      geminiModel: $('cfgGeminiModel').value
    };
    try {
      await ATA.apiPost('save_config', payload);
      ATA.toast('Todas as configurações foram salvas!', 'ok');
      await loadBootstrap(true);
      populateConfigForm();
    } catch (err) { ATA.toast(err.message, 'bad'); }
  }

  // ── ABA 6: AUDITORIA ───────────────────────────────────────────────────────
  function renderAuditoriaTab() {
    const logs = (st.boot && st.boot.auditoria) || [];
    $('tbodyAuditoria').innerHTML = logs.slice(0, 100).map(l => `
      <tr>
        <td style="white-space:nowrap;font-size:11.5px">${ATA.escH(String(l.timestamp_brasilia || '').replace('T', ' ').slice(0, 19))}</td>
        <td><strong>${ATA.escH(l.ator)}</strong> <span class="badge mut">${ATA.escH(l.perfil)}</span></td>
        <td>${ATA.escH(l.categoria)}</td>
        <td><code>${ATA.escH(l.acao)}</code></td>
        <td>${ATA.escH(l.alvo)}</td>
        <td style="font-size:11.5px;color:var(--txt2)">${ATA.escH(l.detalhe)}</td>
      </tr>
    `).join('') || '<tr><td colspan="6" style="text-align:center;color:var(--mut)">Sem registros ainda.</td></tr>';
  }

  // ── INICIALIZAÇÃO ──────────────────────────────────────────────────────────
  document.addEventListener('DOMContentLoaded', async () => {
    const isLocal = location.hostname === '127.0.0.1' || location.hostname === 'localhost';
    if (isLocal) {
      $('boxDemoAdmin').style.display = 'block';
      $('btnDemoAdm').onclick = () => { $('inpLogin').value = 'admin'; $('inpPass').value = 'ibjp2026'; };
      $('btnDemoMes').onclick = () => { $('inpLogin').value = 'mesario'; $('inpPass').value = 'mesario2026'; };
    }

    $('frmLogin').onsubmit = handleLogin;
    $('maFechar').onclick = closeModal;
    $('modalAdm').onclick = e => { if (e.target === $('modalAdm')) closeModal(); };
    $('btnToggleSb').onclick = () => {
      document.documentElement.classList.toggle('sb-colapsada');
      try { localStorage.setItem('ata-ibjp-sb', document.documentElement.classList.contains('sb-colapsada') ? 'colapsada' : 'aberta'); } catch (_) {}
    };
    $('btnMobMenu').onclick = () => document.documentElement.classList.toggle('sb-colapsada');

    const selTema = $('selTemaAdmin');
    selTema.value = document.documentElement.getAttribute('data-tema') || 'claro';
    selTema.onchange = () => {
      document.documentElement.setAttribute('data-tema', selTema.value);
      try { localStorage.setItem('ata-ibjp-admin-tema', selTema.value); } catch (_) {}
    };

    document.querySelectorAll('.sb-item[data-tab]').forEach(b => {
      b.onclick = () => switchTab(b.dataset.tab);
    });

    $('btnLogout').onclick = async () => {
      try { await ATA.apiPost('logout', {}, { silent: true }); } catch (_) {}
      ATA.setAdminToken('', false);
      location.reload();
    };
    $('btnRefreshAdmin').onclick = () => loadBootstrap(false);
    $('selAssembleia').onchange = () => { st.selectedAsmId = $('selAssembleia').value; renderAll(); };
    $('btnNovaAsm').onclick = () => openAssembleiaModal(null);
    $('btnEditarAsm').onclick = () => openAssembleiaModal(getSelectedAsm());
    $('btnNovaPauta').onclick = () => openPautaModal(null);
    $('btnNovoMembro').onclick = () => openMembroModal(null);
    $('btnImportMembros').onclick = openImportMembrosModal;
    if ($('btnModeloCsv')) {
      $('btnModeloCsv').onclick = () => {
        const csv = '\uFEFFNome Completo;CPF;Data Nascimento;WhatsApp;Email;Cargo\r\nJoão da Silva Exemplo;111.444.777-35;15/03/1980;11999990000;joao@email.com;Membro\r\nMaria Santos Exemplo;529.982.247-25;22/08/1985;11988880000;;Diaconisa\r\n';
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'modelo-membros-ibjp.csv';
        a.click();
        ATA.toast('Planilha modelo baixada! Preencha no Excel e importe.', 'ok');
      };
    }
    if ($('btnPublicarApr')) {
      $('btnPublicarApr').onclick = async () => {
        const asm = getSelectedAsm();
        if (!asm) return ATA.toast('Crie uma assembleia primeiro.', 'warn');
        try {
          await ATA.apiPost('publicar_apreciacao', {
            assembleia_id: asm.id,
            aberta: true,
            prazo: $('inpAprPrazo').value.trim(),
            resumo: $('inpAprResumo').value.trim(),
            ata_texto_final: $('txtAtaEditor').value
          });
          ATA.toast('Ata publicada para apreciação prévia no celular!', 'ok');
          await loadBootstrap(true);
          renderAtaTab();
        } catch (err) { ATA.toast(err.message, 'bad'); }
      };
    }
    if ($('btnFecharApr')) {
      $('btnFecharApr').onclick = async () => {
        const asm = getSelectedAsm();
        if (!asm) return;
        try {
          await ATA.apiPost('publicar_apreciacao', { assembleia_id: asm.id, aberta: false });
          ATA.toast('Prazo de apreciação prévia encerrado.', 'ok');
          await loadBootstrap(true);
          renderAtaTab();
        } catch (err) { ATA.toast(err.message, 'bad'); }
      };
    }
    if ($('btnCopiarZapApr')) {
      $('btnCopiarZapApr').onclick = async () => {
        const asm = getSelectedAsm();
        if (!asm) return ATA.toast('Crie uma assembleia primeiro.', 'warn');
        const base = ((st.boot.config && st.boot.config.publicUrl) || (location.origin + location.pathname.replace(/admin\/.*$/, ''))).replace(/\/$/, '');
        const link = `${base}/?apreciar=${asm.numero_ata}`;
        const prazo = $('inpAprPrazo').value.trim() || 'até sábado às 21h';
        const resumo = $('inpAprResumo').value.trim();
        const msg = `Boa tarde, irmãos! 🙌\nSegue a *Ata nº ${asm.numero_ata}* (${asm.titulo}) para apreciação prévia.\n\n`
          + (resumo ? `*Resumo rápido:*\n${resumo}\n\n` : '')
          + `📲 *Leia direto no celular (sem baixar PDF)* e clique em *"Li e estou de acordo"* ou envie seu parecer ${prazo}:\n${link}\n\n`
          + `Na próxima assembleia não haverá leitura integral da ata, carecendo apenas de apoio e votação.\nDeus abençoe! 🙌`;
        try { await navigator.clipboard.writeText(msg); ATA.toast('Mensagem de apreciação copiada para o WhatsApp!', 'ok', 4500); } catch (_) { prompt('Copie a mensagem:', msg); }
      };
    }
    if ($('btnImprimirManual')) {
      $('btnImprimirManual').onclick = () => {
        const html = $('manualContent').innerHTML;
        const w = window.open('', '_blank');
        w.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Manual Operacional — Assembleias IBJP</title><style>@page{size:A4;margin:16mm}body{font-family:Poppins,Arial,sans-serif;font-size:10.5pt;line-height:1.5;color:#182230}button{display:none !important}h2,h3{color:#8B1E1A}table{width:100%;border-collapse:collapse;font-size:9.5pt}th,td{border:1px solid #CBD5E1;padding:6px;text-align:left}</style></head><body>${html}</body></html>`);
        w.document.close();
        w.focus();
        setTimeout(() => w.print(), 300);
      };
    }
    if ($('btnNovoPerfil')) $('btnNovoPerfil').onclick = () => openPerfilModal(null);
    if ($('btnNovoOperador')) $('btnNovoOperador').onclick = () => openOperadorModal(null);
    if ($('btnMinhaSenha')) $('btnMinhaSenha').onclick = () => openChangePassModal(false);

    // Fluxo "Esqueci minha senha" (OTP por e-mail restrito aos perfis autorizados)
    const showRecMsg = (txt, cls) => {
      const m = $('msgRecup');
      if (!txt) { m.style.display = 'none'; return; }
      m.className = 'alert ' + (cls || 'info');
      m.textContent = txt;
      m.style.display = 'flex';
    };
    if ($('btnAbrirRecuperar')) {
      $('btnAbrirRecuperar').onclick = () => {
        $('frmLogin').style.display = 'none';
        $('boxRecuperar').style.display = 'block';
        $('recLogin').value = $('inpLogin').value.trim();
        showRecMsg('');
      };
    }
    if ($('btnVoltarLogin')) {
      $('btnVoltarLogin').onclick = () => {
        $('boxRecuperar').style.display = 'none';
        $('frmLogin').style.display = 'block';
      };
    }
    if ($('btnPedirOtpAdmin')) {
      $('btnPedirOtpAdmin').onclick = async () => {
        showRecMsg('');
        const login = $('recLogin').value.trim();
        if (!login) return showRecMsg('Informe seu login ou e-mail.', 'bad');
        try {
          const res = await ATA.apiPost('request_password_reset', { login });
          showRecMsg(res.message || 'Código enviado!', 'ok');
          $('boxRecPasso2').style.display = 'block';
        } catch (err) {
          showRecMsg(err.message, 'bad');
        }
      };
    }
    if ($('btnConfirmarOtpAdmin')) {
      $('btnConfirmarOtpAdmin').onclick = async () => {
        showRecMsg('');
        try {
          await ATA.apiPost('confirm_password_reset', {
            login: $('recLogin').value.trim(),
            otp: ATA.onlyDigits($('recOtp').value),
            new_password: $('recNova').value
          });
          ATA.toast('Senha redefinida com sucesso! Faça login com sua nova senha.', 'ok', 5000);
          $('boxRecuperar').style.display = 'none';
          $('frmLogin').style.display = 'block';
          $('inpLogin').value = $('recLogin').value.trim();
          $('inpPass').value = '';
        } catch (err) {
          showRecMsg(err.message, 'bad');
        }
      };
    }
    $('inpBuscaMesario').oninput = renderMesarioTab;
    $('inpBuscaMembro').oninput = renderMembrosTab;
    $('frmConfig').onsubmit = saveConfigForm;
    $('txtAtaEditor').oninput = renderAtaPreview;

    $('btnCopiarLinkZap').onclick = async () => {
      const asm = getSelectedAsm();
      if (!asm) return;
      const base = (st.boot.config && st.boot.config.publicUrl) || (location.origin + location.pathname.replace(/admin\/.*$/, ''));
      const link = `${base.replace(/\/$/, '')}/?pin=${asm.codigo_sessao_pin}`;
      const msg = `*${(st.boot.config && st.boot.config.churchName) || 'IBJP'}*\n${asm.titulo} (Ata nº ${asm.numero_ata})\n\nAcesse para registrar presença e votar:\n${link}\n\nCódigo da sessão: *${asm.codigo_sessao_pin}*`;
      try { await navigator.clipboard.writeText(msg); ATA.toast('Convite + Link com PIN copiado para o WhatsApp!', 'ok'); } catch (_) { prompt('Copie o convite:', msg); }
    };

    $('btnGerarRascunho').onclick = async () => {
      const asm = getSelectedAsm();
      if (!asm) return ATA.toast('Crie primeiro uma assembleia (+ Nova Assembleia) para gerar o rascunho da Ata!', 'warn', 5000);
      try {
        const res = await ATA.apiPost('gerar_rascunho_ata', { assembleia_id: asm.id });
        $('txtAtaEditor').value = res.texto;
        renderAtaPreview();
        ATA.toast('Rascunho gerado no padrão histórico da IBJP!', 'ok');
      } catch (err) { ATA.toast(err.message, 'bad'); }
    };

    $('btnRevisarIa').onclick = async () => {
      const texto = $('txtAtaEditor').value.trim();
      if (!texto) return ATA.toast('Gere ou escreva o rascunho da Ata antes de revisar com IA.', 'warn');
      try {
        const res = await ATA.apiPost('revisar_ata_ia', { texto });
        $('txtAtaEditor').value = res.texto;
        renderAtaPreview();
        ATA.toast(`Texto revisado com Gemini (${res.engine})! Confira antes de salvar.`, 'ok', 5000);
      } catch (err) { ATA.toast(err.message, 'bad', 6000); }
    };

    $('btnSalvarTextoAta').onclick = async () => {
      const asm = getSelectedAsm();
      if (!asm) return ATA.toast('Crie primeiro uma assembleia para salvar o texto da Ata.', 'warn', 5000);
      try {
        await ATA.apiPost('save_assembleia', { id: asm.id, ata_texto_final: $('txtAtaEditor').value });
        ATA.toast('Texto da Ata salvo!', 'ok');
        await loadBootstrap(true);
      } catch (err) { ATA.toast(err.message, 'bad'); }
    };

    $('btnEmitirPdf').onclick = () => {
      const asm = getSelectedAsm();
      if (!asm) return ATA.toast('Crie primeiro uma assembleia para emitir o PDF com Hash SHA-256.', 'warn', 5000);
      if (asm.ata_travada) return ATA.toast('Esta Ata já está assinada e travada!', 'warn', 5000);
      const aprs = (st.boot.apreciacoes || []).filter(x => x.assembleia_id === asm.id);
      const conc = aprs.filter(x => x.tipo === 'concordancia').length;
      const pend = aprs.filter(x => x.tipo === 'parecer' && x.status === 'pendente').length;
      const foiPublicada = Boolean(asm.apreciacao_publicada_em || asm.apreciacao_aberta);

      const avisoHtml = pend > 0
        ? `<div class="alert bad" style="margin-bottom:12px"><i class="bi bi-exclamation-octagon-fill" style="font-size:18px"></i><div><strong>Atenção:</strong> existem <strong>${pend} parecer(es) pendente(s)</strong> enviados pela membresia na Apreciação Prévia! Revise-os antes de emitir o PDF Oficial definitivo.</div></div>`
        : (!foiPublicada
          ? `<div class="alert warn" style="margin-bottom:12px"><i class="bi bi-exclamation-triangle-fill" style="font-size:18px"></i><div><strong>Aviso de Conferência:</strong> esta Ata ainda <strong>não foi publicada</strong> para Apreciação Prévia no WhatsApp. Se ela ainda vai ser lida/aprovada na próxima assembleia, prefira emitir como <em>Rascunho de Conferência</em> ou publique primeiro a Apreciação Prévia!</div></div>`
          : `<div class="alert ok" style="margin-bottom:12px"><i class="bi bi-check-circle-fill" style="font-size:18px"></i><div><strong>Apreciação Prévia verificada:</strong> ${conc} leitura(s) confirmada(s) e <strong>0 pareceres pendentes</strong>.</div></div>`);

      openModal(`Emitir PDF com SHA-256 — Ata nº ${asm.numero_ata}`, `
        ${avisoHtml}
        <p style="margin:0 0 12px;font-size:13px;color:var(--txt2)">Esta Ata já passou pela <strong>revisão/apreciação</strong> e foi <strong>aprovada em assembleia</strong> para assinatura definitiva no Gov.br?</p>
        <div style="display:flex;flex-direction:column;gap:8px">
          <button type="button" class="btn ok lg block" id="btnConfPdfOficial"><i class="bi bi-shield-check"></i> Sim, já foi revisada/aprovada — Emitir PDF OFICIAL</button>
          <button type="button" class="btn block" id="btnConfPdfRascunho"><i class="bi bi-file-earmark-text"></i> Ainda não — Emitir apenas PDF de RASCUNHO (conferência)</button>
          <button type="button" class="btn ghost sm" id="btnConfPdfCancelar">Cancelar e voltar para revisar</button>
        </div>
      `);
      const disparar = async (modo) => {
        closeModal();
        try {
          const res = await ATA.apiPost('gerar_pdf_ata', {
            assembleia_id: asm.id,
            ata_texto_final: $('txtAtaEditor').value,
            modo_emissao: modo
          });
          ATA.toast(`PDF (${modo === 'oficial' ? 'OFICIAL' : 'RASCUNHO'}) + SHA-256 gerado (${res.hash_conteudo_sha256.slice(0, 12)}...)!`, 'ok', 6000);
          await loadBootstrap(true);
          renderAtaTab();
        } catch (err) { ATA.toast(err.message, 'bad', 6000); }
      };
      $('btnConfPdfOficial').onclick = () => disparar('oficial');
      $('btnConfPdfRascunho').onclick = () => disparar('rascunho');
      $('btnConfPdfCancelar').onclick = closeModal;
    };

    // Upload guiado de PDF assinado no Gov.br (Passo 1 Secretária, Passo 2 Final + Trava + Backup, Passo 3 Cartório)
    const bindUploadAssinado = (btnId, inpId, etapa) => {
      if (!$(btnId) || !$(inpId)) return;
      $(btnId).onclick = () => {
        if (!getSelectedAsm()) return ATA.toast('Selecione uma assembleia primeiro.', 'warn');
        $(inpId).value = '';
        $(inpId).click();
      };
      $(inpId).onchange = async () => {
        const asm = getSelectedAsm();
        const file = $(inpId).files && $(inpId).files[0];
        if (!asm || !file) return;
        if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') return ATA.toast('Selecione um arquivo PDF (.pdf).', 'bad');
        if (file.size > 15 * 1024 * 1024) return ATA.toast('PDF muito grande (máximo 15 MB).', 'bad');
        if (etapa === 'final' && !confirm(`Confirmar arquivamento do PDF FINAL assinado (Secretária + Pastor) da Ata nº ${asm.numero_ata}?\n\nO sistema vai:\n1) Renomear e salvar em 02_Atas_Assinadas_GovBr\n2) Enviar cópia de backup automática por e-mail\n3) TRAVAR esta Ata contra edições acidentais.`)) return;
        const b64 = await new Promise((resolve, reject) => {
          const rd = new FileReader();
          rd.onload = () => resolve(String(rd.result || ''));
          rd.onerror = () => reject(new Error('Erro ao ler arquivo PDF.'));
          rd.readAsDataURL(file);
        });
        try {
          const res = await ATA.apiPost('upload_pdf_assinado', {
            assembleia_id: asm.id,
            etapa,
            file_base64: b64,
            file_name: file.name
          });
          const extraBk = res.backup_emails_enviados ? ` · Backup enviado p/ ${res.backup_emails_enviados} e-mail(s)!` : '';
          ATA.toast(`Salvo como ${res.file_name}${res.ata_travada ? ' · Ata TRAVADA ✓' : ''}${extraBk}`, 'ok', 6500);
          await loadBootstrap(true);
          renderAtaTab();
        } catch (err) { ATA.toast(err.message, 'bad', 6500); }
      };
    };
    bindUploadAssinado('btnSubirPdfSec', 'inpPdfSec', 'secretaria');
    bindUploadAssinado('btnSubirPdfFinal', 'inpPdfFinal', 'final');
    bindUploadAssinado('btnSubirPdfCartorio', 'inpPdfCartorio', 'cartorio');

    if ($('btnEnviarPastorZap')) {
      $('btnEnviarPastorZap').onclick = () => {
        const asm = getSelectedAsm();
        if (!asm || !asm.pdf_assinado_sec_url) return;
        const msg = [
          `⛪ *IBJP — Assinatura da Ata nº ${asm.numero_ata}*`,
          `Graça e paz, *${asm.presidente_nome || 'Pastor'}*! 🙌`,
          '',
          `Já assinei a *Ata nº ${asm.numero_ata}* (${asm.titulo}) no Gov.br.`,
          '',
          `📄 *1. Toque aqui para baixar o PDF (já com a minha assinatura):*`,
          asm.pdf_assinado_sec_url,
          '',
          `✍️ *2. Depois entre no Assinador Gov.br gratuito e assine o mesmo arquivo:*`,
          'https://assinador.iti.br',
          '',
          `Assim que assinar, pode me enviar o arquivo final aqui no WhatsApp que eu já arquivo e travo a Ata no sistema! Deus abençoe.`
        ].join('\n');
        ATA.openWhatsApp(msg);
      };
    }

    if ($('btnCriarPastasBackup')) {
      $('btnCriarPastasBackup').onclick = async () => {
        try {
          const res = await ATA.apiPost('executar_backup_drive', {});
          ATA.toast(`Pastas no Drive verificadas e backup "${res.backup_name}" criado com sucesso!`, 'ok', 6000);
          if (res.drive_folder_url) window.open(res.drive_folder_url, '_blank', 'noopener');
        } catch (err) { ATA.toast(err.message, 'bad', 6000); }
      };
    }

    $('btnImprimirLocal').onclick = () => {
      const asm = getSelectedAsm();
      const cfg = (st.boot && st.boot.config) || {};
      const hashTxt = (asm && asm.hash_conteudo_sha256) ? `Ata nº ${asm.numero_ata} (${cfg.shortName || 'IBJP'}) · SHA-256: ${asm.hash_conteudo_sha256}` : '';
      const html = $('boxPreviewAta').innerHTML;
      const w = window.open('', '_blank');
      w.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Ata ${asm ? asm.numero_ata : ''} — ${ATA.escH(cfg.shortName || 'IBJP')}</title><style>@page{size:A4;margin:18mm 16mm 22mm 16mm;@bottom-center{content:"${ATA.escH(hashTxt)}";font-family:monospace;font-size:7.5pt;color:#475467;}}body{font-family:${ATA.escH((cfg.ataLayout && cfg.ataLayout.fonteDocumento) || 'Arial')},sans-serif;font-size:${Number((cfg.ataLayout && cfg.ataLayout.tamanhoFontePt) || 11)}pt;line-height:1.45;color:#111}img{max-height:52px}.page-break{page-break-before:always;border-top:0 !important;padding-top:0 !important}.pdf-footer-hash{display:none}@media screen{.pdf-footer-hash{display:block}}</style></head><body>${html}</body></html>`);
      w.document.close();
      w.focus();
      setTimeout(() => w.print(), 350);
    };

    if (ATA.getAdminToken()) {
      await loadBootstrap(false);
    }

    st.pollTimer = setInterval(() => {
      if (ATA.getAdminToken() && !document.hidden && ['assembleia', 'mesario'].includes(st.activeTab)) {
        loadBootstrap(true);
      }
    }, 6000);
  });
})();
