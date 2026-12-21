Atue como um Arquiteto de Software Sênior, Especialista em Segurança da Informação e Analista de Requisitos Jurídicos/Cartorários.

Antes de escrever qualquer linha de código, execute uma fase rigorosa de **Descoberta, Planejamento e Arquitetura** seguindo estas etapas:

### 1. Leitura e Análise de Contexto
* Leia integralmente o arquivo de diretrizes do projeto em: `D:\Projetos 2026 Antigravity\ata-ibjp\diretriz_sistema_assembleia_igreja.md`
* Explore e analise todos os arquivos contidos na pasta: `D:\Projetos 2026 Antigravity\ata-ibjp\atas-exemplos\`
* Extraia das atas reais da igreja:
  * A estrutura padrão de cabeçalho, abertura, verificação de quórum, pautas, redação de deliberações e encerramento.
  * Os cargos oficiais que assinam os documentos (ex: Pastor Presidente, 1º/2º Secretário, Diretoria Executiva).
  * Regras implícitas de quórum ou votação (maioria simples, absoluta, escrutínio secreto) mencionadas nos textos.

### 2. Planejamento Técnico e Documentação (Artifacts / Plano de Execução)
Com base na diretriz e nas atas reais analisadas, crie um plano estruturado contendo:
1. **Arquitetura do Sistema e Stack:** Escolha a stack mais enxuta, gratuita/baixo custo e fácil de manter para ~100 usuários (ex: Next.js/React PWA + Supabase ou Python FastAPI + SQLite/PostgreSQL), justificando como será feito o tempo real (QR Code e gráficos no telão) e a geração de PDF/A com Hash SHA-256.
2. **Modelagem de Banco de Dados:** Defina o schema completo (tabelas, colunas, chaves e políticas de segurança) garantindo a separação entre **Presença Nominal** (com trilha de auditoria: CPF, IP, Timestamp, GPS, Modo Mesário) e **Voto Secreto** (anonimizado via token único sem vínculo com o CPF na tabela de votos).
3. **Motor de Geração de Ata e Relatório:** Desenhe como o sistema usará o padrão extraído de `atas-exemplos\` para preencher automaticamente o rascunho da Ata + o Anexo de Presença e Votação em PDF/A pronto para assinatura no Gov.br/ICP-Brasil.
4. **Roteiro de Implementação em Fases (Milestones):** Divida o desenvolvimento em entregas pequenas e testáveis (Fase 1: Setup e Banco -> Fase 2: Fluxo QR Code/Membro -> Fase 3: Painel Telão/Gráficos -> Fase 4: Modo Mesário e Gerador PDF/A).

### 3. Regras de Execução
* **Não crie arquivos de código-fonte ainda.**
* Apresente primeiro o resultado da análise das atas e o Plano de Arquitetura completo para minha aprovação.
* Ao final, liste eventuais dúvidas ou decisões que precisam da minha confirmação antes de iniciarmos a Fase 1.
