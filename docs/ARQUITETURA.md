# Arquitetura – SEU ELIZES IA

## Visão geral

```
 WhatsApp (Meta Cloud API) ──webhook──► /api/webhooks/whatsapp ─► Conversas/Mensagens ─► Fila (Job)
                                                                                         │
 Painel (Next.js, React)  ◄── Server Actions ──► lib/* (regras) ◄── worker (npm run worker / /api/cron/tick)
                                                    │                     ├─ ai.reply       → Agente IA (Claude, ferramentas)
                                                    ▼                     ├─ campaign.send  → envios em lotes
                                               PostgreSQL                 ├─ automations.run→ rotinas
                                                                          ├─ flow.event / flows.scheduled → fluxos
                                                                          └─ appbarber.sync → (aguarda documentação)
 Sistemas externos ── Bearer se_… ──► /api/v1/* (REST)
```

- **Next.js 15 (App Router) + React 19 + TypeScript + Tailwind**. O tema é escuro, nas cores preto, branco e laranja (#F36B00).
- **PostgreSQL + Prisma**. O esquema está em `prisma/schema.prisma` e as migrações em `prisma/migrations`.
- **Processamento assíncrono**: tabela `Job` reivindicada com `FOR UPDATE SKIP LOCKED`, o que permite vários workers com segurança. Há novas tentativas com espera crescente e chave única contra duplicidade.
- **Multiempresa**: toda entidade de negócio pertence a uma `Organization`. Usuários enxergam só a própria empresa e, se não forem administradores, só as unidades liberadas (`UserUnit`).

## Pastas

| Caminho | Conteúdo |
|---|---|
| `src/app/(app)/*` | Telas do painel (server components) e `actions.ts` (server actions com checagem de permissão e auditoria) |
| `src/app/api/*` | Webhook do WhatsApp, cron, saúde, exportação de relatórios, API REST v1 |
| `src/lib/booking.ts`, `availability.ts` | Motor de agenda: horários livres, validação, criação, remarcação, cancelamento e conclusão |
| `src/lib/whatsapp.ts`, `conversations.ts` | Envio oficial (janela de 24h, modelos, consentimento, frequência, descadastro, duplicidade) e recebimento |
| `src/lib/ai/assistant.ts`, `ai/tools.ts` | Agentes de IA: prompt do agente, regras fixas, ferramentas, histórico de execução |
| `src/lib/flows.ts`, `automations.ts` | Fluxos visuais e rotinas de relacionamento |
| `src/lib/crm.ts`, `campaigns.ts` | Operação Cliente de Volta e campanhas com aprovação |
| `src/lib/metrics.ts`, `reports.ts`, `export.ts` | Indicadores, relatórios, PDF e Excel |
| `src/lib/auth.ts`, `permissions.ts`, `audit.ts`, `crypto.ts` | Sessões, perfis, auditoria, criptografia |
| `tests/` | Testes automatizados (Vitest) em banco PostgreSQL separado |

## Regras de negócio garantidas pelo sistema

- **Agendamentos sem conflito.** São três camadas:
  - Validação da jornada, folga, almoço e duração.
  - Transação `SERIALIZABLE`.
  - Restrição `EXCLUDE USING gist` no banco: o mesmo profissional não pode ter dois horários sobrepostos ativos. Ela vale até com várias requisições simultâneas e é testada.
- **Agendamento ≠ faturamento.** Receita confirmada é a tabela `Visit`, criada só ao concluir o atendimento com o valor recebido. Agendamentos aparecem como *estimado*.
- **A IA nunca inventa nem confirma sozinha.**
  - Horários, serviços e preços vêm das ferramentas.
  - `criar_agendamento` exige `cliente_confirmou=true`.
  - A confirmação ao cliente só é enviada depois que o sistema grava o agendamento.
  - A IA não vê nem altera agendamentos de outros clientes.
  - As regras fixas (`FIXED_RULES`) valem para todos os agentes.
- **Humano assume, IA para.** Com `humanControl=true`, a IA não responde, nem durante um processamento em andamento: ela verifica isso a cada rodada. Só o atendente responsável escreve.
- **WhatsApp oficial, com regras:**
  - Fora da janela de 24h, só modelos aprovados.
  - Marketing só com consentimento, no máximo 1 a cada 7 dias.
  - Quem pediu “SAIR” nunca recebe.
  - Clientes de teste nunca recebem.
  - `dedupeKey` impede mensagens duplicadas.
  - Sem credenciais, o envio fica registrado como **falhou**, nunca como enviado.
- **Promoções e campanhas exigem aprovação** de Gerente ou Administrador. Fluxos que enviam promoções também.
- **Unidade piloto.** IA e automações só agem em unidades com `enabled=true`.

## Segurança e LGPD

- Senhas com bcrypt (custo 12).
- Sessão em cookie `httpOnly` e `SameSite=Lax`, `Secure` em produção. No banco fica só o hash SHA-256 do token.
- Login com limite de tentativas.
- Perfis e permissões em `permissions.ts`. Escopo por unidade em todas as consultas e ações.
- **Segredos** (tokens da Meta, App Secret, chave do Claude, credenciais do AppBarber):
  - Criptografados com AES-256-GCM (`APP_ENCRYPTION_KEY`).
  - Nunca enviados ao navegador: o painel mostra só o mascaramento.
  - Nunca gravados no código.
- Chaves da API REST: só o hash é guardado, e a chave é exibida uma única vez.
- O webhook valida a assinatura `X-Hub-Signature-256` com o App Secret.
- Auditoria (`AuditLog`) de toda operação relevante: usuário, IA, sistema, webhook ou chave de API.
- LGPD:
  - Consentimento com data e origem.
  - Descadastramento automático por palavra-chave.
  - Anonimização do cliente (administrador).
  - Acesso mínimo por perfil e backups criptografáveis.
- Cabeçalhos `X-Frame-Options`, `nosniff` e `Referrer-Policy`.

## Por que Messages API (e não Managed Agents) para a IA

As ferramentas da IA acessam diretamente o banco da agenda. Também é preciso interromper a resposta no momento em que um humano assume, registrar cada chamada de ferramenta e bloquear ferramentas por agente. Por isso o laço de ferramentas é controlado pelo próprio sistema (Messages API com ferramentas `strict`). O modelo padrão é `claude-opus-5-5` com raciocínio configurável por agente. O fallback em caso de recusa fica ativo (`server-side-fallback`).

## Testes automatizados

`npm test` executa 61 testes.

| Área | O que é testado |
|---|---|
| Agenda | Consulta de horários livres; folga, almoço e bloqueios; agendamento duplicado sequencial e **simultâneo**; restrição do banco; remarcação e cancelamento; separação por unidade; faturamento só após conclusão |
| WhatsApp | Envio sem configuração registrado como falha; duplicidade; janela de 24h; consentimento; descadastramento; dados de teste bloqueados; webhook idempotente; identificação do cliente com e sem o 9º dígito; assinatura do webhook e handshake |
| Conversas e IA | Humano assume e a IA para; ferramentas da IA (confirmação obrigatória, unidade desabilitada, dados de outro cliente, cancelamento autorizado); sem chave → atendimento humano |
| Agentes | Palavras de transferência, horário, agente desativado, ferramentas por agente, regras fixas e base de conhecimento |
| Números e fluxos | Vários números por unidade; fluxos (palavra-chave → etiqueta e transferência, execução única por evento, eventos de agendamento, falha registrada) |
| CRM e campanhas | Segmentação; elegibilidade com aprovação e sem envio duplicado; atribuição de receita recuperada |
| Segurança e exportação | Permissões; segredos criptografados; AppBarber sem simulação; API REST (chaves, escopos, isolamento entre empresas, mesmas regras de agenda); PDF e Excel; auditoria |
