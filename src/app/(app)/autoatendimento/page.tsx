import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { getIntegration } from "@/lib/integrations";
import { maskSecret } from "@/lib/crypto";
import { formatDateTimeBR } from "@/lib/time";
import { totemSettings } from "@/lib/totem";
import { METHOD_LABEL, type MercadoPagoConfig, type MercadoPagoSecrets, type TotemMethod } from "@/lib/mercadopago";
import { PageHeader, Card, Badge, Input, Field, Select, Table, Td, Alert, type BadgeColor } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import {
  saveMercadoPagoAction, listTerminalsAction, saveUnitTerminalAction, setPdvModeAction, loadPaymentTypesAction,
  createDeviceAction, newPairingCodeAction, disableDeviceAction, resolveRequestAction, recheckPaymentAction,
  uploadSlideAction, toggleSlideAction, deleteSlideAction, setSlideDurationAction, moveSlideAction,
} from "./actions";

export const dynamic = "force-dynamic";

const brl = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const PAY_COLOR: Record<string, BadgeColor> = { APROVADO: "green", AGUARDANDO: "blue", CRIADO: "blue", FALHOU: "red", CANCELADO: "gray", VERIFICAR: "yellow" };
const INV_COLOR: Record<string, BadgeColor> = { FECHADA: "green", PENDENTE: "gray", FECHANDO: "blue", ERRO: "red" };

