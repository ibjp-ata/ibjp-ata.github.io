# Diretriz de Projeto: Sistema de Assembleia Digital, Presença e Votação com Validade Jurídica

## 1. Contexto e Objetivo do Projeto
* **Organização:** Igreja Batista filiada à Convenção Batista Brasileira (CBB), localizada em Várzea Paulista/SP.
* **Porte:** Aproximadamente 60 a 100 membros ativos.
* **Objetivo:** Desenvolver um aplicativo web (PWA) próprio para gerenciar assembleias presenciais, híbridas e online, permitindo o registro de presença via QR Code, votação ao vivo (com gráficos em tempo real) e emissão de relatórios auditáveis com validade jurídica para registro em cartório.

---

## 2. Embasamento Jurídico e Regras Cartorárias (Várzea Paulista/SP)

### 2.1. Legislação Federal
* **MP 2.200-2/2001 (Art. 10, § 2º):** Valida meios eletrônicos privados de comprovação de autoria e integridade de documentos, desde que admitidos pelas partes como válidos (previsto no Estatuto ou Regimento Interno).
* **Lei 14.063/2020:** Dispõe sobre o uso de assinaturas eletrônicas em interações com entes públicos, classificando a assinatura via Gov.br (Prata/Ouro) como assinatura eletrônica avançada.

### 2.2. Exigências do Cartório Local (RCPJ de Várzea Paulista/SP)
* **Órgão:** Oficial de Registro de Imóveis, Títulos e Documentos e Civil de Pessoa Jurídica da Comarca de Várzea Paulista (subordinado às Normas de Serviço da Corregedoria Geral da Justiça de São Paulo - CGJ-SP, Capítulo XVIII).
* **Protocolo Digital:** Envio obrigatório via Central RTDPJ Brasil / CDT-SP (não protocolar em mídia física no balcão).
* **Formato dos Arquivos:** Padrão **PDF/A** (arquivamento de longo prazo) com assinaturas digitais incorporadas no próprio arquivo (padrão PAdES).
* **Assinaturas Exigidas:**
  * **Ata e Requerimento:** Assinatura eletrônica qualificada (**Certificado Digital ICP-Brasil / e-CPF**) ou assinatura avançada pelo **Gov.br (nível Prata ou Ouro)** do **Pastor Presidente** e do **Secretário(a)**, verificável no portal VALIDAR (ITI).
  * **Lista de Presença dos Membros:** Não exige certificado ICP-Brasil individual dos membros. Aceita relatório eletrônico anexo com trilha de auditoria, desde que o Presidente e o Secretário assinem digitalmente o documento principal atestando a veracidade e o quórum.
* **Requisito Estatutário:** O Estatuto da igreja deve conter cláusula autorizando assembleias híbridas/virtuais e o uso de sistema eletrônico próprio para presença e votação. *(Nota: Caso o estatuto atual seja omisso, a assembleia de reforma estatutária deve ocorrer de forma presencial).*

---

## 3. Fluxo Operacional (Modelo Híbrido)

1. **Pré-Assembleia (Secretaria):**
   * Cadastro/atualização da base de membros ativos (Nome Completo, CPF, Data de Nascimento, WhatsApp/E-mail, Status).
   * Criação da assembleia no painel administrativo com pautas de votação (definindo se o voto é aberto ou secreto) e geração do **QR Code / Link único** da sessão.
2. **Durante a Assembleia (Presencial e Online):**
   * Projeção do QR Code no telão do templo e envio do link no grupo oficial/chat para membros online.
   * O membro lê o QR Code no celular, informa o CPF e valida o acesso via código PIN/OTP (enviado no WhatsApp/E-mail) ou dado de confirmação.
   * O membro confirma presença e vota nas pautas abertas.
   * **Painel ao Vivo (Telão):** Exibe o contador de quórum e gráficos de barras da apuração em tempo real (sem expor a identidade do votante em pautas de escrutínio secreto).
   * **Modo Mesário (Contingência):** Tela restrita para a equipe da secretaria/diáconos registrarem presença e voto de membros idosos ou sem celular/internet no momento, gravando no log o usuário do mesário responsável.
