# STATUS E CONTEXTO DO PROJETO — ASSEMBLEIAS & ATAS IBJP

**Última atualização:** 22/12/2026  
**Versão em Produção:** `v1.4.0` (Frontend GitHub Pages + Backend Google Apps Script **verificado ao vivo**)  
**Igreja:** Igreja Batista no Jardim Paulista (IBJP) — Av. Pacaembú, 696 · Jardim Paulista · Várzea Paulista/SP  
**Custo recorrente:** R$ 0,00/mês

---

## 1. Links & Recursos Oficiais de Produção

| Recurso | Endereço / Identificação |
| :--- | :--- |
| **App do Membro (PWA & Apreciação Prévia)** | `https://ibjp-ata.github.io/` |
| **Painel da Secretaria & Modo Mesário** | `https://ibjp-ata.github.io/admin/` |
| **Telão 16:9 ao Vivo (Projetor)** | `https://ibjp-ata.github.io/telao/` |
| **Manual Ilustrado Online (Imprimir / PDF)** | `https://ibjp-ata.github.io/manual/` |
| **Repositório GitHub (Branch `main`)** | `https://github.com/ibjp-ata/ibjp-ata.github.io` |
| **Conta Google Dedicada (Planilha / Drive / Gmail / AI Studio)** | `ibjp.secretaria@gmail.com` |
| **Google Apps Script Web App (`/exec`)** | `https://script.google.com/macros/s/AKfycbxi0y7ALF-VLT3U72-RJsjMUeCboWLUYB0iPgVMNrx7qb_m9EuZAr2apQipsdK7JkXC-A/exec` |
| **Gemini API Key (gratuita)** | Salva em `ScriptProperties` da conta `ibjp.secretaria@gmail.com` (modo `Automático Gratuito` priorizando *Flash-Lite*) |

---

## 2. O que está implementado e em produção (`v1.4.0`)

- **Segurança, Concorrência & Validade Jurídica (`AGENT.md`):**
  - `LockService.getScriptLock()` (`25s`) + `SpreadsheetApp.flush()` + `CacheService` (`4s`) + até 5 retentativas com jitter (`site/shared/core.js`) para 60–100 membros votando simultaneamente.
  - **Voto Secreto com Sigilo Absoluto:** `token_controle_unico = SHA256(assembleia_id|pauta_id|membro_id|salt_pauta)` — bloqueia voto duplo (inclusive Celular + Mesário ou Mesário A + Mesário B no mesmo milissegundo) sem nunca vincular nome/CPF à opção escolhida.
  - **PDF Oficial com Hash SHA-256 nativo** (`Utilities.computeDigest`) no rodapé, Papel Timbrado com Logo da IBJP (ou Texto Puro Cartorário), Quadro de Assinaturas (Gov.br/ICP-Brasil), Anexo I (Presença Auditável) e Anexo II (Apuração).
- **Gestão Operacional da Secretaria:**
  - **Rol de Membros:** download de **Modelo Excel**, importação CSV, cálculo automático de maioridade civil (18+ — Art. 10 § único do Estatuto) e proteção contra exclusão de membros que já constam em atas (orienta usar *Inativo*).
  - **Importador 1-Clique do PDF da Tesouraria (`site/shared/pdf-financeiro.js`):** lê totais da página 2 direto no navegador (**0 tokens de IA**), executa prova real matemática e gera os **5 valores por extenso** prontos para a Ata (com fallback Gemini IA para fotos/PDF escaneado).
  - **Rito Parlamentar Batista:** *Proponente*, *Apoiamento*, *Anotações da Discussão*, *Proposta Substitutiva*, *Deixar sobre a mesa* e tipo *Informativo (sem votação)* para avisos de última hora.
  - **Apreciação Prévia no Celular (`?apreciar=NNN`):** leitura sem baixar PDF + 1 toque (*Li e estou de acordo* / *Sugerir correção*) + mensagem pronta para WhatsApp.
  - **Perfis Personalizados & Convite de Senha Temporária:** RBAC com proteção da cota Gmail (100/dia) + modal de convite com senha temporária (`IBJP-XXXXXX`), emojis oficiais e botões **Enviar no WhatsApp** / **Copiar Mensagem**.
- **Ciclo de Vida da Ata, Gov.br, Trava & Backup (`v1.3.0`):**
  - **Checklist de Pré-Emissão** ao clicar em *Emitir PDF com SHA-256* (mostra leituras/pareceres pendentes e separa PDF Oficial vs Rascunho).
  - **Cartão Guiado Assinatura Fácil Gov.br (`assinador.iti.br`):** upload com renomeação automática (`1_ASSINADA_SECRETARIA`, `2_FINAL_ASSINADA_GOVBR`, `3_CERTIDAO_CARTORIO_RCPJ`), botão WhatsApp para o Pastor, **Trava Imutável da Ata** (destrave apenas por Admin com motivo em Auditoria).
  - **Pastas Automáticas no Google Drive por ano** (`Atas Oficiais IBJP/<ANO>/01..03` + `Backup_Planilha_Anual`), compartilhamento automático em Somente Leitura, **E-mail HTML Institucional de Backup** com PDF anexado (Cópia 2) e gatilho de **Backup Mensal da Planilha**.
