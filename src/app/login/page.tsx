import { redirect } from "next/navigation";
import { Scissors } from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { LoginForm } from "./form";

export default async function LoginPage() {
  if (await getCurrentUser()) redirect("/");
  return (
    <div className="grid min-h-screen place-items-center bg-[radial-gradient(ellipse_at_top,_rgba(249,115,22,0.18),_transparent_55%)] px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-brand-500 text-black shadow-lg shadow-brand-500/30"><Scissors /></div>
          <h1 className="text-2xl font-extrabold tracking-wide">SEU ELIZES <span className="text-brand-400">IA</span></h1>
          <p className="mt-1 text-sm text-ink-400">Gestão, atendimento e recuperação de clientes</p>
        </div>
        <div className="rounded-2xl border border-ink-700 bg-ink-850 p-6"><LoginForm /></div>
      </div>
    </div>
  );
}
