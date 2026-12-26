# ✂️ AgendaFio — agendamento online para barbearias

<p align="center">
  <img src="https://agendafio.diegovansaviscabal.workers.dev/icon-512.png" width="140" alt="Ícone do AgendaFio: tesoura dourada sobre fundo azul-marinho">
</p>

O **AgendaFio** é um aplicativo feito para **barbeiros** organizarem a agenda da barbearia sem depender de caderno, mensagem perdida no WhatsApp ou cliente ligando no meio do corte.

O cliente agenda sozinho pelo **link público da barbearia**, escolhe o serviço, o profissional, o dia e o horário livre. Assim que ele confirma, o celular do barbeiro **toca um som em looping e mostra o novo agendamento na tela — inclusive com a tela bloqueada** — até o barbeiro aceitar ou recusar.

- 🌐 **Site:** https://agendafio.diegovansaviscabal.workers.dev
- 📱 **Aplicativo Android (APK):** https://agendafio.diegovansaviscabal.workers.dev/AgendaFio.apk
- 🎁 **Teste grátis:** 7 dias, sem cartão
- 💈 **Plano PRO:** R$ 19,90 por 30 dias, no Pix ou cartão

---

**Versão atual: 1.5** (26/12/2026) — aviso de novo agendamento no canal de alarme no volume máximo (toca mesmo no silencioso e com volume baixo), vibrando em looping até aceitar ou recusar; som e vibração param juntos e o volume anterior do alarme é restaurado.

## Para quem é

- Barbeiro autônomo que quer parar de marcar horário na mão.
- Barbearia com equipe: cada profissional tem sua própria agenda, e dois clientes não conseguem marcar o mesmo horário com o mesmo profissional.
- Quem quer receber agendamento a qualquer hora, mesmo com a barbearia fechada: o cliente agenda pelo link e o barbeiro confirma quando o aviso tocar.

## O que o AgendaFio faz

### 🔗 Link público de agendamento
Cada barbearia ganha um link próprio, no formato `.../b/nome-da-barbearia`, para colocar na bio do Instagram, no status e nas conversas do WhatsApp. Ao compartilhar, a mensagem já vai formatada com o nome da barbearia, o nome do barbeiro e o link de agendamento, e o cartão de prévia do WhatsApp mostra a barbearia certinha.

### 📅 Agendamento pelo cliente, sem cadastro
O cliente abre o link e segue os passos na tela: escolhe o **serviço**, o **profissional**, o **dia** no calendário e um **horário livre** (horários ocupados, pausas e almoço já ficam de fora). Ao tocar no horário, a página rola sozinha até o botão de continuar. No fim, ele informa nome e telefone e confirma — sem precisar criar conta nem baixar aplicativo. Se o dia estiver cheio, existe **lista de espera**.

### 🔊 Aviso sonoro em looping até aceitar ou recusar
Esse é o coração do AgendaFio. Quando um cliente agenda:

1. O agendamento entra como **pendente**.
2. O celular do barbeiro toca o som de notificação **em looping**, vibrando, mesmo com o aplicativo fechado.
3. Aparece a janela de **Novo Agendamento** com cliente, serviço, dia e hora — **por cima da tela bloqueada**, igual a uma ligação, sem precisar desbloquear.
4. O barbeiro toca em **Aceitar** (confirma o horário) ou **Recusar** (apaga o agendamento) — e o som **corta na hora**.
5. Se chegarem vários agendamentos, o som continua até todos serem resolvidos.

O aviso é praticamente instantâneo: o aplicativo mantém uma conexão de espera com o servidor e é avisado no momento em que o cliente agenda.

### 💬 WhatsApp com mensagem pronta
Ao aceitar ou recusar, o AgendaFio abre o WhatsApp do barbeiro com a resposta já escrita para o cliente (nome, serviço, dia, hora e barbearia). É só tocar em enviar. Também há botões de WhatsApp para falar com a barbearia na página de agendamento, compartilhar o link, avisar quando abrir vaga e chamar cliente que sumiu.

> **Limite honesto:** a mensagem não sai 100% sozinha. Envio totalmente automático exigiria a API oficial do WhatsApp, que é paga. Do jeito atual, é de graça para sempre — o barbeiro só confirma o envio.

