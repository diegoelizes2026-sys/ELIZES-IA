import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Política de Privacidade | Seu Elizes",
  description: "Como o ELIZES-IA e as unidades Seu Elizes tratam dados pessoais.",
};

const updated = "17 de dezembro de 2026";

export default function PrivacyPage() {
  return (
    <main className="min-h-screen bg-white px-5 py-12 text-slate-800">
      <article className="mx-auto max-w-4xl space-y-8">
        <header className="space-y-3 border-b border-slate-200 pb-6">
          <p className="text-sm font-semibold uppercase tracking-wide text-orange-700">Seu Elizes · ELIZES-IA</p>
          <h1 className="text-3xl font-bold text-slate-950">Política de Privacidade</h1>
          <p className="text-sm text-slate-500">Última atualização: {updated}</p>
          <p>Esta política explica como os dados pessoais são tratados no aplicativo e na plataforma ELIZES-IA, utilizada para apoiar o atendimento, o relacionamento com clientes e os agendamentos das unidades Seu Elizes.</p>
        </header>

        <section className="space-y-2">
          <h2 className="text-xl font-semibold text-slate-950">1. Quem é responsável pelo tratamento</h2>
          <p>O aplicativo é operado para a operação Seu Elizes, identificada no cadastro do aplicativo como <strong>SEU ELIZES BARBERSHOP PREMIUM</strong>. Nas atividades de atendimento de cada unidade, a pessoa jurídica responsável por aquela unidade define as finalidades e os meios essenciais do tratamento dos dados de seus clientes e atua como controladora, conforme o caso.</p>
          <p>O ELIZES-IA é a plataforma tecnológica utilizada para apoiar essas atividades e trata dados conforme as configurações e instruções da empresa responsável pelo atendimento.</p>
          <p>Canal de contato sobre privacidade e dados pessoais: <a className="font-medium text-orange-700 underline" href="mailto:eurocenter012@gmail.com">eurocenter012@gmail.com</a>.</p>
        </section>

        <section className="space-y-2">
          <h2 className="text-xl font-semibold text-slate-950">2. Quais dados podem ser tratados</h2>
          <ul className="list-disc space-y-1 pl-6">
            <li>Dados de identificação e contato, como nome, telefone e, quando informado, e-mail e data de nascimento.</li>
            <li>Informações de serviços, preferências, unidade escolhida, profissional, agendamentos, comparecimentos e histórico de atendimento.</li>
            <li>Conteúdo de mensagens trocadas pelos canais conectados, incluindo mensagens recebidas e enviadas pelo WhatsApp, quando essa integração estiver habilitada.</li>
            <li>Dados de usuários da equipe, como identificação de acesso, perfil, registros de atividade e informações necessárias à segurança do sistema.</li>
            <li>Dados técnicos e registros de integração, como identificadores, datas, horários, status de entrega e registros de falhas.</li>
          </ul>
          <p>Os dados podem ser fornecidos diretamente pelo titular, pela equipe durante o atendimento ou recebidos de sistemas empresariais conectados, conforme a operação e as permissões existentes.</p>
        </section>

        <section className="space-y-2">
          <h2 className="text-xl font-semibold text-slate-950">3. Para que os dados são utilizados</h2>
          <ul className="list-disc space-y-1 pl-6">
            <li>Responder solicitações, prestar atendimento e fornecer informações sobre serviços.</li>
            <li>Consultar disponibilidade, criar e administrar agendamentos e organizar o histórico de atendimento.</li>
            <li>Enviar confirmações, lembretes e comunicações relacionadas ao atendimento, observadas as regras aplicáveis e as preferências do titular.</li>
            <li>Gerenciar relacionamento com clientes, solicitações de suporte, segurança, prevenção de fraude e auditoria operacional.</li>
            <li>Gerar respostas assistidas por inteligência artificial quando esse recurso estiver habilitado, sempre dentro das instruções configuradas pela empresa.</li>
            <li>Cumprir obrigações legais e regulatórias e exercer direitos em processos administrativos ou judiciais.</li>
          </ul>
        </section>

        <section className="space-y-2">
          <h2 className="text-xl font-semibold text-slate-950">4. Bases legais</h2>
          <p>O tratamento ocorre conforme a situação e a finalidade, com fundamento nas bases legais previstas na Lei nº 13.709/2018 (LGPD), como procedimentos preliminares ou execução de contrato, cumprimento de obrigação legal ou regulatória, legítimo interesse quando aplicável, exercício regular de direitos e consentimento quando necessário. O consentimento pode ser revogado nos termos da legislação.</p>
        </section>

        <section className="space-y-2">
          <h2 className="text-xl font-semibold text-slate-950">5. Compartilhamento e serviços integrados</h2>
          <p>Os dados podem ser acessados por profissionais e pessoas autorizadas da unidade responsável e compartilhados com fornecedores estritamente necessários à operação, conforme as integrações habilitadas, incluindo:</p>
          <ul className="list-disc space-y-1 pl-6">
            <li><strong>Meta / WhatsApp Business Platform:</strong> para receber e enviar mensagens e operar a conta WhatsApp conectada.</li>
            <li><strong>OpenAI:</strong> quando a função de inteligência artificial estiver habilitada, para processar o contexto necessário à geração de respostas.</li>
            <li><strong>AppBarber:</strong> quando a integração estiver habilitada para consultar disponibilidade e administrar agendamentos.</li>
            <li><strong>Fornecedores de hospedagem, banco de dados e infraestrutura:</strong> para manter a plataforma disponível e segura.</li>
          </ul>
          <p>Não comercializamos listas de dados pessoais. Os fornecedores recebem apenas os dados necessários às finalidades de suas funções, nos termos das condições e políticas aplicáveis a cada serviço. Dependendo do fornecedor, poderá ocorrer tratamento ou armazenamento fora do Brasil, observadas as regras aplicáveis à transferência internacional de dados.</p>
        </section>

        <section className="space-y-2">
          <h2 className="text-xl font-semibold text-slate-950">6. Inteligência artificial</h2>
          <p>Quando habilitado, o assistente de IA pode analisar mensagens e informações relacionadas ao atendimento para sugerir ou enviar respostas e apoiar agendamentos. A IA não deve substituir a conferência humana em situações que exijam avaliação específica. Informações pessoais são utilizadas apenas no contexto necessário à finalidade do atendimento e conforme as configurações da empresa e do fornecedor de IA.</p>
        </section>

        <section className="space-y-2">
          <h2 className="text-xl font-semibold text-slate-950">7. Retenção e segurança</h2>
          <p>Os dados são mantidos pelo período necessário às finalidades informadas, à prestação do serviço, ao cumprimento de obrigações legais ou regulatórias e ao exercício regular de direitos. Depois disso, poderão ser eliminados ou anonimizados, quando tecnicamente possível e permitido pela legislação.</p>
          <p>São adotadas medidas técnicas e administrativas razoáveis para proteger os dados contra acessos não autorizados, perda, alteração ou divulgação indevida. Nenhum sistema é totalmente livre de riscos; incidentes relevantes serão tratados conforme a legislação aplicável.</p>
        </section>

        <section className="space-y-2">
          <h2 className="text-xl font-semibold text-slate-950">8. Direitos dos titulares</h2>
          <p>Nos termos da LGPD, o titular pode solicitar, conforme aplicável, confirmação do tratamento, acesso, correção, anonimização, bloqueio, eliminação, informação sobre compartilhamentos, portabilidade, revogação do consentimento e demais direitos previstos em lei.</p>
          <p>Para exercer esses direitos, envie uma mensagem para <a className="font-medium text-orange-700 underline" href="mailto:eurocenter012@gmail.com">eurocenter012@gmail.com</a>, informando seu nome, telefone utilizado no atendimento e a unidade relacionada. Poderemos solicitar informações adicionais proporcionais para confirmar a identidade e proteger os dados.</p>
        </section>

        <section className="space-y-2">
          <h2 className="text-xl font-semibold text-slate-950">9. Alterações desta política</h2>
          <p>Esta política poderá ser atualizada para refletir mudanças no aplicativo, nas integrações ou nas exigências legais. A versão vigente ficará disponível nesta página, com a data da última atualização.</p>
        </section>

        <footer className="border-t border-slate-200 pt-5 text-sm text-slate-500">
          <p>Contato: <a className="text-orange-700 underline" href="mailto:eurocenter012@gmail.com">eurocenter012@gmail.com</a></p>
          <p className="mt-2"><a className="text-orange-700 underline" href="/termos">Termos de Serviço</a> · <a className="text-orange-700 underline" href="/exclusao-de-dados">Instruções para exclusão de dados</a></p>
        </footer>
      </article>
    </main>
  );
}
