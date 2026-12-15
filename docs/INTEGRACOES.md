# Integrações – SEU ELIZES IA

Regra geral: **nenhuma integração é simulada**. Quando uma credencial falta ou uma operação não está disponível, o sistema registra a falha em **Integrações → Registros** e encaminha para um atendente. Nenhuma operação é marcada como concluída nessas condições.

## 1. WhatsApp – Meta Cloud API (oficial)

> Conexão pelo botão oficial (Cadastro incorporado + Coexistência): ver `docs/WHATSAPP-OFICIAL.md`.

Base: `https://graph.facebook.com/{versão}`. A versão padrão é `v21.0`, configurável em Integrações.

| Uso | Chamada |
|---|---|
| Enviar mensagem (texto ou modelo) | `POST /{phone-number-id}/messages` |
| Verificar número | `GET /{phone-number-id}?fields=display_phone_number,verified_name,quality_rating,code_verification_status` |
| Listar modelos aprovados | `GET /{waba-id}/message_templates?fields=name,status,language,category,components` |
| Receber mensagens e status | Webhook `GET/POST /api/webhooks/whatsapp` |

**Webhook:**

- `GET`: confere `hub.verify_token` e devolve `hub.challenge`.
- `POST`: valida a assinatura `X-Hub-Signature-256` (HMAC-SHA256 com o App Secret da empresa dona do número) e é idempotente pelo ID da mensagem.
- Números desconhecidos recebem 200 e são ignorados.

**Regras aplicadas no envio:**

- Fora da **janela de 24h** desde a última mensagem do cliente, só **modelos aprovados**.
- Marketing: exige consentimento registrado. Limite de 1 mensagem a cada 7 dias por cliente.
- Palavras de descadastro (SAIR, PARAR, PARE, DESCADASTRAR, STOP ou "não quero mais receber") registram a recusa, e o cliente nunca mais recebe marketing.
- Cada envio tem `dedupeKey`, para não duplicar.

**Vários números:** cada unidade pode ter vários números. Cada número pode ter token próprio (criptografado) e agente padrão.

**QR Code:** a API oficial (Cloud API) **não** se conecta por QR Code; o número é registrado na Meta. O QR exibido no painel é apenas o link `wa.me` para clientes iniciarem conversa. Ferramentas não oficiais (WhatsApp Web automatizado) não são usadas, por exigência do projeto e das regras da Meta.

## 2. Claude (Anthropic) – agentes de IA

- SDK oficial `@anthropic-ai/sdk`, Messages API com ferramentas (laço controlado pelo sistema).
- Modelo padrão `claude-opus-5-5`, configurável por agente, com nível de raciocínio (`effort`) ajustável.
- Fallback automático no servidor em caso de recusa do modelo (`server-side-fallback`, `fallbacks: "default"`).
- A chave fica criptografada em Integrações ou na variável `ANTHROPIC_API_KEY`. O teste chama `GET /v1/models`.
- Cada resposta gera um registro de execução do agente: ferramentas chamadas, tokens e resultado.

## 3. AppBarber – API de parceiros (ativa)

Fonte: documentação OpenAPI "API AppBarber" 1.0.0 enviada pela empresa. Base `https://api.appbarber.com`, cabeçalho `X-API-Key`.
Código: `src/lib/appbarber.ts`. Configuração: Integrações → AppBarber (chave criptografada) e Unidades → Código no AppBarber.

| Operação | Endpoint | Situação |
|---|---|---|
| Serviços e preços | `GET /v1/services` | Ativa (sincronização) |
| Profissionais | `GET /v1/professional-list` | Ativa (sincronização) |
| Quem faz cada serviço | `GET /v1/professionals?service_code=` | Ativa (1 chamada por serviço) |
| Horários livres | `GET /v1/availability` | Ativa, consulta em tempo real pela IA |
| Criar agendamento | `POST /v1/appointments` | Ativa. Só grava no sistema após sucesso (código retornado) |
| Cancelamentos feitos no AppBarber | `GET /v1/appointments/history?status_type=3` | Ativa (sincronização, próximos 31 dias) |
| Cancelar / remarcar pela API | — | **Não existe na API.** IA transfere para a recepção |
| Importar clientes / histórico de visitas | `/v1/establishment/clients`, `/v1/appointments/history` | Existe, não ativado (cada chamada é cobrada) |

Regras do AppBarber que afetam o uso:
- **Cada requisição bem-sucedida é cobrada**; limite 1.000/h por chave e 30/min por IP. Sincronização automática vem desligada.
- **IP fixo obrigatório**: o servidor (Vercel) usa IPs variáveis. É preciso combinar com o AppBarber a liberação ou usar saída com IP fixo (ex.: Static IPs da Vercel, recurso pago).
- Campos de texto sem emojis (o sistema remove automaticamente).
- Erros 422 com código 2xxxx (choque de horário, antecedência) são repassados ao cliente; demais erros levam à transferência para a recepção.

## 4. API REST própria (`/api/v1`)

Autenticação: `Authorization: Bearer se_…`. As chaves são criadas em **API e Webhooks**. O sistema guarda só o hash e a chave é mostrada uma vez. Escopos: `agenda:read`, `agenda:write`, `clients:read`, `clients:write`.

| Método | Rota | Escopo | Descrição |
|---|---|---|---|
| GET | `/api/v1/units` | agenda:read | Unidades da empresa |
| GET | `/api/v1/services?unitId=` | agenda:read | Serviços e preços cadastrados |
| GET | `/api/v1/professionals?unitId=` | agenda:read | Profissionais |
| GET | `/api/v1/availability?unitId=&serviceId=&date=AAAA-MM-DD[&professionalId=]` | agenda:read | Horários livres |
| GET | `/api/v1/appointments?unitId=&from=&to=` | agenda:read | Agendamentos (máx. 31 dias) |
| POST | `/api/v1/appointments` | agenda:write | Cria com as mesmas regras do painel. Conflito → 409 |
| DELETE | `/api/v1/appointments/{id}` | agenda:write | Cancela |
| GET | `/api/v1/clients?phone=` | clients:read | Busca cliente pelo telefone |
| POST | `/api/v1/clients` | clients:write | Cria ou atualiza cliente |

Códigos de resposta:

| Código | Significado |
|---|---|
| 400 | Dados inválidos |
| 401 | Chave ausente ou inválida |
| 403 | Escopo ou unidade não permitidos |
| 404 | Não encontrado |
| 409 | Conflito de agenda |
| 501 | Operação depende do AppBarber |

Toda chamada é auditada.

## 5. Endpoints operacionais

| Rota | Uso |
|---|---|
| `POST /api/cron/tick` | Processa a fila. Exige `Authorization: Bearer $CRON_SECRET` |
| `GET /api/health` | Saúde do sistema e do banco |
| `GET /api/relatorios/export?tipo=&formato=pdf\|xlsx[&unidade=&profissional=]` | Exportação de relatórios (sessão autenticada, auditada) |