3. **Pós-Assembleia e Registro:**
   * O sistema encerra a sessão e gera automaticamente o **Relatório de Presença e Apuração em PDF/A**, contendo os logs de auditoria e um **Hash SHA-256** no rodapé de todas as páginas para garantir integridade.
   * O Secretário redige a Ata formal, anexa o Relatório do sistema e o Edital de Convocação.
   * O **Pastor Presidente** e o **Secretário(a)** assinam os documentos finais via **Gov.br (Prata/Ouro)** ou **e-CPF**.
   * Protocolo eletrônico na Central RTDPJ Brasil.

---

## 4. Requisitos Técnicos e Arquitetura para Desenvolvimento

### 4.1. Stack Recomendada (Baixo Custo e Alta Adesão)
* **Frontend:** PWA (Progressive Web App) em React / Next.js ou HTML/JS responsivo (dispensa publicação na App Store/Google Play; acesso direto pelo navegador via câmera/QR Code).
* **Backend & Banco de Dados:** Supabase ou Firebase (planos gratuitos atendem perfeitamente 100 usuários) ou Python (FastAPI/Flask) + PostgreSQL/SQLite.
* **Tempo Real (Gráficos/Telão):** WebSockets ou Supabase Realtime.
* **Geração de PDF/A e Criptografia:** Biblioteca `pdf-lib` (Node.js) ou `ReportLab` / `WeasyPrint` (Python) + módulo nativo `crypto` / `hashlib` para cálculo do **SHA-256**.

### 4.2. Pilares de Segurança e Trilha de Auditoria (Backend)
* **Autenticação (2FA):** Validação cruzada entre CPF pré-cadastrado na base de membros ativos + envio de Token OTP (WhatsApp API ou E-mail).
* **Logs Obrigatórios em Cada Ação (Presença e Voto):**
  * ID e CPF do Membro
  * Timestamp exato (sincronizado via NTP - horário de Brasília)
  * Endereço IP e User-Agent (navegador/dispositivo)
  * Geolocalização (opcional/solicitada via navegador para comprovar presença física no templo)
  * Identificador de registro via "Modo Mesário" (quando aplicável)
* **Separação de Voto Secreto:**
  * Tabela `presencas` registra nominalmente quem participou.
  * Tabela `votos` registra apenas a opção escolhida, o ID da pauta e um *hash/token* anônimo de controle (que impede voto duplo sem vincular o CPF à escolha feita).

---

## 5. Estrutura Inicial de Banco de Dados (Sugestão para o Agente de IA)

* `membros`: `id`, `nome_completo`, `cpf` (único), `telefone_whatsapp`, `email`, `data_nascimento`, `status_ativo` (boolean), `perfil` (`membro`, `mesario`, `admin`).
* `assembleias`: `id`, `titulo`, `data_hora_inicio`, `data_hora_fim`, `modalidade` (`presencial`, `hibrida`, `online`), `token_qrcode`, `status` (`agendada`, `aberta`, `encerrada`), `hash_pdf_final`.
* `presencas`: `id`, `assembleia_id`, `membro_id`, `timestamp`, `ip_address`, `user_agent`, `latitude`, `longitude`, `registrado_por_mesario_id` (nullable).
* `pautas`: `id`, `assembleia_id`, `titulo`, `descricao`, `tipo_voto` (`aberto`, `secreto`), `opcoes_json`, `status` (`aguardando`, `aberta`, `encerrada`).
* `votos`: `id`, `pauta_id`, `opcao_escolhida`, `timestamp`, `token_controle_unico` (garante 1 voto por membro presente sem expor `membro_id` em votação secreta).

---

## 6. Próximos Passos (Prompt/Tarefas para Continuar com Agente de IA)
1. **Modelagem e Setup:** Inicializar o projeto (Frontend PWA + Banco de Dados) e criar as tabelas descritas na Seção 5.
2. **Fluxo do Membro:** Desenvolver a tela de leitura de QR Code, validação de CPF + código OTP, botão de confirmação de presença e tela de votação.
3. **Painel do Telão (Admin):** Criar a visualização em tempo real do QR Code, lista/contador de quórum e gráficos dinâmicos das pautas.
4. **Modo Mesário:** Implementar tela rápida de busca de membro para registro assistido na secretaria.
5. **Gerador de Relatório Jurídico:** Criar script de exportação em PDF/A contendo resumo da assembleia, lista de presença com dados de auditoria (IP, data/hora), resultado das votações e carimbo do **Hash SHA-256** no rodapé.
6. **Adequação Estatutária:** Redigir minuta de cláusula estatutária para aprovação na próxima assembleia presencial da igreja.