export default async function AutoatendimentoPage() {
  const user = await requireUser("integrations.manage");
  const orgId = user.organizationId;
  const [mp, units, devices, requests, payments, slides] = await Promise.all([
    getIntegration<MercadoPagoConfig, MercadoPagoSecrets>(orgId, "MERCADOPAGO"),
    prisma.unit.findMany({ where: { organizationId: orgId, appbarberCode: { not: null } }, orderBy: [{ isPilot: "desc" }, { name: "asc" }] }),
    prisma.totemDevice.findMany({ where: { organizationId: orgId }, include: { unit: { select: { name: true } } }, orderBy: { createdAt: "desc" } }),
    prisma.totemRequest.findMany({ where: { organizationId: orgId, kind: "CANCELAMENTO", status: "PENDENTE" }, include: { unit: { select: { name: true } } }, orderBy: { createdAt: "asc" } }),
    prisma.totemPayment.findMany({ where: { organizationId: orgId }, include: { unit: { select: { name: true } } }, orderBy: { createdAt: "desc" }, take: 40 }),
    prisma.totemSlide.findMany({ where: { organizationId: orgId }, select: { id: true, title: true, active: true, mime: true, durationSec: true, createdAt: true, unit: { select: { name: true } } }, orderBy: [{ position: "asc" }, { createdAt: "asc" }] }),
  ]);
  const attention = payments.filter((p) => p.status === "VERIFICAR" || (p.status === "APROVADO" && p.invoiceStatus !== "FECHADA"));
  const base = process.env.APP_URL ?? "";

  return (
    <div className="space-y-6">
      <PageHeader title="Totem de autoatendimento" subtitle="Tablet na unidade: o cliente agenda, faz check-in e paga a comanda (Pix, crédito ou débito na maquininha Point do Mercado Pago)." />

      {attention.length > 0 && (
        <Alert color="red" title={`${attention.length} pagamento(s) precisam da recepção`}>
          Pagamento aprovado sem comanda fechada no AppBarber, ou pagamento para conferir na maquininha. Veja em “Pagamentos do totem” abaixo.
        </Alert>
      )}
      {requests.length > 0 && (
        <Alert color="orange" title={`${requests.length} pedido(s) de cancelamento`}>
          A API do AppBarber não cancela agendamentos. Cancele no AppBarber e marque como resolvido aqui.
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="1. Mercado Pago" subtitle="Access Token de produção da conta que recebe os pagamentos. Fica criptografado no servidor; nunca vai para o tablet.">
          <ActionForm action={saveMercadoPagoAction} submitLabel="Salvar token" resetOnSuccess>
            <Field label="Access Token (produção)" hint={mp.secrets.accessToken ? `Configurado: ${maskSecret(mp.secrets.accessToken)}. Deixe em branco para manter.` : "Mercado Pago → Suas integrações → sua aplicação → Credenciais de produção. Cole aqui, nunca no chat."}>
              <Input name="accessToken" type="password" autoComplete="off" placeholder="APP_USR-..." />
            </Field>
          </ActionForm>
          <div className="mt-4 border-t border-ink-700 pt-4">
            <ActionForm action={listTerminalsAction} submitLabel="Listar maquininhas" variant="secondary" />
          </div>
        </Card>

        <Card title="2. Tablets" subtitle={`No tablet, abra ${base || ""}/totem em tela cheia e digite o código de ativação.`}>
          {units.length === 0 ? (
            <p className="text-sm text-ink-400">Nenhuma unidade com código do AppBarber.</p>
          ) : (
            <ActionForm action={createDeviceAction} submitLabel="Criar tablet e gerar código" resetOnSuccess>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Unidade"><Select name="unitId">{units.map((u) => <option key={u.id} value={u.id}>{u.name}{u.isPilot ? " (piloto)" : ""}</option>)}</Select></Field>
                <Field label="Nome do tablet"><Input name="name" placeholder="Tablet da entrada" required /></Field>
              </div>
            </ActionForm>
          )}
          <div className="mt-4">
            <Table head={["Tablet", "Situação", ""]} empty="Nenhum tablet.">
              {devices.map((d) => (
                <tr key={d.id}>
                  <Td className="text-white">{d.name}<div className="text-xs text-ink-400">{d.unit.name}</div></Td>
                  <Td><Badge color={!d.active ? "red" : d.tokenHash ? "green" : "yellow"}>{!d.active ? "Desativado" : d.tokenHash ? "Ativo" : "Aguardando ativação"}</Badge><div className="mt-1 text-xs text-ink-400">{d.lastSeenAt ? `Último uso ${formatDateTimeBR(d.lastSeenAt)}` : "Nunca usado"}</div></Td>
                  <Td>
                    {d.active && (
                      <div className="flex flex-col gap-2">
                        <ActionForm action={newPairingCodeAction} submitLabel="Novo código" variant="secondary" inline confirm={d.tokenHash ? "Gerar novo código desconecta o tablet atual. Continuar?" : undefined}><input type="hidden" name="id" value={d.id} /></ActionForm>
                        <ActionForm action={disableDeviceAction} submitLabel="Desativar" variant="danger" inline confirm="Desativar este tablet? Ele para de funcionar na hora."><input type="hidden" name="id" value={d.id} /></ActionForm>
                      </div>
                    )}
                  </Td>
                </tr>
              ))}
            </Table>
          </div>
        </Card>
      </div>

      {units.map((u) => {
        const t = totemSettings(u.settings);
        const opts = t.paymentTypeOptions ?? [];
        return (
          <Card key={u.id} title={`3. Maquininha e formas de pagamento · ${u.name}`} subtitle="Cada cobrança vai para a maquininha em modo PDV. Depois do pagamento aprovado, a comanda é fechada no AppBarber com a forma escolhida aqui.">
            <div className="grid gap-6 lg:grid-cols-2">
              <ActionForm action={saveUnitTerminalAction} submitLabel="Salvar">
                <input type="hidden" name="unitId" value={u.id} />
                <Field label="ID da maquininha" hint="Formato TIPO__SÉRIE, copiado de “Listar maquininhas”.">
                  <Input name="terminalId" defaultValue={t.terminalId ?? ""} placeholder="NEWLAND_N950__N950NCB000000" />
                </Field>
                {(["PIX", "CREDITO", "DEBITO"] as TotemMethod[]).map((m) => (
                  <Field key={m} label={`${METHOD_LABEL[m]} → forma no AppBarber`}>
                    {opts.length ? (
                      <Select name={`pt_${m}`} defaultValue={t.paymentTypes?.[m] ? String(t.paymentTypes[m]) : ""}>
                        <option value="">— não usar no totem —</option>
                        {opts.map((o) => <option key={o.code} value={o.code}>{o.description} (código {o.code})</option>)}
                      </Select>
                    ) : (
                      <Input name={`pt_${m}`} defaultValue={t.paymentTypes?.[m] ?? ""} placeholder="Carregue as formas do AppBarber ao lado" inputMode="numeric" />
                    )}
                  </Field>
                ))}
              </ActionForm>
              <div className="space-y-4">
                <ActionForm action={loadPaymentTypesAction} submitLabel="Carregar formas do AppBarber" variant="secondary"><input type="hidden" name="unitId" value={u.id} /></ActionForm>
                <ActionForm action={setPdvModeAction} submitLabel="Colocar maquininha em modo PDV" variant="secondary" confirm="A maquininha passa a receber cobranças do sistema (modo PDV). Reinicie-a depois. Continuar?"><input type="hidden" name="unitId" value={u.id} /></ActionForm>
                <ul className="list-disc space-y-1 pl-5 text-xs text-ink-400">
                  <li>Pix aparece como QR Code na tela da maquininha; crédito e débito são pagos no cartão. O tablet nunca recebe dados de cartão.</li>
                  <li>O valor é sempre o da comanda no AppBarber. A comanda só é fechada depois que o Mercado Pago confirma o pagamento por consulta.</li>
                  <li>Comanda com pagamento parcial não é cobrada no totem: vai para a recepção.</li>
                  <li>Formas sem correspondência ficam fora do totem.</li>
                </ul>
              </div>
            </div>
          </Card>
        );
      })}

      <Card title="Promoções do totem (tela de descanso)" subtitle="Quando ninguém usa o totem por 40 segundos, ele passa estas promoções na ordem abaixo, uma empurrando a outra para o lado. Ao tocar, vai para o Bem-vindo. Só aparece o que estiver ativo aqui.">
        <ActionForm action={uploadSlideAction} submitLabel="Adicionar promoção" resetOnSuccess className="grid gap-3 md:grid-cols-4 md:items-start">
          <Field label="Imagem ou vídeo" hint="Imagem JPG/PNG/WebP até 3 MB, ou vídeo MP4 até 4 MB (curto, ~15 s, sem som). De preferência em pé, como a tela do tablet.">
            <input name="image" type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime" required className="block w-full text-sm text-ink-300 file:mr-3 file:rounded-lg file:border-0 file:bg-brand-500 file:px-3 file:py-2 file:text-sm file:font-medium file:text-white" />
          </Field>
          <Field label="Nome interno (opcional)"><Input name="title" maxLength={80} placeholder="Ex.: Corte + barba sexta" /></Field>
          <Field label="Tempo na tela" hint="Vídeo passa inteiro, não usa este tempo.">
            <Select name="durationSec" defaultValue="7"><option value="5">5 segundos</option><option value="7">7 segundos</option><option value="10">10 segundos</option><option value="15">15 segundos</option><option value="20">20 segundos</option><option value="30">30 segundos</option></Select>
          </Field>
          <Field label="Em qual totem">
            <Select name="unitId" defaultValue="">
              <option value="">Todas as unidades</option>
              {units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </Select>
          </Field>
        </ActionForm>
        {slides.length === 0 ? (
          <p className="mt-4 text-sm text-ink-400">Nenhuma promoção cadastrada. Sem promoções, a tela de descanso mostra a logo e os serviços com preço (do AppBarber).</p>
        ) : (
          <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
            {slides.map((sl, i) => (
              <div key={sl.id} className="overflow-hidden rounded-xl border border-ink-700 bg-ink-900">
                <div className="relative aspect-[3/4] bg-ink-800">
                  {!sl.active
                    ? <div className="flex h-full items-center justify-center text-xs text-ink-400">Pausada</div>
                    : sl.mime.startsWith("video/")
                      ? <video src={`/api/totem/slides/${sl.id}`} muted playsInline loop autoPlay className="h-full w-full object-cover" />
                      // eslint-disable-next-line @next/next/no-img-element
                      : <img src={`/api/totem/slides/${sl.id}`} alt={sl.title ?? "Promoção"} className="h-full w-full object-cover" />}
                  <span className="absolute left-2 top-2 rounded-md bg-[#000000c0] px-2 py-0.5 text-[11px] font-semibold text-[#ffffff]">{i + 1}º{sl.mime.startsWith("video/") ? " · vídeo" : ` · ${sl.durationSec}s`}</span>
                </div>
                <div className="space-y-2 p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium text-white">{sl.title ?? "Sem nome"}</span>
                    <Badge color={sl.active ? "green" : "gray"}>{sl.active ? "Ativa" : "Pausada"}</Badge>
                  </div>
                  <div className="text-ink-400">{sl.unit?.name ?? "Todas as unidades"}</div>
                  {!sl.mime.startsWith("video/") && (
                    <ActionForm action={setSlideDurationAction} submitLabel="Salvar tempo" variant="secondary" inline>
                      <input type="hidden" name="id" value={sl.id} />
                      <Select name="durationSec" defaultValue={String(sl.durationSec)}><option value="5">5 segundos</option><option value="7">7 segundos</option><option value="10">10 segundos</option><option value="15">15 segundos</option><option value="20">20 segundos</option><option value="30">30 segundos</option></Select>
                    </ActionForm>
                  )}
                  <div className="flex gap-2">
                    {i > 0 && <ActionForm action={moveSlideAction} submitLabel="◀ Antes" variant="secondary" inline><input type="hidden" name="id" value={sl.id} /><input type="hidden" name="dir" value="up" /></ActionForm>}
                    {i < slides.length - 1 && <ActionForm action={moveSlideAction} submitLabel="Depois ▶" variant="secondary" inline><input type="hidden" name="id" value={sl.id} /><input type="hidden" name="dir" value="down" /></ActionForm>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <ActionForm action={toggleSlideAction} submitLabel={sl.active ? "Pausar" : "Ativar"} variant="secondary" inline><input type="hidden" name="id" value={sl.id} /></ActionForm>
                    <ActionForm action={deleteSlideAction} submitLabel="Apagar" variant="danger" inline confirm="Apagar esta promoção?"><input type="hidden" name="id" value={sl.id} /></ActionForm>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card title="Pedidos de cancelamento" subtitle="Feitos pelo cliente no tablet. Cancele no AppBarber e marque aqui.">
        <Table head={["Pedido em", "Unidade", "Cliente", "Horário", "Serviço", ""]} empty="Nenhum pedido pendente.">
          {requests.map((r) => (
            <tr key={r.id}>
              <Td>{formatDateTimeBR(r.createdAt)}</Td>
              <Td>{r.unit.name}</Td>
              <Td className="text-white">{r.clientName || "—"} <span className="text-ink-400">({r.clientPhone})</span></Td>
              <Td>{r.scheduledFor ?? "—"} · agend. {r.appointmentCode}</Td>
              <Td>{[r.service, r.professional].filter(Boolean).join(" · ")}</Td>
              <Td><ActionForm action={resolveRequestAction} submitLabel="Resolvido" variant="secondary" inline><input type="hidden" name="id" value={r.id} /></ActionForm></Td>
            </tr>
          ))}
        </Table>
      </Card>

      <Card title="Pagamentos do totem" subtitle="Últimas 40 cobranças. Status do Mercado Pago sempre conferido por consulta.">
        <Table head={["Quando", "Unidade", "Comanda", "Valor", "Forma", "Pagamento", "Comanda no AppBarber", ""]} empty="Nenhum pagamento ainda.">
          {payments.map((p) => (
            <tr key={p.id}>
              <Td>{formatDateTimeBR(p.createdAt)}</Td>
              <Td>{p.unit.name}</Td>
              <Td className="text-white">{p.invoiceCode}{p.clientName ? <span className="text-ink-400"> · {p.clientName}</span> : null}</Td>
              <Td className="text-white">{brl(p.amountCents)}</Td>
              <Td>{METHOD_LABEL[p.method as TotemMethod] ?? p.method}</Td>
              <Td><Badge color={PAY_COLOR[p.status] ?? "gray"}>{p.status}</Badge>{p.mpStatusDetail ? <div className="mt-1 max-w-48 text-[11px] text-ink-400">{p.mpStatusDetail}</div> : null}</Td>
              <Td><Badge color={INV_COLOR[p.invoiceStatus] ?? "gray"}>{p.invoiceStatus}</Badge>{p.invoiceError ? <div className="mt-1 max-w-56 text-[11px] text-red-300">{p.invoiceError}</div> : null}</Td>
              <Td>
                {(["AGUARDANDO", "CRIADO", "VERIFICAR"].includes(p.status) || (p.status === "APROVADO" && p.invoiceStatus !== "FECHADA")) && (
                  <ActionForm action={recheckPaymentAction} submitLabel={p.status === "APROVADO" ? "Fechar comanda de novo" : "Consultar"} variant="secondary" inline><input type="hidden" name="id" value={p.id} /></ActionForm>
                )}
              </Td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}
