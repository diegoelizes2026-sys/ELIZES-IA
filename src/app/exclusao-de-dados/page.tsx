import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Exclusão de Dados | Seu Elizes",
  description: "Como solicitar acesso, correção ou exclusão de dados pessoais tratados pelo ELIZES-IA.",
};

export default function DataDeletionPage() {
  return (
    <main className="min-h-screen bg-white px-5 py-12 text-slate-800">
      <article className="mx-auto max-w-3xl space-y-7">
        <header className="space-y-3 border-b border-slate-200 pb-6">
          <p className="text-sm font-semibold uppercase tracking-wide text-orange-700">Seu Elizes · ELIZES-IA</p>
          <h1 className="text-3xl font-bold text-slate-950">Instruções para exclusão de dados</h1>
          <p className="text-sm text-slate-500">Última atualização: 17 de dezembro de 2026</p>
          <p>Você pode solicitar a exclusão dos dados pessoais tratados pelo ELIZES-IA relacionados ao seu atendimento nas unidades Seu Elizes.</p>
        </header>
        <section className="space-y-3">
          <h2 className="text-xl font-semibold text-slate-950">Como solicitar</h2>
          <ol className="list-decimal space-y-2 pl-6">
            <li>Envie um e-mail para <a className="font-medium text-orange-700 underline" href="mailto:eurocenter012@gmail.com?subject=Solicita%C3%A7%C3%A3o%20de%20exclus%C3%A3o%20de%20dados%20-%20ELIZES-IA">eurocenter012@gmail.com</a>.</li>
            <li>Use o assunto <strong>Solicitação de exclusão de dados – ELIZES-IA</strong>.</li>
            <li>Informe seu nome, o telefone utilizado no atendimento e a unidade Seu Elizes relacionada ao pedido.</li>
            <li>Descreva se deseja excluir os dados pessoais ou exercer outro direito previsto na LGPD.</li>
          </ol>
          <p>Por segurança, poderemos solicitar informações adicionais proporcionais para confirmar que o pedido foi feito pelo titular ou por representante autorizado. Não envie senhas, códigos de verificação ou dados bancários.</p>
        </section>
        <section className="space-y-2">
          <h2 className="text-xl font-semibold text-slate-950">Análise do pedido</h2>
          <p>A solicitação será encaminhada à empresa responsável pelo atendimento relacionado ao cadastro. Após a verificação, os dados serão eliminados ou anonimizados quando cabível. Alguns registros poderão ser mantidos pelo período necessário ao cumprimento de obrigações legais ou regulatórias, à proteção contra fraude, à segurança e ao exercício regular de direitos, conforme a LGPD.</p>
          <p>Esta solicitação se refere aos dados tratados no ELIZES-IA. Dados mantidos diretamente pela Meta/WhatsApp ou por outro fornecedor também podem exigir solicitação separada ao respectivo fornecedor.</p>
        </section>
        <section className="space-y-2">
          <h2 className="text-xl font-semibold text-slate-950">Outros direitos</h2>
          <p>Você também pode solicitar confirmação do tratamento, acesso, correção e demais direitos previstos na LGPD pelo mesmo canal de contato.</p>
        </section>
        <footer className="border-t border-slate-200 pt-5 text-sm text-slate-500">
          <p>Contato: <a className="text-orange-700 underline" href="mailto:eurocenter012@gmail.com">eurocenter012@gmail.com</a></p>
          <a className="text-orange-700 underline" href="/privacidade">Consultar Política de Privacidade</a>
        </footer>
      </article>
    </main>
  );
}
