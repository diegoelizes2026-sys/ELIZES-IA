// Dados REAIS iniciais: empresa, unidades, profissionais da unidade Centro do Aquiraz, administrador,
// automações e agentes (todos DESATIVADOS), etiquetas padrão.
// Serviços, preços, jornadas, números de WhatsApp e chaves NÃO são inventados: são cadastrados pela gestão no painel.
import { PrismaClient, type AutomationKind } from "@prisma/client";
import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import { AUTOMATION_KINDS } from "../src/lib/automations";
import { SENTIMOS_SUA_FALTA_MESSAGE } from "../src/lib/campaigns";
import { DEFAULT_AGENT_TOOLS } from "../src/lib/agents";

const prisma = new PrismaClient();

async function main() {
  const org = await prisma.organization.upsert({ where: { slug: "seu-elizes" }, create: { name: "Seu Elizes", slug: "seu-elizes" }, update: {} });
  const organizationId = org.id;

  const units = [
    { slug: "centro-aquiraz", name: "Barbearia Seu Elizes – Centro do Aquiraz", isPilot: true, kind: "BARBEARIA" },
    { slug: "centro-eusebio", name: "Barbearia Seu Elizes – Centro do Eusébio", isPilot: false, kind: "BARBEARIA" },
    { slug: "shopping-eusebio", name: "Barbearia Seu Elizes – Shopping Eusébio", isPilot: false, kind: "BARBEARIA" },
    { slug: "js-beauty", name: "Salão feminino JS Beauty", isPilot: false, kind: "SALAO" },
  ];
  for (const u of units) {
    await prisma.unit.upsert({
      where: { organizationId_slug: { organizationId, slug: u.slug } },
      create: { ...u, organizationId, enabled: false },
      update: { name: u.name, isPilot: u.isPilot, kind: u.kind },
    });
  }
  const aquiraz = await prisma.unit.findUniqueOrThrow({ where: { organizationId_slug: { organizationId, slug: "centro-aquiraz" } } });
  for (const name of ["Matheus", "William", "Danilo", "Isaque", "Isack Gomes", "Castro", "Gabriel"]) {
    await prisma.professional.upsert({ where: { unitId_name: { unitId: aquiraz.id, name } }, create: { unitId: aquiraz.id, name }, update: {} });
  }

  const email = (process.env.ADMIN_EMAIL || "admin@seuelizes.local").toLowerCase();
  if (!(await prisma.user.findUnique({ where: { email } }))) {
    const password = process.env.ADMIN_PASSWORD || crypto.randomBytes(9).toString("base64url");
    await prisma.user.create({ data: { organizationId, name: "Administrador", email, role: "ADMIN", passwordHash: await bcrypt.hash(password, 12) } });
    console.log(`\nAdministrador criado: ${email}`);
    if (!process.env.ADMIN_PASSWORD) console.log(`Senha gerada (troque no primeiro acesso): ${password}\n`);
  }

  for (const [kind, meta] of Object.entries(AUTOMATION_KINDS) as [AutomationKind, (typeof AUTOMATION_KINDS)[AutomationKind]][]) {
    if (await prisma.automation.findFirst({ where: { organizationId, kind } })) continue;
    await prisma.automation.create({
      data: {
        organizationId, kind, name: meta.label, objective: meta.help, audience: meta.help, messageBody: meta.defaultBody,
        frequency: meta.defaultFrequency, runAtTime: "10:00", active: false, unitId: aquiraz.id,
        params: kind === "LEMBRETE_AGENDAMENTO" ? { horasAntes: 24, templateVars: ["nome", "data", "horario", "profissional", "unidade"] } : { templateVars: ["nome"] },
      },
    });
  }
  for (const provider of ["WHATSAPP", "APPBARBER", "CLAUDE"] as const) {
    await prisma.integration.upsert({ where: { organizationId_provider: { organizationId, provider } }, create: { organizationId, provider }, update: {} });
  }

  // Agentes padrão — desativados até a gestão revisar instruções, base de conhecimento e horários.
  const agents = [
    {
      kind: "AGENDAMENTO" as const, name: "Assistente Seu Elizes – Atendimento e Agendamento",
      description: "Recepciona clientes no WhatsApp, tira dúvidas com base nos dados cadastrados e agenda, remarca ou cancela horários.",
      objective: "Atender com rapidez e transformar a conversa em um agendamento confirmado pelo sistema.",
      personality: "Cordial, objetivo, linguagem simples e próxima, sem gírias excessivas. Pode usar poucos emojis (💈✂️).",
      instructions: "Cumprimente pelo nome quando o cliente for identificado. Pergunte unidade, serviço, profissional de preferência e dia. Ofereça no máximo 3 horários por vez.",
      handoffRules: "Reclamações, pedidos de reembolso, dúvidas de pagamento, assuntos que não sejam sobre agendamento ou serviços.",
      handoffKeywords: ["atendente", "humano", "falar com alguém", "reclamação", "gerente"],
      tools: DEFAULT_AGENT_TOOLS.AGENDAMENTO,
    },
    {
      kind: "RECUPERACAO" as const, name: "Operação Cliente de Volta",
      description: "Responde clientes que receberam a campanha de recuperação e conduz o retorno à barbearia.",
      objective: "Trazer o cliente de volta com um agendamento, apresentando apenas ofertas aprovadas pela gestão.",
      personality: "Caloroso e respeitoso, sem insistência. Se o cliente não quiser, agradeça e encerre.",
      instructions: "Use apenas as ofertas autorizadas listadas no contexto. Se o cliente demonstrar interesse, registre e ofereça horários.",
      handoffRules: "Cliente insatisfeito com atendimento anterior: transferir para a gerência.",
      handoffKeywords: ["atendente", "humano", "gerente"],
      tools: DEFAULT_AGENT_TOOLS.RECUPERACAO,
    },
  ];
  for (const a of agents) {
    if (await prisma.agent.findFirst({ where: { organizationId, name: a.name } })) continue;
    await prisma.agent.create({ data: { ...a, organizationId, active: false, outOfHoursMessage: null } });
  }

  const tags = [
    ["Novo cliente", "Cliente"], ["VIP", "Cliente"], ["Quer retornar", "Recuperação"], ["Agendou", "Agendamento"],
    ["Remarcação", "Agendamento"], ["Reclamação", "Atendimento"], ["Dúvida de preço", "Atendimento"],
  ];
  for (const [name, category] of tags) {
    await prisma.tag.upsert({ where: { organizationId_name: { organizationId, name } }, create: { organizationId, name, category }, update: {} });
  }
  const quick = [
    ["/aguarde", "Pedir para aguardar", "Um momento, por favor, já verifico para você. 🙏"],
    ["/obrigado", "Agradecimento", "Obrigado pelo contato! Qualquer coisa é só chamar por aqui. 💈"],
  ];
  for (const [shortcut, title, body] of quick) {
    await prisma.quickReply.upsert({ where: { organizationId_shortcut: { organizationId, shortcut } }, create: { organizationId, shortcut, title, body }, update: {} });
  }
  console.log("Seed concluído. Mensagem padrão da campanha:", SENTIMOS_SUA_FALTA_MESSAGE.split("\n")[0], "...");
}

main().finally(() => prisma.$disconnect());
