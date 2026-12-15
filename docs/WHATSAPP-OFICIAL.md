# Conexão oficial do WhatsApp – Cadastro incorporado e Coexistência

Tela: **Conectar WhatsApp** (`/whatsapp/conectar`). Somente APIs oficiais da Meta (WhatsApp Business Platform / Cloud API).
Não há QR Code falso, WhatsApp Web, Baileys, WPPConnect, Venom ou qualquer automação não oficial.

## Fluxo implementado

1. O navegador carrega o SDK oficial (`connect.facebook.net/en_US/sdk.js`) e chama `FB.login` com
   `config_id`, `response_type: "code"`, `override_default_response_type: true` e `extras: { setup: {}, version: "v5" }`.
   - Modo **coexistência** (número que já está no app WhatsApp Business): exige uma autorização marcada pelo responsável.
   - Modo **número novo**: a coexistência é desligada explicitamente (`features: [{ name: "whatsapp_business_app_onboarding", enabled: false }]`).
2. A janela da Meta envia por `postMessage` (origem `facebook.com` verificada) o evento `WA_EMBEDDED_SIGNUP`:
   `FINISH` / `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING` (IDs), `CANCEL` (etapa) ou `ERROR` (mensagem). Cancelamentos e erros são registrados; nada é alterado.
3. O navegador envia **apenas o código de uso único** (5 min) e os IDs para `POST /api/whatsapp/embedded-signup`
   (exige login com permissão `numbers.manage`, mesma origem e dados validados).
4. O servidor (`src/lib/meta-signup.ts`):
   1. troca o código pelo token do cliente (`GET /oauth/access_token`);
   2. confere o número na Meta (`GET /{PHONE_NUMBER_ID}?fields=…,is_on_biz_app,platform_type`) e o nome da conta (`GET /{WABA_ID}?fields=name`);
   3. assina os webhooks (`POST /{WABA_ID}/subscribed_apps`);
   4. lê a validade do token (`GET /debug_token`);
   5. grava o número com o token **criptografado (AES-256-GCM)**. **CONECTADO só se a Meta retornar `platform_type = CLOUD_API`.**
      Número novo fica `PENDENTE_REGISTRO` até o registro com PIN (`POST /{PHONE_NUMBER_ID}/register`). Coexistência nunca chama `/register`.
   6. coexistência: pede imediatamente a sincronização de contatos e histórico (`POST /{PHONE_NUMBER_ID}/smb_app_data`,
      `smb_app_state_sync` e `history`) — a Meta só aceita até 24h após o cadastro e uma vez cada.
5. Desconectar: `DELETE /{WABA_ID}/subscribed_apps` + exclusão do token. Na coexistência, a Meta exige que o titular desconecte no app
   (Configurações → Conta → Plataforma comercial → Desconectar); quando isso acontece chega `account_update / PARTNER_REMOVED` e o número fica DESCONECTADO.

## Webhook (`/api/webhooks/whatsapp`)

Assinatura `X-Hub-Signature-256` validada com o App Secret. Campos tratados:

| Campo | O que o sistema faz |
|---|---|
| `messages` | Mensagem do cliente → conversa (identificada pelo telefone), anti-duplicidade por `wamid`, abre janela de 24h, IA ou atendente. Mídias viram texto indicativo. Usuário só com ID de usuário (sem telefone) é registrado no log e não processado. |
| `statuses` | enviada → entregue → lida / falhou |
| `smb_message_echoes` | Mensagem enviada **pelo celular** → registrada como "enviada pelo celular" e a **IA é pausada** naquela conversa |
| `history` | Histórico de até 180 dias gravado como "histórico importado", sem acionar IA, sem abrir janela de 24h; progresso 0–100%; recusa (2593109) registrada |
| `smb_app_state_sync` | Nomes da agenda do app atualizam o nome exibido nas conversas |
| `account_update` | `PARTNER_REMOVED` / `ACCOUNT_OFFBOARDED` → DESCONECTADO e token apagado; demais eventos → log |

## Regras de envio (já existentes, mantidas)

Janela de 24h para texto livre (fora dela, só modelos aprovados), opt-out (SAIR, PARAR…), consentimento para marketing,
intervalo mínimo entre promoções, campanhas só com aprovação. A IA nunca confirma agendamento sem sucesso do sistema de agenda;
onde a agenda é do AppBarber (sem API documentada), a IA consulta o que puder e transfere para um funcionário.

## O que depende da Meta (fora do sistema)

- App da Meta como **Provedor de Tecnologia** ou **Parceiro de Soluções**, com verificação empresarial e análise do app aprovada
  (`whatsapp_business_management`, `whatsapp_business_messaging`). Sem isso, o cadastro incorporado só funciona para administradores/testadores do próprio app.
- Facebook Login for Business: configuração criada pelo modelo de cadastro incorporado do WhatsApp (gera o **ID da configuração**),
  "Login com o SDK do JavaScript" ligado, domínio `seu-elizes-ia.vercel.app` em "Domínios permitidos" e "URIs de redirecionamento OAuth válidos".
- Webhook do app apontando para `https://seu-elizes-ia.vercel.app/api/webhooks/whatsapp` com o token de verificação e os campos acima assinados.
- Elegibilidade da coexistência (decidida pela Meta na janela): app WhatsApp Business 2.24.17+, número ativo no app, país/conta elegíveis.
- Forma de pagamento da conta no WhatsApp Manager para enviar modelos.

## Testado

- Automatizado (`tests/meta-signup.test.ts`, respostas da Meta simuladas **apenas no teste**): conexão com coexistência, número novo + registro com PIN,
  falha na assinatura (nada gravado), configuração ausente (nenhuma chamada), sincronização única e prazo de 24h, desconexão,
  ecos do celular, histórico (progresso, recusa), contatos, mensagem sem telefone, `PARTNER_REMOVED`, tokens fora de logs.
- Em produção: rotas no ar, handshake do webhook, tela com a lista do que falta.
- **Não testado de ponta a ponta com a Meta real**: requer App ID, App Secret, ID da configuração e o app aprovado como Provedor de Tecnologia.
