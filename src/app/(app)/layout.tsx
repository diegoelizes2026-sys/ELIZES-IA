import { requireUser, destroySession } from "@/lib/auth";
import { can, ROLE_LABEL, type Permission } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { Shell, type NavItem } from "@/components/nav";
import { redirect } from "next/navigation";

const ITEMS: (NavItem & { perm: Permission })[] = [
  { group: "Dia a dia", href: "/", label: "Painel", icon: "LayoutDashboard", perm: "dashboard.view" },
  { group: "Dia a dia", href: "/agenda", label: "Agenda", icon: "CalendarDays", perm: "agenda.view" },
  { group: "Dia a dia", href: "/conversas", label: "Conversas", icon: "MessageCircle", perm: "conversations.view" },
  { group: "Dia a dia", href: "/clientes", label: "Clientes", icon: "Users", perm: "clients.view" },
  { group: "Dia a dia", href: "/crm", label: "Cliente de Volta", icon: "HeartHandshake", perm: "crm.view" },
  { group: "Marketing", href: "/campanhas", label: "Campanhas", icon: "Megaphone", perm: "campaigns.manage" },
  { group: "Marketing", href: "/automacoes", label: "Automações", icon: "Workflow", perm: "automations.manage" },
  { group: "Barbearia", href: "/profissionais", label: "Profissionais", icon: "UserRound", perm: "professionals.view" },
  { group: "Barbearia", href: "/servicos", label: "Serviços", icon: "Scissors", perm: "services.manage" },
  { group: "Barbearia", href: "/financeiro", label: "Financeiro", icon: "Wallet", perm: "finance.view" },
  { group: "Barbearia", href: "/relatorios", label: "Relatórios", icon: "FileBarChart", perm: "reports.view" },
  { group: "Barbearia", href: "/autoatendimento", label: "Totem (tablet)", icon: "Tablet", perm: "integrations.manage" },
  { group: "Barbearia", href: "/unidades", label: "Unidades", icon: "Building2", perm: "units.manage" },
  { group: "IA e WhatsApp", href: "/agentes", label: "Agentes de IA", icon: "Bot", perm: "agents.manage" },
  { group: "IA e WhatsApp", href: "/agentes/parametros", label: "Parâmetros da IA", icon: "SlidersHorizontal", perm: "agents.manage" },
  { group: "IA e WhatsApp", href: "/whatsapp/conectar", label: "Conectar WhatsApp", icon: "Link2", perm: "numbers.manage" },
  { group: "IA e WhatsApp", href: "/whatsapp", label: "Números WhatsApp", icon: "Smartphone", perm: "numbers.manage" },
  { group: "IA e WhatsApp", href: "/whatsapp/demonstracao", label: "Demonstração (Meta)", icon: "Send", perm: "numbers.manage" },
  { group: "Configurações", href: "/integracoes", label: "Integrações", icon: "Plug", perm: "integrations.manage" },
  { group: "Configurações", href: "/usuarios", label: "Usuários", icon: "ShieldCheck", perm: "users.manage" },
  { group: "Configurações", href: "/auditoria", label: "Auditoria", icon: "ScrollText", perm: "audit.view" },
  { group: "Configurações", href: "/api-keys", label: "API e Webhooks", icon: "KeyRound", perm: "integrations.manage" },
];

async function logout() {
  "use server";
  await destroySession();
  redirect("/login");
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const waiting = can(user.role, "conversations.view")
    ? await prisma.conversation.count({ where: { status: { in: ["AGUARDANDO_HUMANO", "NOVA"] }, organizationId: user.organizationId, OR: [{ unitId: { in: user.unitIds } }, { unitId: null }] } })
    : 0;
  const items = ITEMS.filter((i) => can(user.role, i.perm)).map(({ perm: _perm, ...i }) => (i.href === "/conversas" ? { ...i, badge: waiting } : i));
  return <Shell items={items} user={{ name: user.name, role: ROLE_LABEL[user.role] }} logout={logout}>{children}</Shell>;
}
