import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Termos de Serviço | Seu Elizes",
  description: "Termos de uso do aplicativo ELIZES-IA.",
};

export default function TermsPage() {
  return (
    <main className="min-h-screen bg-white px-5 py-12 text-slate-800">
      <article className="mx-auto max-w-4xl space-y-8">
        <header className="space-y-3 border-b border-slate-200 pb-6">
          <p className="text-sm font-semibold uppercase tracking-wide text-orange-700">Seu Elizes · ELIZES-IA</p>
          <h1 className="text-3xl font-bold text-slate-950">Termos de Serviço</h1>
          <p className="text-sm text-slate-500">Última atualização: 17 de dezembro de 2026</p>
        </header>
        <section className="space-y-2">
          <h2 className="text-xl font-semibold text-slate-950">1. Finalidade</h2>
          <p>O ELIZES-IA é uma plataforma de apoio à gestão, atendimento, comunicação com clientes, relacionamento e agendamento das unidades Seu Elizes que estejam habilitadas no sistema.</p>
        </section>
        <section className="space-y-2">
          <h2 className="text-xl font-semibold text-slate-950">2. Acesso e responsabilidades</h2>
          <p>O acesso administrativo é destinado a pessoas autorizadas pela empresa. Cada usuário deve manter suas credenciais em sigilo, utilizar apenas as permissões concedidas e comunicar qualquer suspeita de acesso indevido.</p>
          <p>O usuário é responsável por inserir informações corretas, respeitar os direitos dos titulares e utilizar dados pessoais apenas para finalidades legítimas relacionadas ao atendimento e à operação da unidade.</p>
        </section>
        <section className="space-y-2">
          <h2 className="text-xl font-semibold text-slate-950">3. Uso dos canais de comunicação</h2>
          <p>O envio de mensagens deve observar a legislação aplicável, as preferências e autorizações dos destinatários, as políticas da Meta e as configurações de cada canal. É proibido utilizar a plataforma para spam, fraude, assédio, conteúdo ilícito ou comunicações sem a autorização ou base legal necessária.</p>
        </section>
        <section className="space-y-2">
          <h2 className="text-xl font-semibold text-slate-950">4. Recursos de inteligência artificial</h2>
          <p>As respostas geradas por inteligência artificial são recursos de apoio ao atendimento. A empresa e seus usuários devem revisar informações relevantes, principalmente valores, disponibilidade, condições comerciais e decisões que afetem clientes. A plataforma não garante que sistemas externos estejam disponíveis continuamente.</p>
        </section>
        <section className="space-y-2">
          <h2 className="text-xl font-semibold text-slate-950">5. Integrações de terceiros</h2>
          <p>Algumas funções dependem de serviços de terceiros, como Meta/WhatsApp, OpenAI e AppBarber, quando habilitados. Cada serviço está sujeito às suas próprias condições, políticas, limites e disponibilidade. Falhas ou alterações nesses serviços podem afetar recursos integrados.</p>
        </section>
        <section className="space-y-2">
          <h2 className="text-xl font-semibold text-slate-950">6. Suspensão e segurança</h2>
          <p>O acesso poderá ser limitado ou suspenso quando necessário para proteger a plataforma, cumprir a legislação, atender solicitações da empresa responsável ou impedir uso indevido.</p>
        </section>
        <section className="space-y-2">
          <h2 className="text-xl font-semibold text-slate-950">7. Privacidade e dados pessoais</h2>
          <p>O tratamento de dados pessoais é descrito na <a className="text-orange-700 underline" href="/privacidade">Política de Privacidade</a>. Solicitações relacionadas a dados pessoais podem ser enviadas para <a className="text-orange-700 underline" href="mailto:eurocenter012@gmail.com">eurocenter012@gmail.com</a>.</p>
        </section>
        <footer className="border-t border-slate-200 pt-5 text-sm text-slate-500">
          <a className="text-orange-700 underline" href="/privacidade">Política de Privacidade</a> · <a className="text-orange-700 underline" href="/exclusao-de-dados">Exclusão de dados</a>
        </footer>
      </article>
    </main>
  );
}
