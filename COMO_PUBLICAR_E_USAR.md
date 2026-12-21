# Como Rodar Localmente e Publicar na Nuvem (`ibjp.secretaria@gmail.com` + GitHub Pages)

Este sistema funciona em **dois modos** com o mesmo código e **R\$ 0/mês**:
1. **Modo Local (Simulador Node.js)** — para testar presença, votação, Modo Mesário, Telão 16:9 e prévia de Ata/PDF instantaneamente no computador.
2. **Modo Nuvem (Produção)** — Planilha Google + Apps Script (`ibjp.secretaria@gmail.com`) como API com `LockService` + PDF/SHA-256 no Drive, e a pasta `site/` publicada no **GitHub Pages** (HTTPS próprio, sem faixa de aviso do Google).

---

## 1. Testar Agora no Computador (1 Clique)

Dê duplo clique em `INICIAR_ATA_IBJP.bat` (ou execute `npm start` no terminal):
* **App do Membro (PWA):** `http://127.0.0.1:3040/`
* **Painel Secretaria / Modo Mesário:** `http://127.0.0.1:3040/admin/`
* **Telão 16:9 ao Vivo:** `http://127.0.0.1:3040/telao/`

Credenciais iniciais do simulador local (alteráveis no painel):
* **Admin / Secretaria:** login `admin` · senha `ibjp2026`
* **Modo Mesário:** login `mesario` · senha `mesario2026`

---

## 2. Subir o Backend na Conta Google `ibjp.secretaria@gmail.com`

1. Acesse o Google Drive logado em **`ibjp.secretaria@gmail.com`** e crie uma nova Planilha Google chamada:
   `IBJP — Sistema de Assembleias e Atas`
2. Na planilha, abra **Extensões → Apps Script**.
3. Apague o conteúdo padrão, cole todo o código de `gas/Codigo.gs` e salve (`Ctrl + S`).
4. Recarregue a planilha no navegador. Aparecerá o menu superior **Assembleias IBJP**:
   * Clique em **1. Criar / verificar as 8 abas da planilha** (cria automaticamente `membros`, `usuarios_admin`, `assembleias`, `presencas`, `pautas`, `votos`, `auditoria`, `configuracoes`).
   * Clique em **2. Criar / resetar Admin inicial** (cria `admin` / `ibjp2026` com criptografia `HMAC-SHA256` + pepper secreto em `ScriptProperties`).
5. *(Opcional para Papel Timbrado com Logo no PDF do Drive):* faça upload de `site/assets/logo-claro.png` no Google Drive de `ibjp.secretaria@gmail.com`, copie o **ID do arquivo** na URL do Drive e cole no painel em **Configurações → ID do Logo no Google Drive**.
6. No editor do Apps Script, clique em **Implantar → Nova implantação**:
   * Tipo: **App da Web**
   * Executar como: **Eu (`ibjp.secretaria@gmail.com`)**
   * Quem pode acessar: **Qualquer pessoa** *(obrigatório para o frontend no GitHub Pages se comunicar sem tela de login Google)*.
7. Copie a URL final terminada em `/exec`.

---

## 3. Publicar o Frontend (`site/`) no GitHub Pages

1. Abra `site/shared/config.js` e cole a URL `/exec` do passo anterior em `GAS_EXEC_URL`:
   ```js
   window.ATA_IBJP_CONFIG = {
     GAS_EXEC_URL: 'https://script.google.com/macros/s/SEU_ID/exec',
     APP_VERSION: '1.0.0',
     CHURCH_SHORT: 'IBJP',
     POLL_INTERVAL_MS: 5000
   };
   ```
2. Crie um repositório no GitHub da igreja/secretaria (ex.: `ata-ibjp`), envie o conteúdo da pasta `site/` para o branch `main` e ative **Settings → Pages → Branch: main / root**.
3. Entre no Painel Admin (`/admin/`), troque imediatamente a senha inicial (`btn Senha` no topo) e preencha a URL pública do GitHub Pages em **Configurações → URL Pública** para que o **QR Code do Telão** e o link do WhatsApp apontem para o endereço oficial.

---

## 4. Fluxo no Dia da Assembleia e Registro em Cartório (Várzea Paulista/SP)

1. **Antes da Assembleia:** importe os membros ativos em **Rol de Membros → Importar CSV**, crie a nova Assembleia (Ata nº 291+) e cadastre as pautas da Ordem do Dia (incluindo o Relatório Financeiro com cálculo automático por extenso).
2. **Abertura da Sessão:** clique em **Abrir Assembleia** e abra o **Telão 16:9** no projetor (o QR Code + Código da Sessão de 6 dígitos já aparecem em tela cheia). Para membros idosos ou sem celular, um diácono/secretário opera a aba **Modo Mesário**.
3. **Votação ao Vivo:** abra e encerre cada pauta no painel; o gráfico atualiza automaticamente no Telão (votos secretos têm **sigilo absoluto** — nenhum CPF ou nome é gravado na aba `votos`).
4. **Encerramento e PDF com Hash SHA-256:**
   * Clique em **Encerrar Sessão** → aba **Ata & PDF SHA-256** → **Gerar Rascunho Padrão IBJP** (opcionalmente clique em **Revisar com Gemini IA**).
   * Revise/edite livremente e clique em **Emitir PDF com SHA-256** (salvo automaticamente na pasta `IBJP - Atas e Relatórios de Assembleias` do Drive com o Hash SHA-256 impresso no rodapé de todas as páginas).
   * Baixe o PDF, assine digitalmente via **Gov.br (Prata/Ouro)** ou **e-CPF (ICP-Brasil)** pelo **Pastor Presidente** e pelo **Secretário(a)**, e protocole eletronicamente na **Central RTDPJ Brasil** (Cartório de RCPJ de Várzea Paulista/SP).