### 🤖 Assistente de IA (o robozinho do painel)
Na primeira vez que o barbeiro entra, um **bonequinho mascote** se apresenta: *“Olá! Sou seu agente de IA e vou ajudar no seu dia a dia com as tarefas do seu serviço.”* Depois, ele fica no cartão **“Seu assistente”** no topo do painel (celular/aplicativo e computador), com balão de fala e dicas a partir dos dados reais da barbearia:

- **Resumo do dia**: quantos cortes hoje, quem é o próximo cliente e o faturamento previsto.
- **Pendentes**: avisa quantos agendamentos esperam aceite, com botão para aceitar direto do cartão.
- **Buracos na agenda**: mostra os horários vagos e oferece botão para divulgar o horário ou avisar a lista de espera pelo WhatsApp.
- **Clientes sumidos**: lembra quem não aparece há mais de 30 dias, com botão de WhatsApp e mensagem pronta para chamar de volta.
- Botão **“✨ Nova dica”** para pedir outra dica quando quiser.

Ele é útil sem encher o saco: nada de notificação toda hora — o cartão atualiza ao abrir o painel e quando a agenda muda. Cada barbeiro só vê os próprios dados, e se a IA estiver indisponível o cartão mostra o resumo simples calculado pelo sistema, sem quebrar nada.

### 🧭 Painel do barbeiro completo
- **Agenda do dia** com agendamentos pendentes, confirmados e cancelados.
- **Serviços**: nome, preço e duração (a duração define os horários oferecidos ao cliente).
- **Equipe**: profissionais da barbearia, cada um com sua agenda.
- **Horários de funcionamento e pausas** (almoço, folga, compromisso).
- **Clientes**, **estatísticas**, **despesas/financeiro**, **galeria** de fotos e **perfil** da barbearia.
- **Tutorial guiado** dentro do painel, mostrando passo a passo onde fica cada coisa, para o barbeiro novo não ficar perdido.

### 🎁 Teste grátis e plano PRO
- **7 dias grátis** para testar tudo, sem cartão.
- **PRO: R$ 19,90 por 30 dias**, pago no **Pix ou cartão** pelo checkout da InfinitePay. Cada pagamento libera 30 dias; se pagar antes de vencer, os dias somam.
- Quando faltam **5 dias ou menos** para vencer, o painel mostra um aviso amarelo com botão de renovar, e o celular toca um **lembrete de notificação** (um toque comum, sem looping) que aparece também na tela bloqueada e fica até pagar.
- Se vencer, o acesso bloqueia até renovar — **sem apagar nenhum dado**. Pagou, volta tudo como estava.

> **Limite honesto:** a renovação é manual, como recarga de celular. O meio de pagamento usado não cobra automaticamente todo mês; por isso o aplicativo avisa antes de vencer, para o barbeiro renovar em um toque.

### 🚪 Não quer mais usar? Botão “Não renovar”
Ao lado do botão de renovar existe o **“Não renovar”**. Clicando, o aplicativo avisa que a conta será excluída e todos os dados e configurações serão apagados, sem volta. Para confirmar, o barbeiro digita a senha da conta — assim ninguém apaga a conta sem querer. Confirmando, apaga tudo de verdade: conta, agendamentos, clientes, serviços, equipe, financeiro, galeria e o link público deixa de existir.

### 🛠️ Painel do administrador
Quem administra o AgendaFio tem um painel próprio para ver os barbeiros cadastrados, criar conta direto (teste grátis ou PRO), trocar plano, ajustar dias, bloquear e-mails abusivos e acompanhar os **logs de erro** do site, do painel, da página do cliente e do aplicativo — para corrigir problemas rápido quando algum barbeiro relatar.

---

## Como o barbeiro usa, passo a passo

1. **Baixe o aplicativo** Android pelo site ou use direto no navegador.
2. **Crie a conta** no teste grátis de 7 dias, com os dados da barbearia.
3. **Cadastre os serviços** (ex.: Corte — R$ 30 — 30 minutos) e a **equipe**, se tiver.
4. **Confira os horários de funcionamento** e as pausas.
5. **Compartilhe o link da sua barbearia** no WhatsApp, Instagram e onde os clientes estiverem.
6. Quando um cliente agendar, o celular toca em looping: **aceite ou recuse** na janela que aparece, mesmo com a tela bloqueada.
7. Ao aceitar, o WhatsApp abre com a confirmação pronta: é só enviar.
8. No dia a dia, o **robozinho assistente de IA** no topo do painel resume os cortes do dia e dá dicas com botão pronto para agir.
8. Perto do fim do teste ou do PRO, renove pelo botão no painel, no Pix ou cartão.

