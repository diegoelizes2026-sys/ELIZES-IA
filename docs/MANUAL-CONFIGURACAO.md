# Manual de configuração – SEU ELIZES IA

Este é o passo a passo para colocar a plataforma no ar e ligar a unidade piloto (Centro do Aquiraz). Siga as etapas na ordem. **Nada envia mensagens a clientes até a etapa 9.**

## 1. Hospedagem

Requisitos:

- Node.js 20 ou superior.
- PostgreSQL 14 ou superior com a extensão `btree_gist` disponível. A migração executa `CREATE EXTENSION IF NOT EXISTS btree_gist`.
- Domínio com **HTTPS**, exigido pela Meta para o webhook.

Opções: VPS (Docker, ou Node + Nginx) ou plataforma gerenciada (Vercel, Render ou Railway) com Postgres gerenciado (Neon, Supabase, RDS…).

## 2. Variáveis de ambiente

Copie `.env.example` para `.env` (ou configure no painel da hospedagem):

| Variável | Como obter |
|---|---|
| `DATABASE_URL` | String de conexão do PostgreSQL |
| `APP_ENCRYPTION_KEY` | `openssl rand -base64 48`. **Guarde em local seguro e não troque**: sem ela os segredos salvos não podem ser lidos |
| `CRON_SECRET` | `openssl rand -hex 32` |
| `APP_URL` | URL pública, ex.: `https://painel.seuelizes.com.br` |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Primeiro administrador. Se a senha ficar vazia, uma senha é gerada e impressa no terminal |

Nunca coloque essas variáveis no código nem no repositório. O `.gitignore` já bloqueia os arquivos `.env*`.

## 3. Banco e primeiro acesso

```bash
npm ci
```

```bash
npm run db:migrate
```

```bash
npm run db:seed
```

```bash
npm run build && npm start
```

O seed cria a empresa e as 4 unidades (Centro do Aquiraz, Centro do Eusébio, Shopping Eusébio e Salão feminino JS Beauty). Também cria os 7 barbeiros de Aquiraz, o administrador, etiquetas, respostas rápidas, automações e 2 agentes de IA. **Tudo desativado.** Ele **não** cria serviços, preços, horários, números nem chaves, porque esses dados precisam ser reais.

Entre com o administrador e troque a senha em **Minha conta**.

## 4. Processamento em segundo plano (obrigatório)

Respostas da IA, campanhas, automações e fluxos rodam numa fila. Escolha uma opção:

- **Processo contínuo** (VPS):

  ```bash
  npm run worker
  ```

  Use `pm2`/`systemd` para mantê-lo ativo.
- **Cron externo** (hospedagem serverless): chame a cada minuto

  ```bash
  curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://SEU_DOMINIO/api/cron/tick
  ```

O webhook do WhatsApp também processa a fila logo após receber mensagens. Monitoramento: `GET /api/health`.

## 5. Backups

```bash
BACKUP_DIR=/var/backups/elizes RETENTION_DAYS=30 npm run db:backup
```

Agende o comando diariamente (cron). O arquivo sai em formato custom do `pg_dump` com permissão 600. Copie os backups para outro local, de preferência criptografado. Teste a restauração periodicamente:

```bash
pg_restore -d NOVO_BANCO arquivo.dump
```

## 6. Cadastros da unidade piloto (Unidades, Profissionais, Serviços)

1. **Unidades → Centro do Aquiraz**: endereço, fuso, antecedência mínima e janela de agendamento. A *origem da agenda* fica como **Agenda própria** enquanto o AppBarber não tiver API documentada.
2. **Serviços**: cadastre nome, duração e **preço real** de cada serviço. A IA só informa o que estiver cadastrado aqui.
3. **Profissionais**: confira os 7 barbeiros e cadastre a **jornada** de cada um (dias, horários, almoço e folgas). Sem jornada, não há horários livres.
4. **Usuários**: crie os acessos de Gerente, Recepção e Barbeiro. A senha temporária aparece uma única vez. Vincule cada barbeiro ao seu profissional.
5. Opcional: **Clientes → Importar** a base exportada do AppBarber ou de planilhas (CSV ou XLSX).

