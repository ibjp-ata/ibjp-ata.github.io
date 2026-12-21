# AGENT.md — Regras Permanentes e Contexto do Projeto (ata-ibjp)

## 1. Identidade e Objetivo do Projeto
* **Sistema:** Aplicativo Web (PWA / Web App) de gestão de assembleias presenciais, híbridas e online para a **Igreja Batista (IBJP - filiada à CBB)** em **Várzea Paulista/SP** (~60 a 100 membros ativos).
* **Meta Principal:** Registrar presença via QR Code, executar votações ao vivo (com gráficos no telão) e gerar relatórios auditáveis em **PDF** com **Hash SHA-256**, prontos para assinatura digital (Gov.br Prata/Ouro ou e-CPF ICP-Brasil) e protocolo no Cartório de RCPJ de Várzea Paulista.
* **Conta e Hospedagem:** Conta dedicada da secretaria (`ibjp.secretaria@gmail.com`) utilizando o ecossistema Google (Apps Script + Google Sheets + Google Docs) integrado ao GitHub.
* **Referências Obrigatórias no Workspace:**
  * `diretriz_sistema_assembleia_igreja.md` (Especificação funcional e jurídica).
  * `atas-exemplos/` (Modelos reais de atas da igreja — respeitar o padrão histórico de redação, abertura, quórum, cargos e encerramento).
  * `D:\Projetos 2026 Antigravity\calendario-ibjp` (Referência de identidade visual: logo, paleta de cores, layout responsivo PC/celular e estrutura de integração Apps Script + GitHub + IA).

---

## 2. Regras Inegociáveis de Arquitetura e Negócio
1. **Sigilo Absoluto em Votação Secreta:**
   * **NUNCA** vincular `membro_id` ou `cpf` diretamente à opção escolhida na aba/tabela `votos` quando a pauta for secreta.
   * Usar controle via `token_controle_unico` (hash/token descartável emitido após validar presença) para impedir voto duplo mantendo o anonimato do voto.
2. **Controle de Concorrência (Google Apps Script):**
   * Como o Apps Script tem limite de execuções simultâneas (~30 threads), **toda escrita** nas abas `presencas` e `votos` deve usar obrigatoriamente `LockService.getScriptLock()` (`tryLock`) para enfileirar requisições de 60 a 100 membros votando ao mesmo tempo sem perda ou sobrescrita de dados.
3. **Trilha de Auditoria Jurídica (MP 2.200-2/2001):**
   * Todo registro na aba/tabela `presencas` deve salvar obrigatoriamente: `membro_id`, `timestamp` (horário oficial de Brasília), `ip_address`, `user_agent` e, quando disponível, `latitude`/`longitude` ou `registrado_por_mesario_id`.
4. **Conformidade Cartorária e Integridade (CGJ-SP / Várzea Paulista):**
   * Os documentos exportados para registro devem ser gerados em PDF com cálculo nativo de **Hash SHA-256** via `Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, ...)` impresso no rodapé de todas as páginas.
   * Não implementar certificado digital ICP-Brasil individual para os 100 membros; o fluxo oficial é híbrido (membros validam no app via CPF + OTP/PIN; Pastor Presidente e Secretário assinam o PDF final externamente via Gov.br ou e-CPF).
5. **Contingência Presencial (Modo Mesário):**
   * Sempre manter uma interface simplificada para a mesa da secretaria registrar presença/voto de membros idosos ou sem celular no momento, gravando no log o ID do mesário operador.
6. **Acesso sem Atrito (PWA / Web App Responsivo):**
   * O sistema deve rodar direto no navegador móvel via leitura de QR Code ou link (sem exigir instalação na Play Store/App Store), mantendo a mesma identidade visual do projeto `calendario-ibjp`.

---

## 3. Protocolo de Economia de Tokens e Eficiência (Para o Agente)
* **Não reescrever arquivos inteiros:** Ao editar código existente, aplique apenas diffs/alterações pontuais ou edite somente o módulo específico da tarefa atual.
* **Desenvolvimento Incremental:** Trabalhe estritamente uma fase/tarefa por vez. Não crie arquivos futuros nem bibliotecas não solicitadas.
* **Respostas Diretas e Objetivas:** Evite explicações longas ou repetir o contexto deste arquivo. Mostre o plano curto, execute a alteração e liste apenas os arquivos criados/modificados.
* **Idioma:** Toda a interface do usuário (UI), mensagens de erro, documentos gerados (PDF/Atas) e comunicação no chat devem ser em **Português do Brasil (pt-BR)**.