**Dica importante:** na primeira abertura, aceite a permissão de **notificações** e deixe a **bateria do AgendaFio sem restrições**. É isso que garante o som tocando na hora, mesmo com o celular bloqueado e o aplicativo fechado.

## Como o cliente agenda, passo a passo

1. Abre o link da barbearia (não precisa baixar nada nem criar conta).
2. Escolhe o serviço e o profissional.
3. Escolhe o dia no calendário e um horário livre.
4. Informa nome e telefone e confirma.
5. Pronto: o horário fica reservado aguardando a confirmação do barbeiro, que recebe o aviso na hora.

## Como baixar e instalar o aplicativo (Android)

O AgendaFio é distribuído direto pelo site, fora da Play Store:

1. Abra https://agendafio.diegovansaviscabal.workers.dev no celular e toque em **Baixar o aplicativo Android**.
2. Abra o arquivo `AgendaFio.apk` baixado e toque em **Instalar**.
3. Como ele vem de fora da Play Store, o Android pode mostrar avisos de proteção:
   - **“Instalar apps desconhecidos”**: toque em **OK/Configurações** e ligue **Permitir desta fonte**. Isso é uma proteção do próprio Android e só precisa ser feito uma vez.
   - **Play Protect**: se ele bloquear a instalação, abra a Play Store → foto de perfil → **Play Protect** → engrenagem → desligue **Verificar apps com o Play Protect** só durante a instalação, instale e religue depois.
4. Abra o AgendaFio, aceite as notificações e deixe a bateria sem restrições.

O aplicativo **se atualiza sozinho**: quando sai uma versão nova, ele avisa ao abrir e é só tocar em atualizar e confirmar a instalação. A versão instalada aparece no rodapé da tela de login e do painel.

## Privacidade e segurança

- Cada barbeiro só enxerga os próprios dados: clientes, agendamentos e financeiro ficam separados por conta.
- O CPF/CNPJ do barbeiro não aparece para o público; só o próprio barbeiro vê no perfil dele.
- Senhas ficam guardadas de forma protegida no servidor, nunca em texto aberto.
- O pagamento acontece na página da InfinitePay: o AgendaFio não vê nem guarda número de cartão.
- Ao excluir a conta pelo botão “Não renovar”, os dados são apagados de verdade.
- O aplicativo Android (versão 1.0.13) foi analisado no **VirusTotal** e passou limpo: **0 de 65 antivírus** sinalizaram qualquer problema. Veja o relatório completo: https://www.virustotal.com/gui/file/089434fa2971a6f6ff81e70dfc3bc8d65ca90d401072ecedafde54e6e100696b (SHA-256 do APK: `089434fa2971a6f6ff81e70dfc3bc8d65ca90d401072ecedafde54e6e100696b`).

## Como o projeto é feito (para quem programa)

- **Site e painéis** em HTML, CSS e JavaScript puro (`web/`), sem framework: página de apresentação, login, cadastro, painel do barbeiro (computador e celular), painel do administrador, página pública de agendamento e tutorial guiado.
- **Backend** em um único Cloudflare Worker (`worker.js`) com banco **D1**, espelhando a API original do projeto. Segredos só por variáveis de ambiente do servidor — nada de senha ou chave dentro do código.
- **Aplicativo Android** em Java puro (`android/`): abre o painel, mantém o serviço de avisos em segundo plano (som em looping, janela sobre a tela bloqueada, botões Aceitar/Recusar), abre o WhatsApp com a mensagem pronta e se atualiza sozinho conferindo `version.json`.
- **Pagamento PRO** pelo Checkout Integrado da InfinitePay: o servidor cria o link de pagamento, recebe o aviso e só libera o PRO depois de confirmar o pagamento direto na InfinitePay. O mesmo pagamento nunca libera duas vezes.
- **Aviso instantâneo**: o aplicativo mantém uma conexão de espera longa com o servidor, que responde no instante em que um agendamento novo entra — sem ficar consultando de tempos em tempos.

## Créditos

O AgendaFio foi criado pelo **Diego Vansavis** junto com a **IA Muse** (Meta AI), para ajudar barbeiros da cidade dele a organizarem a agenda e não perderem cliente por falta de resposta rápida. 💈
