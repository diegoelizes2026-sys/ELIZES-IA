# SEU ELIZES IA

Plataforma própria de atendimento inteligente, automação comercial, recuperação de clientes e agendamento para as unidades da Seu Elizes:

- Barbearia Seu Elizes – Centro do Aquiraz (unidade piloto)
- Barbearia Seu Elizes – Centro do Eusébio
- Barbearia Seu Elizes – Shopping Eusébio
- Salão feminino JS Beauty

O painel reúne as unidades e a visão consolidada do administrador.

> **Situação real das integrações.** O sistema funciona por completo com a agenda própria.
> Para enviar e receber mensagens e para a IA responder, é preciso cadastrar as credenciais oficiais:
> Meta / WhatsApp Business Platform e a chave da API do Claude.
>
> O **AppBarber** não tem documentação pública de API. A integração está preparada (configuração, teste de conexão, registro de erros), mas nenhuma operação foi inventada. Veja [docs/INTEGRACOES.md](docs/INTEGRACOES.md).

## Módulos

| Módulo | O que faz |
|---|---|
| Painel | KPIs de atendimento: mensagens recebidas e enviadas, clientes atendidos, agendamentos pela IA, conversão, agentes ativos, números conectados. KPIs da barbearia: clientes ativos e inativos, recuperados, faturamento confirmado e estimado. Gráficos diários, semanais e mensais, com filtros por unidade, período, profissional e campanha. |
| Conversas (livechat) | Caixa de entrada em tempo quase real, com filtros: novas, com a IA, aguardando funcionário, em atendimento, finalizadas. Busca por nome ou telefone; filtro por unidade, atendente e etiqueta. Ações: assumir (a IA para de responder), transferir, devolver para a IA ou outro agente, finalizar. Também: etiquetas, respostas rápidas e ficha do cliente. |
| Agentes de IA | Vários agentes, cada um com nome, descrição, personalidade, instruções, objetivo, unidade, horário, mensagem de boas-vindas e de fora do horário, regras e palavras de transferência, base de conhecimento, ferramentas habilitadas, modelo e nível de raciocínio. Agentes podem ser criados, editados, duplicados, ativados e desativados. Inclui console de teste e histórico de execuções (ferramentas, tokens, resultado). |
| WhatsApp | Vários números por unidade pela Cloud API oficial. Mostra status, qualidade, verificação real na Meta, modelos aprovados (lidos da WABA), URL do webhook, QR Code wa.me e histórico de conexão e erros. |
| Automações | **Fluxos visuais** (gatilho → ações ordenadas). Gatilhos: nova mensagem, novo cliente, cliente sem retornar, agendamento confirmado ou cancelado, cliente sem resposta. Ações: enviar mensagem, acionar agente IA, adicionar etiqueta, transferir, registrar cliente, iniciar recuperação. **Rotinas** de relacionamento: lembrete, confirmação, pós-atendimento, avaliação Google, aniversário, ausente, inativo, retorno, VIP, promoção (com aprovação). |
| Cliente de Volta (CRM) | Faixas de 15, 30, 45, 60, 90 e 150+ dias sem visita, por unidade, com potencial de retorno e consentimento. |
| Campanhas | “SENTIMOS SUA FALTA” e outras: desconto, preço promocional, validade, serviços. Fluxo: rascunho → lista de elegíveis → **aprovação da gestão** → envio em lotes → resultados (resposta, agendamento, retorno, receita recuperada). |
| Agenda | Visões de dia, semana e mês; status Agendado, Confirmado, Concluído, Cancelado, Não compareceu. Valida jornada, folgas, almoço e duração. Conflitos são impedidos por restrição no banco. |
| Profissionais, Serviços, Unidades, Clientes | Cadastro completo. Transferência de profissional entre unidades com autorização do administrador. Importação CSV/XLSX. LGPD: consentimento, descadastramento e anonimização. |
| Financeiro | Faturamento **confirmado** vem só de atendimentos concluídos. Valores **estimados** vêm de agendamentos e nunca contam como receita. |
| Relatórios | Geral, atendimento e conversão, agentes de IA, atendentes, recuperação, profissionais, unidades, agendamentos, financeiro. Exportação em PDF e Excel. |
| Usuários, Auditoria, API | Perfis: Administrador, Gerente, Recepção, Barbeiro. Acesso por unidade. Registro de quem fez cada operação. API REST com chaves e escopos. |

## Rodando localmente

```bash
cp .env.example .env              # preencha DATABASE_URL, APP_ENCRYPTION_KEY, CRON_SECRET
npm install
npx prisma migrate deploy         # cria as tabelas e as restrições anti-conflito
npm run db:seed                   # empresa, 4 unidades, 7 barbeiros do Aquiraz, admin, agentes e rotinas DESATIVADOS
npm run dev                       # painel em http://localhost:3000
npm run worker                    # em outro terminal: fila da IA, campanhas, automações e fluxos
```

Comandos úteis:

- `npm test`: suíte automatizada. Usa o banco `elizes_test`, configurado em `vitest.config.mts`.
- `npm run typecheck`
- `npm run db:backup`: pg_dump compactado com retenção.
- `npm run db:seed-test -- --confirmo-ambiente-de-teste`: dados **fictícios**, só para homologação, marcados `[TESTE]`. Nunca recebem mensagens.
- `npx tsx scripts/set-password.ts email@x.com "NovaSenha"`

## Documentação

- [docs/ARQUITETURA.md](docs/ARQUITETURA.md): arquitetura, dados, segurança, regras de negócio
- [docs/MANUAL-CONFIGURACAO.md](docs/MANUAL-CONFIGURACAO.md): passo a passo para colocar no ar
- [docs/INTEGRACOES.md](docs/INTEGRACOES.md): WhatsApp (Meta), Claude, AppBarber, API REST e webhooks
