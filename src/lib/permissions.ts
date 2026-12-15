import type { Role } from "@prisma/client";

export type Permission =
  | "dashboard.view"
  | "finance.view"
  | "agenda.view"
  | "agenda.manage"
  | "clients.view"
  | "clients.manage"
  | "professionals.view"
  | "professionals.manage"
  | "professionals.transfer"
  | "services.manage"
  | "crm.view"
  | "campaigns.manage"
  | "campaigns.approve"
  | "automations.manage"
  | "conversations.view"
  | "reports.view"
  | "integrations.manage"
  | "users.manage"
  | "units.manage"
  | "audit.view"
  | "agents.manage"
  | "numbers.manage"
  | "account";

const MATRIX: Record<Role, Permission[]> = {
  ADMIN: [
    "dashboard.view", "finance.view", "agenda.view", "agenda.manage", "clients.view", "clients.manage",
    "professionals.view", "professionals.manage", "professionals.transfer", "services.manage", "crm.view",
    "campaigns.manage", "campaigns.approve", "automations.manage", "conversations.view", "reports.view",
    "integrations.manage", "users.manage", "units.manage", "audit.view", "agents.manage", "numbers.manage", "account",
  ],
  GERENTE: [
    "dashboard.view", "finance.view", "agenda.view", "agenda.manage", "clients.view", "clients.manage",
    "professionals.view", "professionals.manage", "services.manage", "crm.view", "campaigns.manage",
    "campaigns.approve", "automations.manage", "conversations.view", "reports.view", "agents.manage", "account",
  ],
  RECEPCAO: [
    "agenda.view", "agenda.manage", "clients.view", "clients.manage", "professionals.view", "conversations.view", "account",
  ],
  BARBEIRO: ["agenda.view", "account"],
};

export function can(role: Role, perm: Permission) {
  return MATRIX[role].includes(perm);
}

export const ROLE_LABEL: Record<Role, string> = {
  ADMIN: "Administrador",
  GERENTE: "Gerente",
  RECEPCAO: "Recepção",
  BARBEIRO: "Barbeiro",
};

export class ForbiddenError extends Error {
  constructor(msg = "Você não tem permissão para esta operação.") {
    super(msg);
    this.name = "ForbiddenError";
  }
}
