/**
 * App do Membro (PWA) — Sistema de Assembleias e Atas IBJP
 * Fluxo: QR Code/Link -> Identificação (CPF + Nascimento + PIN ou OTP) -> Presença Auditável -> Votação ao Vivo
 */
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const state = {
    pub: null,
    session: ATA.getMemberSession(),
    votedMap: {}, // { pauta_id: { recibo_token, timestamp_brasilia, sigilo_garantido } }
    pendingVote: null,
    pollTimer: null
  };

  // Carrega recibos locais desta sessão para exibir ao membro após recarregar
  function loadLocalReceipts(asmId) {
    try {
      const raw = sessionStorage.getItem('ata-ibjp-recibos:' + asmId);
      state.votedMap = raw ? JSON.parse(raw) : {};
    } catch (_) {
      state.votedMap = {};
    }
  }

  function saveLocalReceipts(asmId) {
    try {
      sessionStorage.setItem('ata-ibjp-recibos:' + asmId, JSON.stringify(state.votedMap));
    } catch (_) {}
  }

  // Tema Claro / Escuro
  function initThemeToggle() {
    const btn = $('btnTema');
    const syncIcon = () => {
      const t = document.documentElement.getAttribute('data-tema') || 'claro';
      btn.innerHTML = t === 'escuro' ? '<i class="bi bi-sun-fill"></i>' : '<i class="bi bi-moon-stars"></i>';
    };
    syncIcon();
    btn.addEventListener('click', () => {
      const cur = document.documentElement.getAttribute('data-tema') || 'claro';
      const next = cur === 'escuro' ? 'claro' : 'escuro';
      document.documentElement.setAttribute('data-tema', next);
      try { localStorage.setItem('ata-ibjp-tema', next); } catch (_) {}
      syncIcon();
    });
  }

  // Máscara de CPF em tempo real
  function initInputs() {
    $('inpCpf').addEventListener('input', e => {
      e.target.value = ATA.formatCPF(e.target.value);
    });
    $('inpPin').addEventListener('input', e => {
      e.target.value = ATA.onlyDigits(e.target.value).slice(0, 6);
    });
    $('inpOtp').addEventListener('input', e => {
      e.target.value = ATA.onlyDigits(e.target.value).slice(0, 6);
    });

    // Pré-preenche código da sessão vindo do QR Code / Link (?pin=291405)
    const params = new URLSearchParams(location.search);
    const pinUrl = ATA.onlyDigits(params.get('pin') || '').slice(0, 6);
    if (pinUrl) $('inpPin').value = pinUrl;

    // Atalhos de teste no modo simulador local
    const isLocal = location.hostname === '127.0.0.1' || location.hostname === 'localhost';
    if (isLocal) {
      $('boxDemoLocal').style.display = 'block';
      const fillDemo = (cpf, nasc) => {
        $('inpCpf').value = ATA.formatCPF(cpf);
        $('inpNasc').value = nasc;
        if (!$('inpPin').value) $('inpPin').value = '291405';
      };
      $('btnDemoAdulto').onclick = () => fillDemo('11144477735', '1975-05-10');
      $('btnDemoSec').onclick = () => fillDemo('52998224725', '1980-08-22');
      $('btnDemoMenor').onclick = () => fillDemo('39053344705', '2011-04-18');
    }
  }

  function showLoginError(msg) {
    const el = $('errLoginMembro');
    if (!msg) {
      el.style.display = 'none';
      el.textContent = '';
      return;
    }
    el.innerHTML = `<i class="bi bi-exclamation-triangle-fill"></i><div>${ATA.escH(msg)}</div>`;
    el.style.display = 'flex';
  }

  function renderPublicHeader() {
    const pub = state.pub;
    if (!pub) return;
    if (pub.branding) {
      ATA.applyBranding(pub.branding);
      $('txtIgrejaNome').textContent = `Assembleias ${pub.branding.shortName || 'IBJP'}`;
      $('txtIgrejaSub').textContent = `${pub.branding.churchName || 'Igreja Batista no Jardim Paulista'} · ${pub.branding.cityState || 'Várzea Paulista/SP'}`;
      if (pub.branding.logoLight) $('imgLogo').src = pub.branding.logoLight;
    }

    const asm = pub.assembleia;
    const chip = $('chipStatus');
    const chipTxt = $('chipStatusTxt');

    if (!asm) {
      chip.className = 'status-chip off';
      chipTxt.textContent = 'Sem assembleia';
      $('secAssembleia').style.display = 'none';
      $('secLoginMembro').style.display = 'none';
      $('secAreaMembro').style.display = 'none';
      $('secSemSessao').style.display = 'block';
      return;
    }

    $('secAssembleia').style.display = 'block';
    const tipoLabel = asm.tipo === 'extraordinaria' ? 'Extraordinária' : 'Ordinária';
    $('bdgAta').textContent = asm.modo_teste ? '🧪 TESTE / SIMULAÇÃO · SEM VALIDADE JURÍDICA' : `Ata nº ${asm.numero_ata} · ${tipoLabel}`;
    $('bdgAta').className = asm.modo_teste ? 'badge warn' : 'badge brand';
    const modLabels = { presencial: 'Presencial', hibrida: 'Híbrida', online: 'Online' };
    $('bdgModalidade').textContent = modLabels[asm.modalidade] || asm.modalidade;
    $('txtAsmTitulo').textContent = asm.titulo;

    $('txtAsmMeta').innerHTML = [
      `<span><i class="bi bi-calendar3"></i> ${ATA.escH(ATA.fmtDateBR(asm.data_assembleia))}</span>`,
      asm.hora_1a_chamada ? `<span><i class="bi bi-clock"></i> 1ª ch.: ${ATA.escH(asm.hora_1a_chamada)}${asm.hora_2a_chamada ? ` · 2ª ch.: ${ATA.escH(asm.hora_2a_chamada)}` : ''}</span>` : '',
      asm.presidente_nome ? `<span><i class="bi bi-person-badge"></i> ${ATA.escH(asm.presidente_nome)}</span>` : ''
    ].filter(Boolean).join('');

    // Quórum estatutário (Art. 5º § 5º / Art. 6º)
    const totalAtivos = Number(pub.membros_ativos_total || 0);
    const presentes = Number(asm.presencas_count || 0);
    const q1Min = Number((pub.estatuto && pub.estatuto.quorum1aMin) || 0);
    const pctAtivos = totalAtivos > 0 ? Math.min(100, Math.round((presentes / totalAtivos) * 100)) : 0;

    $('boxQuorum').style.display = 'block';
    $('txtQuorumNum').textContent = `${presentes} membro${presentes === 1 ? '' : 's'}`;
    $('txtQuorumMeta').textContent = totalAtivos > 0 ? `de ${totalAtivos} ativos (${pctAtivos}%)` : '';
    const fill = $('barQuorum');
    fill.style.width = `${pctAtivos}%`;
    const atingiu1a = q1Min > 0 && presentes >= q1Min;
    fill.className = 'prog-fill' + (atingiu1a ? ' ok' : '');
    const qBdg = $('txtQuorumBadge');
    if (atingiu1a) {
      qBdg.className = 'badge ok';
      qBdg.textContent = `Quórum 1ª ch. atingido (mín. ${q1Min})`;
    } else {
      qBdg.className = 'badge warn';
      qBdg.textContent = `1ª ch.: mín. ${q1Min} · 2ª ch.: ${asm.tipo === 'extraordinaria' ? `mín. ${pub.estatuto.quorum2aExtraMin}` : 'qualquer nº'}`;
    }

    // Modo de validação da assembleia
    const isOtp = asm.modo_validacao === 'otp_email';
    $('bdgModoValidacao').textContent = isOtp ? 'CPF + Código OTP (E-mail)' : 'CPF + Nascimento + PIN';
    $('grpNasc').style.display = isOtp ? 'none' : 'flex';
    $('inpNasc').required = !isOtp;
    $('grpPin').style.display = isOtp ? 'none' : 'flex';
    $('inpPin').required = !isOtp;
    $('grpOtp').style.display = isOtp ? 'block' : 'none';

    if (asm.status === 'aberta') {
      chip.className = 'status-chip';
      chipTxt.textContent = 'Assembleia Aberta';
      $('secSemSessao').style.display = 'none';
      // Verifica se sessão salva pertence a esta assembleia
      if (state.session && state.session.assembleia_id === asm.id) {
        $('secLoginMembro').style.display = 'none';
        $('secAreaMembro').style.display = 'flex';
        renderMemberArea();
      } else {
        if (state.session && state.session.assembleia_id !== asm.id) {
          state.session = null;
          ATA.setMemberSession(null);
        }
        $('secLoginMembro').style.display = 'block';
        $('secAreaMembro').style.display = 'none';
      }
    } else {
      chip.className = asm.status === 'agendada' ? 'status-chip warn' : 'status-chip off';
      chipTxt.textContent = asm.status === 'agendada' ? 'Agendada' : 'Encerrada';
      $('secLoginMembro').style.display = 'none';
      $('secAreaMembro').style.display = 'none';
      $('secSemSessao').style.display = 'block';
      $('txtSemSessaoTit').textContent = asm.status === 'agendada'
        ? 'Assembleia agendada — aguardando abertura'
        : `Assembleia encerrada (Ata nº ${asm.numero_ata})`;
      $('txtSemSessaoDesc').textContent = asm.status === 'agendada'
        ? 'Assim que o Pastor Presidente abrir a sessão no painel, esta tela liberará o check-in automaticamente.'
        : 'A sessão foi concluída. Abaixo estão os dados de integridade caso o PDF oficial já tenha sido emitido.';
      const boxHash = $('boxHashEncerrada');
      if (asm.hash_conteudo_sha256) {
        boxHash.style.display = 'block';
        boxHash.innerHTML = `<div class="alert ok"><i class="bi bi-shield-check" style="font-size:18px"></i><div style="word-break:break-all"><strong>Documento Auditável Emitido</strong><br>Hash SHA-256: <span class="recibo-code">${ATA.escH(asm.hash_conteudo_sha256)}</span>${asm.pdf_url ? `<br><a href="${ATA.escH(asm.pdf_url)}" target="_blank" rel="noopener" style="font-weight:700">Abrir PDF Oficial no Drive</a>` : ''}</div></div>`;
      } else {
        boxHash.style.display = 'none';
      }
    }
  }

  function renderMemberArea() {
    const s = state.session;
    const pub = state.pub;
    if (!s || !pub || !pub.assembleia) return;

    $('txtMemNome').textContent = s.membro.nome_completo;
    const ageBdg = s.membro.maior_18
      ? 'Maior de 18 anos (pleno direito de voto)'
      : 'Menor de 18 anos (Art. 10 Estatuto aplicável)';
    $('txtMemMeta').textContent = `CPF ${s.membro.cpf_mascarado} · ${s.membro.cargo_igreja || 'Membro'} · ${ageBdg}`;

    if (s.ja_presente) {
      $('boxPresencaPendente').style.display = 'none';
      $('boxPresencaConfirmada').style.display = 'flex';
      $('txtPresencaTs').textContent = s.presenca_timestamp
        ? `Registrada em ${s.presenca_timestamp.replace('T', ' às ').slice(0, 22)} (Horário de Brasília)`
        : 'Confirmada no quórum oficial da assembleia.';
    } else {
      $('boxPresencaPendente').style.display = 'block';
      $('boxPresencaConfirmada').style.display = 'none';
      if (pub.estatuto && pub.estatuto.exigirGeolocalizacao) {
        $('chkGeo').checked = true;
      }
    }

    renderPautas();
  }

  function renderPautas() {
    const s = state.session;
    const pautas = (state.pub && state.pub.pautas) || [];
    const wrap = $('listaPautas');

    if (!pautas.length) {
      wrap.innerHTML = '<div class="card" style="text-align:center;color:var(--mut)">Nenhuma pauta cadastrada na ordem do dia ainda.</div>';
      return;
    }

    const regraLabels = {
      maioria_simples: 'Maioria Simples',
      maioria_absoluta: 'Maioria Absoluta',
      dois_tercos: 'Quórum 2/3 (Estatuto)',
      aclamacao: 'Aclamação'
    };

    wrap.innerHTML = pautas.map(p => {
      const isAberta = p.status === 'aberta';
      const isEncerrada = p.status === 'encerrada';
      const isSecreto = p.tipo_voto === 'secreto';
      const isInfo = p.tipo_voto === 'informativo';
      const jaVotou = (s.pautas_votadas || []).includes(p.id) || Boolean(state.votedMap[p.id]);
      const bloqueadoMenor = Boolean(p.somente_maiores_18) && !s.membro.maior_18;

      const badges = [
        isAberta ? '<span class="badge ok"><i class="bi bi-broadcast"></i> Votação Aberta</span>'
          : isEncerrada ? '<span class="badge mut"><i class="bi bi-lock-fill"></i> Encerrada</span>'
          : '<span class="badge warn"><i class="bi bi-hourglass-split"></i> Aguardando</span>',
        isInfo ? '<span class="badge info"><i class="bi bi-info-circle"></i> Informativo</span>'
          : isSecreto ? '<span class="badge brand"><i class="bi bi-shield-lock-fill"></i> Voto Secreto</span>'
          : '<span class="badge info"><i class="bi bi-hand-index-thumb"></i> Voto Aberto</span>',
        !isInfo ? `<span class="badge mut">${ATA.escH(regraLabels[p.regra_aprovacao] || p.regra_aprovacao)}</span>` : '',
        p.somente_maiores_18 ? '<span class="badge warn">18+ (Art. 10)</span>' : ''
      ].filter(Boolean).join('');

      let bodyHtml = '';
      if (isInfo) {
        bodyHtml = '<div class="alert info"><i class="bi bi-info-circle-fill"></i><div>Item apenas informativo — não exige votação.</div></div>';
      } else if (jaVotou) {
        const rec = state.votedMap[p.id];
        bodyHtml = `<div class="recibo-box"><i class="bi bi-check-circle-fill" style="font-size:20px"></i><div><strong>Voto computado com sucesso!</strong>${rec && rec.recibo_token ? ` · Recibo: <span class="recibo-code">${ATA.escH(rec.recibo_token)}</span>` : ''}<br><span style="font-size:11.5px">${isSecreto ? 'Sigilo garantido: seu CPF não está vinculado à opção escolhida.' : 'Voto registrado na apuração da pauta.'}</span></div></div>`;
      } else if (isAberta) {
        if (!s.ja_presente) {
          bodyHtml = '<div class="alert warn"><i class="bi bi-exclamation-circle-fill"></i><div>Confirme sua <strong>presença</strong> acima para liberar o voto nesta pauta.</div></div>';
        } else if (bloqueadoMenor) {
          bodyHtml = '<div class="alert warn"><i class="bi bi-shield-exclamation"></i><div>Conforme <strong>Art. 10, Parágrafo Único do Estatuto</strong>, esta matéria exige maioridade civil (18 anos).</div></div>';
        } else {
          bodyHtml = `<div class="opt-list">${(p.opcoes || []).map((op, idx) => `
            <button type="button" class="opt-btn" data-vote-pauta="${ATA.escH(p.id)}" data-vote-idx="${idx}">
              <span>${ATA.escH(op)}</span>
              <span class="circle"></span>
            </button>
          `).join('')}</div>`;
        }
      }

      // Se encerrada (ou se aberta e já votou), mostra apuração agregada (sem nunca expor identidade em voto secreto)
      if (!isInfo && (isEncerrada || (isAberta && jaVotou))) {
        const tot = Number(p.total_votos || 0);
        const bars = (p.opcoes || []).map(op => {
          const n = Number((p.contagem && p.contagem[op]) || 0);
          const pct = tot > 0 ? Math.round((n / tot) * 100) : 0;
          return `<div class="res-row"><div class="res-lbl"><span>${ATA.escH(op)}</span><span>${n} voto${n === 1 ? '' : 's'} (${pct}%)</span></div><div class="prog-track"><div class="prog-fill${isEncerrada ? ' ok' : ''}" style="width:${pct}%"></div></div></div>`;
        }).join('');
        bodyHtml += `<div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--linha)"><div style="font-size:11.5px;font-weight:700;color:var(--mut);text-transform:uppercase">Apuração ${isEncerrada ? 'Final' : 'Parcial'} · ${tot} voto${tot === 1 ? '' : 's'}</div>${bars}</div>`;
      }

      return `
        <article class="pauta-card${isAberta ? ' aberta' : ''}">
          <div class="pauta-badges">${badges}</div>
          <h3 class="pauta-tit">${ATA.escH(p.ordem)}. ${ATA.escH(p.titulo)}</h3>
          ${p.descricao ? `<p class="pauta-desc">${ATA.escH(p.descricao)}</p>` : ''}
          ${bodyHtml}
        </article>
      `;
    }).join('');

    wrap.querySelectorAll('[data-vote-pauta]').forEach(btn => {
      btn.addEventListener('click', () => {
        const pId = btn.dataset.votePauta;
        const oIdx = Number(btn.dataset.voteIdx);
        const pauta = pautas.find(x => x.id === pId);
        if (!pauta || !pauta.opcoes[oIdx]) return;
        openVoteModal(pauta, pauta.opcoes[oIdx]);
      });
    });
  }

  function openVoteModal(pauta, opcao) {
    state.pendingVote = { pauta, opcao };
    $('mvPautaTit').textContent = `${pauta.ordem}. ${pauta.titulo}`;
    $('mvOpcao').textContent = opcao;
    const isSec = pauta.tipo_voto === 'secreto';
    $('mvSigiloInfo').className = isSec ? 'alert ok' : 'alert info';
    $('mvSigiloInfo').innerHTML = isSec
      ? '<i class="bi bi-shield-lock-fill" style="font-size:18px"></i><div><strong>Votação Secreta:</strong> seu CPF/nome <u>nunca</u> será gravado junto à opção escolhida. Apenas um token anônimo impede voto duplo.</div>'
      : '<i class="bi bi-info-circle-fill" style="font-size:18px"></i><div><strong>Votação Aberta:</strong> voto computado na apuração oficial desta assembleia.</div>';
    $('modalVoto').classList.add('on');
    $('modalVoto').setAttribute('aria-hidden', 'false');
  }

  function closeVoteModal() {
    state.pendingVote = null;
    $('modalVoto').classList.remove('on');
    $('modalVoto').setAttribute('aria-hidden', 'true');
  }

  async function confirmPendingVote() {
    if (!state.pendingVote || !state.session) return;
    const { pauta, opcao } = state.pendingVote;
    const btn = $('mvConfirmar');
    btn.disabled = true;
    try {
      const res = await ATA.apiPost('registrar_voto', {
        member_token: state.session.member_token,
        pauta_id: pauta.id,
        opcao_escolhida: opcao
      });
      if (!state.session.pautas_votadas.includes(pauta.id)) {
        state.session.pautas_votadas.push(pauta.id);
        ATA.setMemberSession(state.session);
      }
      state.votedMap[pauta.id] = {
        recibo_token: res.recibo_token,
        timestamp_brasilia: res.timestamp_brasilia,
        sigilo_garantido: res.sigilo_garantido
      };
      saveLocalReceipts(state.session.assembleia_id);
      closeVoteModal();
      ATA.toast(`Voto computado! Recibo: ${res.recibo_token}`, 'ok', 5000);
      await refreshPublicState(true);
    } catch (err) {
      if (/expirada/i.test(err.message)) {
        state.session = null;
        ATA.setMemberSession(null);
        closeVoteModal();
        renderPublicHeader();
      }
      ATA.toast(err.message, 'bad', 5000);
    } finally {
      btn.disabled = false;
    }
  }

  async function handleLoginSubmit(e) {
    e.preventDefault();
    showLoginError('');
    const asm = state.pub && state.pub.assembleia;
    if (!asm) return showLoginError('Nenhuma assembleia aberta no momento.');

    const cpf = ATA.onlyDigits($('inpCpf').value);
    if (!ATA.validateCPF(cpf)) return showLoginError('CPF inválido. Confira os 11 dígitos digitados.');

    const payload = {
      assembleia_id: asm.id,
      cpf,
      data_nascimento: $('inpNasc').value,
      codigo_sessao_pin: ATA.onlyDigits($('inpPin').value),
      otp_codigo: ATA.onlyDigits($('inpOtp').value)
    };

    const btn = $('btnEntrarMembro');
    btn.disabled = true;
    try {
      const res = await ATA.apiPost('member_auth', payload);
      state.session = {
        assembleia_id: asm.id,
        member_token: res.member_token,
        membro: res.membro,
        ja_presente: Boolean(res.ja_presente),
        presenca_timestamp: res.presenca_timestamp || '',
        pautas_votadas: res.pautas_votadas || []
      };
      ATA.setMemberSession(state.session);
      loadLocalReceipts(asm.id);
      ATA.toast(`Bem-vindo(a), ${res.membro.nome_completo}!`, 'ok');
      renderPublicHeader();
    } catch (err) {
      showLoginError(err.message);
    } finally {
      btn.disabled = false;
    }
  }

  async function handleRequestOtp() {
    showLoginError('');
    const asm = state.pub && state.pub.assembleia;
    const cpf = ATA.onlyDigits($('inpCpf').value);
    if (!ATA.validateCPF(cpf)) return showLoginError('Informe um CPF válido antes de solicitar o código OTP.');
    try {
      const res = await ATA.apiPost('member_request_otp', { assembleia_id: asm.id, cpf });
      ATA.toast(res.message || 'Código enviado!', 'ok', 6000);
    } catch (err) {
      showLoginError(err.message);
    }
  }

  async function handleConfirmPresence() {
    if (!state.session) return;
    const btn = $('btnConfirmarPresenca');
    btn.disabled = true;
    try {
      const [ip, geo] = await Promise.all([
        ATA.detectPublicIp(),
        $('chkGeo').checked ? ATA.requestGeoLocation(3200) : Promise.resolve({ latitude: '', longitude: '' })
      ]);
      const res = await ATA.apiPost('registrar_presenca', {
        member_token: state.session.member_token,
        ip_address: ip,
        user_agent: navigator.userAgent || '',
        latitude: geo.latitude,
        longitude: geo.longitude
      });
      state.session.ja_presente = true;
      state.session.presenca_timestamp = (res.presenca && res.presenca.timestamp_brasilia) || '';
      ATA.setMemberSession(state.session);
      ATA.toast(res.already ? 'Sua presença já estava registrada!' : 'Presença confirmada com sucesso!', 'ok', 4500);
      await refreshPublicState(true);
    } catch (err) {
      if (/expirada/i.test(err.message)) {
        state.session = null;
        ATA.setMemberSession(null);
        renderPublicHeader();
      }
      ATA.toast(err.message, 'bad', 5000);
    } finally {
      btn.disabled = false;
    }
  }

  async function refreshPublicState(silent) {
    try {
      state.pub = await ATA.apiGet('public_state', {}, { silent: Boolean(silent) });
      if (state.session && state.pub.assembleia && state.session.assembleia_id === state.pub.assembleia.id) {
        loadLocalReceipts(state.pub.assembleia.id);
      }
      renderPublicHeader();
    } catch (err) {
      if (!silent) ATA.toast('Erro ao conectar: ' + err.message, 'bad', 5000);
    }
  }

  function startPolling() {
    const ms = (window.ATA_IBJP_CONFIG && window.ATA_IBJP_CONFIG.POLL_INTERVAL_MS) || 5000;
    clearInterval(state.pollTimer);
    state.pollTimer = setInterval(() => {
      if (!document.hidden && !state.pendingVote) {
        refreshPublicState(true);
      }
    }, ms);
  }

  // Registra Service Worker (PWA)
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === '127.0.0.1' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  // ── APRECIAÇÃO PRÉVIA DA ATA (?apreciar=290) ────────────────────────────────
  async function loadApreciacaoView(ataParam) {
    try {
      const res = await ATA.apiGet('apreciacao_ata', ataParam ? { ata: ataParam } : {}, { silent: false });
      if (res.branding) {
        ATA.applyBranding(res.branding);
        $('txtIgrejaNome').textContent = `Assembleias ${res.branding.shortName || 'IBJP'}`;
        $('txtIgrejaSub').textContent = `${res.branding.churchName || 'Igreja Batista no Jardim Paulista'} · ${res.branding.cityState || 'Várzea Paulista/SP'}`;
        if (res.branding.logoLight) $('imgLogo').src = res.branding.logoLight;
      }
      const ata = res.ata;
      if (!ata) {
        ATA.toast('Nenhuma ata aberta para apreciação prévia no momento.', 'warn');
        return false;
      }
      $('secAssembleia').style.display = 'none';
      $('secLoginMembro').style.display = 'none';
      $('secAreaMembro').style.display = 'none';
      $('secSemSessao').style.display = 'none';
      $('secApreciacao').style.display = 'block';
      $('chipStatus').className = 'status-chip';
      $('chipStatusTxt').textContent = ata.apreciacao_aberta ? 'Apreciação Aberta' : 'Apreciação Encerrada';

      $('aprBdgAta').textContent = `Apreciação Prévia · Ata nº ${ata.numero_ata}`;
      $('aprBdgStats').textContent = `${ata.concordancias_count || 0} leitura(s) confirmada(s)`;
      $('aprTitulo').textContent = ata.titulo || `Ata nº ${ata.numero_ata}`;
      $('aprPrazo').textContent = ata.apreciacao_prazo
        ? `Prazo para pareceres: ${ata.apreciacao_prazo}`
        : (ata.apreciacao_aberta ? 'Apreciação aberta antes da próxima assembleia.' : 'Prazo de apreciação encerrado.');

      if (ata.apreciacao_resumo) {
        $('aprResumoBox').style.display = 'flex';
        $('aprResumoBox').innerHTML = `<i class="bi bi-stars" style="font-size:18px"></i><div><strong>Resumo rápido desta Ata:</strong><br><span style="white-space:pre-line">${ATA.escH(ata.apreciacao_resumo)}</span></div>`;
      } else {
        $('aprResumoBox').style.display = 'none';
      }
      $('aprTexto').textContent = ata.ata_texto_final || 'Texto da ata ainda em preparação pela secretaria.';
      $('aprAcoesBox').style.display = ata.apreciacao_aberta ? 'block' : 'none';
      if (ata.pdf_url) {
        $('aprPdfLink').href = ata.pdf_url;
        $('aprPdfLink').style.display = 'inline-flex';
      } else {
        $('aprPdfLink').style.display = 'none';
      }
      $('secApreciacao').dataset.asmId = ata.id;
      return true;
    } catch (err) {
      ATA.toast('Erro ao carregar Ata: ' + err.message, 'bad');
      return false;
    }
  }

  function showAprMsg(txt, cls) {
    const el = $('aprMsg');
    if (!txt) { el.style.display = 'none'; return; }
    el.className = 'alert ' + (cls || 'info');
    el.textContent = txt;
    el.style.display = 'flex';
  }

  async function submitApreciacao(tipo) {
    showAprMsg('');
    const asmId = $('secApreciacao').dataset.asmId || '';
    const cpf = ATA.onlyDigits($('aprCpf').value);
    if (!ATA.validateCPF(cpf)) return showAprMsg('Informe um CPF válido (11 dígitos) cadastrado na IBJP.', 'bad');
    const comentario = tipo === 'parecer' ? $('aprComentario').value.trim() : '';
    if (tipo === 'parecer' && comentario.length < 5) return showAprMsg('Descreva brevemente o ponto que precisa de correção.', 'bad');
    try {
      const res = await ATA.apiPost('registrar_apreciacao', { assembleia_id: asmId, cpf, tipo, comentario });
      showAprMsg(res.message || 'Registrado com sucesso!', 'ok');
      ATA.toast(res.message || 'Registrado!', 'ok', 4500);
      if (tipo === 'parecer') {
        $('aprComentario').value = '';
        $('aprParecerWrap').style.display = 'none';
      }
      await loadApreciacaoView(asmId);
    } catch (err) {
      showAprMsg(err.message, 'bad');
    }
  }

  document.addEventListener('DOMContentLoaded', async () => {
    initThemeToggle();
    initInputs();
    if ($('aprCpf')) $('aprCpf').addEventListener('input', e => { e.target.value = ATA.formatCPF(e.target.value); });
    if ($('btnAprConcordo')) $('btnAprConcordo').onclick = () => submitApreciacao('concordancia');
    if ($('btnAprAbrirParecer')) $('btnAprAbrirParecer').onclick = () => { $('aprParecerWrap').style.display = 'block'; $('aprComentario').focus(); };
    if ($('btnAprEnviarParecer')) $('btnAprEnviarParecer').onclick = () => submitApreciacao('parecer');
    if ($('btnAprVoltarAsm')) $('btnAprVoltarAsm').onclick = async () => {
      $('secApreciacao').style.display = 'none';
      history.replaceState({}, '', location.pathname);
      await refreshPublicState(false);
      startPolling();
    };
    $('frmMembro').addEventListener('submit', handleLoginSubmit);
    $('btnPedirOtp').addEventListener('click', handleRequestOtp);
    $('btnConfirmarPresenca').addEventListener('click', handleConfirmPresence);
    $('btnAtualizar').addEventListener('click', () => refreshPublicState(false));
    $('btnSairMembro').addEventListener('click', () => {
      state.session = null;
      ATA.setMemberSession(null);
      renderPublicHeader();
      ATA.toast('Sessão encerrada neste aparelho.', 'ok');
    });
    $('mvFechar').addEventListener('click', closeVoteModal);
    $('mvCancelar').addEventListener('click', closeVoteModal);
    $('mvConfirmar').addEventListener('click', confirmPendingVote);
    $('modalVoto').addEventListener('click', e => { if (e.target === $('modalVoto')) closeVoteModal(); });

    const paramsInit = new URLSearchParams(location.search);
    if (paramsInit.has('apreciar')) {
      const okApr = await loadApreciacaoView(paramsInit.get('apreciar'));
      if (okApr) return;
    }
    await refreshPublicState(false);
    startPolling();
  });
})();
