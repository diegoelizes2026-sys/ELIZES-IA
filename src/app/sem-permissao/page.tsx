import Link from "next/link";
export default function SemPermissao() {
  return (
    <div className="grid min-h-screen place-items-center px-4 text-center">
      <div>
        <h1 className="text-xl font-bold">Acesso não permitido</h1>
        <p className="mt-2 text-sm text-ink-400">Seu perfil não tem permissão para esta área.</p>
        <Link href="/agenda" className="mt-4 inline-block rounded-xl bg-brand-500 px-4 py-2 text-sm font-semibold text-black">Voltar</Link>
      </div>
    </div>
  );
}