## 7. WhatsApp (Meta – API oficial)

Na Meta (developers.facebook.com / business.facebook.com):

1. Crie um **App** do tipo *Business* e adicione o produto **WhatsApp**.
2. Vincule (ou crie) a **Conta do WhatsApp Business (WABA)** e adicione o número da unidade. A verificação é por SMS ou ligação, na própria Meta. **Não existe conexão por QR Code na API oficial.**
3. Crie um **usuário do sistema** no Gerenciador de Negócios com permissões `whatsapp_business_messaging` e `whatsapp_business_management`. Gere um **token permanente**.
4. Copie o **App Secret** em *Configurações do app → Básico*.

No painel SEU ELIZES IA:

5. **Integrações → WhatsApp**: informe o token, o App Secret e o ID do app. Gere um *verify token*.
6. Em *WhatsApp → Configuração → Webhook*, na Meta:
   - URL: `https://SEU_DOMINIO/api/webhooks/whatsapp`.
   - Verify token: o mesmo informado no painel.
   - Assine o campo **messages**.
7. **WhatsApp (menu) → Adicionar número**: unidade, *Phone number ID* e *WABA ID* (ambos na tela *API Setup* da Meta). Clique em **Verificar** para confirmar com uma chamada real à Meta.
8. **Modelos de mensagem**: crie e aprove na Meta os modelos usados fora da janela de 24h (lembrete, confirmação, "sentimos sua falta"). Eles aparecem na tela WhatsApp, lidos direto da Meta.

## 8. Inteligência artificial (Claude)

1. Crie uma chave em console.anthropic.com (*API Keys*).
2. Cadastre-a em **Integrações → IA** e clique em **Testar**. A chave fica criptografada.
3. Abra **Agentes de IA → Assistente Seu Elizes**:
   - Revise instruções, horário, mensagem de boas-vindas e base de conhecimento (endereço, formas de pagamento, políticas etc.).
   - Escolha as ferramentas permitidas.
   - Use o **console de teste**: ele não envia nada ao WhatsApp e só usa ferramentas de consulta.
4. Defina o agente como padrão do número da unidade (tela WhatsApp).

## 9. Ativação do piloto

1. **Unidades → Centro do Aquiraz → Ativar.** As outras unidades continuam desligadas.
2. **Agentes de IA → Ativar** o agente de atendimento.
3. Teste com um número da equipe: saudação, consulta de horários, agendamento com confirmação, cancelamento e "falar com atendente".
4. **Automações**: revise e ative as rotinas desejadas (lembretes, pós-atendimento). Promoções e fluxos de marketing só podem ser ativados após **aprovação** de Gerente ou Administrador.
5. **CRM / Campanhas**: a "Operação Cliente de Volta" segue o caminho *Rascunho → Preparar → Aprovar → Iniciar*. Ela só alcança clientes com consentimento de marketing, respeitando a frequência máxima.

## 10. Ambiente de testes (homologação)

Use um banco separado:

```bash
npm run db:seed-test -- --confirmo-ambiente-de-teste
```

O comando cria clientes `[TESTE]`, marcados e bloqueados para envio. Ele não executa com `NODE_ENV=production`.

## 11. Integrações externas (API REST)

Em **API e Webhooks**, crie chaves com escopo mínimo. A chave aparece uma vez só. A documentação dos endpoints está em `docs/INTEGRACOES.md`.

## Checklist rápido

- [ ] HTTPS, `.env` e backups diários
- [ ] Worker ou cron ativo (`/api/health` ok)
- [ ] Serviços, preços e jornadas reais do Aquiraz
- [ ] Meta: app, WABA, número, token permanente, webhook verificado, modelos aprovados
- [ ] Chave do Claude testada, agente revisado e testado
- [ ] Unidade piloto e agente ativados; teste ponta a ponta com número da equipe
