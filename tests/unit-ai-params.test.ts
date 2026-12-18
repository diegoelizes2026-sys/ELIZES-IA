// Parâmetros da IA por unidade (formato Lifty): limpeza, prompt e modelo de confirmação.
import { describe, expect, it } from "vitest";
import { cleanAiParams, confirmationTemplate, unitAiParams, unitParamsPrompt } from "@/lib/ai/unit-params";
import { renderTemplate } from "@/lib/whatsapp";

const unit = (id: string, name: string, aiParams?: object, appbarberCode: number | null = null) => ({ id, name, appbarberCode, settings: { minLeadMin: 30, ...(aiParams ? { aiParams } : {}) } });

describe("Parâmetros da IA por unidade", () => {
  it("guarda só campos conhecidos e não vazios", () => {
    expect(cleanAiParams({ nome_loja: "  Loja  ", encerramento: "  ", hack: "x", site_loja: 3 })).toEqual({ nome_loja: "Loja" });
    expect(unitAiParams({ aiParams: { contatos_e_horarios: "Seg a sáb", outro: "x" } })).toEqual({ contatos_e_horarios: "Seg a sáb" });
    expect(unitAiParams(null)).toEqual({});
  });

  it("monta o bloco do prompt com a unidade da conversa primeiro e ignora unidades sem parâmetros", () => {
    const p = unitParamsPrompt([
      unit("a", "Centro do Aquiraz", { nome_loja: "Seu Elizes Aquiraz", contatos_e_horarios: "Rua Tiburcio Targino 536" }, 5311836),
      unit("b", "Shopping Eusébio", { nome_loja: "Seu Elizes Shopping", instrucoes_adicionais: "Tolerância de 10 minutos" }),
      unit("c", "JS Beauty"),
    ], "b");
    expect(p.indexOf("Seu Elizes Shopping (unidade desta conversa)")).toBeLessThan(p.indexOf("Seu Elizes Aquiraz"));
    expect(p).toContain("codigo_empresa (AppBarber): 5311836");
    expect(p).toContain("Tolerância de 10 minutos");
    expect(p).not.toContain("JS Beauty");
    expect(unitParamsPrompt([unit("c", "JS Beauty")])).toBe("");
  });

  it("converte os marcadores da Lifty no modelo de confirmação", () => {
    const t = confirmationTemplate({ aiParams: { confirmacao_agendamento: "Perfeito, [nome do cliente]! Confirmado para [data escolhida], às [horário escolhido]." } })!;
    expect(renderTemplate(t, { nome: "Diego", data: "19/12/2026", horario: "16:15" })).toBe("Perfeito, Diego! Confirmado para 19/12/2026, às 16:15.");
    const semData = confirmationTemplate({ aiParams: { confirmacao_agendamento: "Até logo!" } })!;
    expect(renderTemplate(semData, { data: "19/12", horario: "10:00", profissional: "Jorge" })).toBe("Até logo!\n📅 19/12 às 10:00 · Jorge");
    expect(confirmationTemplate({})).toBeNull();
  });
});
