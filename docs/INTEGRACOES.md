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

## 3. AppBarber – situação real

**Pesquisa feita:** não foi encontrada documentação pública oficial de API do AppBarber. As únicas fontes oficiais localizadas são as páginas dos aplicativos nas lojas (App Store: `apps.apple.com/br/app/id6450795073` e `apps.apple.com/app/id1602535418`). Elas não descrevem API, endpoints ou autenticação.

**Por isso nenhum endpoint foi inventado.** Em `src/lib/appbarber.ts`:

- `APPBARBER_IMPLEMENTED = []`: nenhuma operação está implementada.
- Cada operação (clientes, histórico, profissionais, serviços, agenda, horários, criar e cancelar) lança `AppBarberUnavailableError`. A IA então informa ao cliente que um atendente vai concluir e transfere a conversa.
- **Testar conexão** faz uma requisição HTTP real à URL configurada e mostra o status recebido. Nunca afirma que a integração funciona.
- A URL deve ser HTTPS. As credenciais ficam criptografadas.

**Enquanto isso:** as unidades usam a **agenda própria** do sistema. A base pode ser trazida do AppBarber por **Clientes → Importar** (CSV ou XLSX exportados).

**O que pedir ao AppBarber:**

1. Documentação oficial da API: URL base, autenticação, limites de uso.
2. Credenciais da conta Seu Elizes (por unidade, se for o caso).
3. Quais operações são permitidas: consultar clientes, profissionais, serviços, horários livres; **criar, cancelar e remarcar** agendamentos.
4. Se há webhooks de eventos (agendamento criado ou cancelado).
5. Ambiente de homologação (sandbox).

**Como implementar ao receber:**

- Preencha os métodos em `src/lib/appbarber.ts` e adicione cada operação em `APPBARBER_IMPLEMENTED`.
- Escreva testes.
- Troque a origem da agenda da unidade para AppBarber.
- Se a API não permitir criar agendamentos, mantenha a criação fora de `APPBARBER_IMPLEMENTED`: a IA consulta e transfere para a recepção concluir.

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
