import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { LoginForm } from "./form";

export default async function LoginPage() {
  if (await getCurrentUser()) redirect("/");
  return (
    <div className="grid min-h-screen place-items-center bg-[radial-gradient(ellipse_at_top,_rgba(249,115,22,0.18),_transparent_55%)] px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 rounded-2xl bg-[#17171a] px-6 py-5 shadow-lg shadow-brand-500/20">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.png" alt="Barbershop Seu Elizes Prime" width={508} height={282} className="mx-auto h-auto w-56" />
          </div>
          <h1 className="text-xl font-extrabold tracking-wide">Painel <span className="text-brand-400">IA</span></h1>
          <p className="mt-1 text-sm text-ink-400">Gestão, atendimento e recuperação de clientes</p>
        </div>
        <div className="rounded-2xl border border-ink-700 bg-ink-850 p-6"><LoginForm /></div>
      </div>
    </div>
  );
}