- **Modo Teste / Simulação (`v1.4.0`):**
  - Checkbox `🧪 Assembleia de Teste / Simulação` em `+ Nova Assembleia` (`numero_ata = 0`, não altera `proximoNumeroAta`), selo visual em todas as telas/PDF e botão **Excluir Teste e Limpar Dados** (exclusivo para testes — assembleias oficiais são permanentes) preservando o registro transparente no Log de Auditoria.

---

## 3. Vídeos Publicados no YouTube (Playlist: *Sistemas e Desenvolvimentos*)

1. **Visão Geral do Sistema (16:9 · 1m48s):** https://youtu.be/G77GR0VlbXM
2. **Treinamento da Secretaria (16:9 · 2m37s):** https://youtu.be/IR75b0DhGWo
3. **Como Votar pelo Celular (`#Shorts` 9:16 · 58s):** https://youtube.com/shorts/8GwwrnJW_9s
4. **Assinatura Gov.br, Trava & Backup Automático (16:9 · 2m14s):** https://youtu.be/PlkJ9fSUMNU
5. **Assinatura Gov.br no Celular — Renomear Pode! (`#Shorts` 9:16 · 1m18s):** https://youtube.com/shorts/pkuqckanTeo
6. **Dinâmica Ao Vivo na Mesa + Modo Teste (16:9 · 1m42s):** https://youtu.be/Woc-G20_Dds

*Mensagens prontas por público para WhatsApp:* `tutorial-video/MENSAGENS_WHATSAPP_PRONTAS.txt`  
*Calibração de voz clonada aprovada:* `atempo=1.05` (via `studio-voz-fundador`).  
*Padrão visual para próximos vídeos (já corrigido em `tutorial-video/motor-ata.mjs`):* nunca capturar frames antes do `goto` (evita foto duplicada na tela preta de abertura) e usar `centerPresenter: true` na cena inicial de abertura para exibir **uma única foto maior e centralizada** do apresentador durante a fala inicial!

---

## 4. Manuais Ilustrados (Online + 6 PDFs A4 em `manuais/`)

- `manuais/01_Guia_Membresia_Celular_e_PC.pdf` (`https://ibjp-ata.github.io/manual/?guia=membresia`)
- `manuais/02_Guia_Mesario_Apoio_Presencial.pdf` (`https://ibjp-ata.github.io/manual/?guia=mesario`)
- `manuais/03_Guia_Secretaria_Diretoria_Admin.pdf` (`https://ibjp-ata.github.io/manual/?guia=secretaria`)
- `manuais/04_Guia_Assinatura_GovBr_e_Backup.pdf` (`https://ibjp-ata.github.io/manual/?guia=assinatura`)
- `manuais/05_Colinha_Dinamica_Ao_Vivo_Secretaria.pdf` (`https://ibjp-ata.github.io/manual/?guia=dinamica`)
- `manuais/Manual_Completo_Assembleias_IBJP.pdf` (`https://ibjp-ata.github.io/manual/`)

---

## 5. Próximos Passos (Checklist de Operação e Futuros Ajustes)

1. **Na Planilha Google oficial (`ibjp.secretaria@gmail.com`) — menu `Assembleias IBJP`:**
   - [ ] Rodar `1. Criar / verificar as 10 abas da planilha` *(garante aba `apreciacoes` e colunas `v1.4.0`)*
   - [ ] Rodar `4. Criar pastas no Drive + Backup da Planilha agora`
   - [ ] Rodar `5. Ativar Backup Mensal Automático (todo dia 1º)`
2. **No Painel (`/admin/` → `Configurações`):**
   - [ ] Cadastrar os **e-mails de backup automático** (Seção 5) e salvar
   - [ ] Conferir nomes da **Diretoria (7 cargos)**, **data de término do mandato** e **próximo nº de Ata (`291`)**
   - [ ] Criar operadores (Secretária + Diáconos/Mesários) usando o botão de convite pronto via WhatsApp
3. **Envio & Ensaio Real:**
   - [ ] Enviar as mensagens segmentadas de `tutorial-video/MENSAGENS_WHATSAPP_PRONTAS.txt` para Secretária, Pastor, Mesários e Mídia
   - [ ] Fazer um ensaio completo usando **`🧪 Assembleia de Teste / Simulação`** (testar Gemini IA, Telão, Mesário, Gov.br e limpar o teste no final)
   - [ ] Coletar feedback real da secretária após o ensaio para eventuais ajustes finos (`v1.4.1+`)
4. **Projeto Futuro (Opcional):**
   - [ ] Módulo/integração dedicada de Cadastro Completo de Membresia (se desejarem evoluir além do Rol atual)
   - [ ] Avaliação da `MINUTA_REFORMA_ESTATUTO_IBJP.md` pela diretoria/advogado OAB

---

## 6. Regras Permanentes do Repositório (LGPD & Segurança)
- **NUNCA commitar** dados reais da igreja (`atas-exemplos/`, `estatuto/`, `financeiro exemplos/`, `data/db-local.json`, `data/secrets-local.json`, arquivos `.mp4`/`.wav`/`.pdf` de demonstração — todos mantidos no `.gitignore`).
- **Para futuros vídeos/prints:** usar sempre `tutorial-video/demo-seed.json` (100% dados fictícios).
