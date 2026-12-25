// ============================================
// TUTORIAL DA DASHBOARD - AGENDAFIO
// ============================================

// 1. INJETAR ESTILOS NO HEAD
const tutorialStyles = `
  /* TUTORIAL STYLES */
  .tutorial-overlay {
    /* Apenas bloqueia cliques fora do spotlight - SEM background próprio */
    position: fixed; inset: 0; background: transparent;
    z-index: 11000; display: none;
  }
  .tutorial-spotlight {
    position: fixed; z-index: 11001; pointer-events: none; box-sizing: border-box; margin: 0;
    /* O box-shadow é quem cria o escurecimento ao redor */
    box-shadow: 0 0 0 9999px rgba(0, 0, 0, 0.78);
    border-radius: 14px; border: 2px solid #3b82f6;
    background: transparent; /* transparente p/ o elemento aparecer */
    display: none;
  }
  .tutorial-balloon {
    position: fixed; z-index: 11002; box-sizing: border-box; width: 320px;
    padding: 24px; border-radius: 20px;
    background: rgba(30, 41, 59, 0.95); backdrop-filter: blur(15px);
    border: 1px solid rgba(255, 255, 255, 0.1);
    box-shadow: 0 20px 50px rgba(0,0,0,0.6);
    display: none; animation: scaleIn 0.3s ease;
  }
  @keyframes scaleIn { from { opacity: 0; transform: scale(0.9); } to { opacity: 1; transform: scale(1); } }
  .tutorial-title { font-size: 18px; font-weight: 800; margin-bottom: 8px; color: #3b82f6; display: flex; align-items: center; gap: 8px; }
  .tutorial-text { font-size: 14px; line-height: 1.6; color: #f8fafc; margin-bottom: 20px; }
  .tutorial-footer { display: flex; justify-content: space-between; gap: 10px; }
  .btn-tut { padding: 10px 18px; border-radius: 10px; font-size: 13px; font-weight: 700; cursor: pointer; border: none; transition: 0.2s; }
  .btn-tut-next { background: #3b82f6; color: white; flex: 1; }
  .btn-tut-back { background: rgba(255,255,255,0.05); color: #94a3b8; border: 1px solid rgba(255, 255, 255, 0.05); }
  .btn-tut-finish { background: #10b981; color: white; flex: 1; }
  .tutorial-step-dots { display: flex; gap: 4px; align-items: center; justify-content: center; margin-bottom: 20px; }
  .step-dot { width: 6px; height: 6px; border-radius: 50%; background: rgba(255,255,255,0.1); }
  .step-dot.active { background: #3b82f6; width: 12px; border-radius: 10px; }
  .tutorial-close {
    position: absolute; top: 12px; right: 12px; width: 30px; height: 30px;
    border: none; border-radius: 50%; background: rgba(239, 68, 68, 0.1);
    color: #ef4444; cursor: pointer; display: flex; align-items: center;
    justify-content: center; transition: 0.2s;
  }
  .tutorial-close:hover { background: #ef4444; color: white; transform: scale(1.05); }
  .tutorial-close span { font-size: 18px; font-weight: bold; }
`;
const styleEl = document.createElement('style');
styleEl.innerHTML = tutorialStyles;
document.head.appendChild(styleEl);

// 2. INJETAR HTML NA PÁGINA
const tutorialHtml = `
  <!-- TUTORIAL COMPONENTS -->
  <div id="tutorialOverlay" class="tutorial-overlay"></div>
  <div id="tutorialSpotlight" class="tutorial-spotlight"></div>
  <div id="tutorialBalloon" class="tutorial-balloon">
    <button class="tutorial-close" onclick="window.closeTutorial()" title="Fechar Tutorial">
      <span class="material-symbols-rounded">close</span>
    </button>
    <div class="tutorial-title">
      <span class="material-symbols-rounded" id="tutIcon">rocket_launch</span>
      <span id="tutTitle" style="padding-right: 20px;">Título do Passo</span>
    </div>
    <div class="tutorial-step-dots" id="tutDots"></div>
    <div class="tutorial-text" id="tutText">Descrição explicativa aqui...</div>
    <div class="tutorial-footer">
      <button id="tutBtnBack" class="btn-tut btn-tut-back" onclick="window.tutorialPrev()" style="visibility: hidden;">Voltar</button>
      <button id="tutBtnNext" class="btn-tut btn-tut-next" onclick="window.tutorialNext()">Próximo</button>
      <button id="tutBtnFinish" class="btn-tut btn-tut-finish" onclick="window.closeTutorial()" style="display:none">Concluir</button>
    </div>
  </div>
`;
document.body.insertAdjacentHTML('beforeend', tutorialHtml);

// 3. LÓGICA DO TUTORIAL
window.currentTutorialStep = 0;
window.tutorialSteps = [];

window.buildTutorialSteps = function() {
  const localUser = JSON.parse(localStorage.getItem('barber_user')) || JSON.parse(localStorage.getItem('user')) || window.user || {};
  const firstName = (localUser.name || localUser.barbershop_name || 'Barbeiro').split(' ')[0];
  return [
    {
      title: `Bem-vindo ao tutorial ${firstName}.`,
      text: 'Este é o centro de controle da sua barbearia. Vamos fazer um tour completo por todas as funcionalidades. Use os botões abaixo para avançar e voltar quando quiser.',
      icon: 'rocket_launch',
      tab: 'overview'
    },
    {
      title: 'Visão Geral em Tempo Real',
      target: '#tab-overview .stats-grid',
      text: 'Estes três cards mostram: agendamentos de hoje, receita prevista do mês e novos clientes nos últimos 30 dias. Todos atualizados automaticamente sempre que um agendamento entra.',
      icon: 'bar_chart',
      tab: 'overview'
    },
    {
      title: 'Seu Link de Agendamento',
      target: '#bookingUrl',
      text: 'Este é o link exclusivo da sua barbearia. Compartilhe no WhatsApp, Instagram e stories para que seus clientes agendem online, 24 horas por dia, sem você precisar responder mensagem.',
      icon: 'link',
      tab: 'overview'
    },
    {
      title: 'Próximos Horários do Dia',
      target: '#upcomingAppointmentsList',
      text: 'Aqui aparecem os agendamentos confirmados de hoje em ordem cronológica. Você também pode cancelar qualquer horário diretamente por aqui — o sistema envia uma mensagem automática para o cliente no WhatsApp.',
      icon: 'schedule',
      tab: 'overview'
    },
    {
      title: 'Agenda com Calendário',
      target: '#link-agenda',
      text: 'Na aba Agenda você tem um calendário completo. Clique em qualquer dia para ver todos os agendamentos. Dias com pontinhos azuis têm horários marcados. Feriados nacionais são destacados automaticamente.',
      icon: 'calendar_month',
      tab: 'agenda'
    },
    {
      title: 'Adicionar Agendamento Manual',
      target: '#tab-agenda .btn-primary-sm',
      text: 'Clique em "+ Novo" para cadastrar um agendamento manualmente (clientes que ligam ou aparecem pessoalmente). Você pode marcar o cliente como "Mensalista" e o sistema cria automaticamente o horário para as 4 semanas seguintes!',
      icon: 'add_circle',
      tab: 'agenda'
    },
    {
      title: 'Lista de Espera',
      target: '#waitlistItems',
      text: 'Quando um cliente tenta agendar em um horário lotado, ele entra na lista de espera. Se uma vaga abrir, você é avisado aqui e pode notificá-lo no WhatsApp com um clique.',
      icon: 'hourglass_top',
      tab: 'agenda'
    },
    {
      title: 'Agenda de Clientes',
      target: '#link-clientes',
      text: 'Todos os clientes que já passaram pela sua barbearia ficam aqui. Use a busca para encontrar rapidamente por nome ou telefone. Os contadores no topo mostram o total e quantos são mensalistas.',
      icon: 'contacts',
      tab: 'clientes'
    },
    {
      title: 'Programa de Fidelidade',
      target: '#clientDirectoryList',
      text: 'Cada cliente tem uma barra de progresso mostrando quantos cortes fez em relação à meta. Quando atingir a meta, recebe uma recompensa! Você define a meta lá em Configurações.',
      icon: 'workspace_premium',
      tab: 'clientes'
    },
    {
      title: 'Reativar Clientes Sumidos',
      target: '#inactiveClientsList',
      text: 'O sistema detecta automaticamente clientes que não aparecem há mais de 30 dias. Com um clique em "Reatrair", você abre o WhatsApp com uma mensagem personalizada pronta para enviar.',
      icon: 'campaign',
      tab: 'clientes'
    },
    {
      title: 'Gerenciar sua Equipe',
      target: '#link-equipe',
      text: 'Cadastre cada barbeiro da sua equipe e defina a porcentagem de comissão. O sistema calcula automaticamente quanto cada um vai receber com base nos atendimentos do mês.',
      icon: 'badge',
      tab: 'equipe'
    },
    {
      title: 'Pausas e Intervalos da Equipe',
      target: '#staffListTable',
      text: 'Cada colaborador tem um botão de xícara de café. Clique nele para definir os intervalos e almoços de cada dia. Esses horários ficam bloqueados no site — nenhum cliente consegue agendar durante a pausa.',
      icon: 'coffee',
      tab: 'equipe'
    },
    {
      title: 'Catálogo de Serviços',
      target: '#link-servicos',
      text: 'Cadastre todos os serviços que você oferece: nome, preço e duração em minutos. O cliente vai ver exatamente esses serviços na hora de fazer o agendamento online. Você pode editar ou remover a qualquer momento.',
      icon: 'content_cut',
      tab: 'servicos'
    },
    {
      title: 'Galeria de Estilos',
      target: '#link-galeria',
      text: 'Adicione fotos dos seus melhores cortes! Elas aparecem na sua página pública de agendamento, mostrando seu trabalho para novos clientes antes mesmo de agendarem. Use URL de imagem ou envie direto do celular.',
      icon: 'photo_library',
      tab: 'galeria'
    },
    {
      title: 'Painel Financeiro',
      target: '#link-financeiro',
      text: 'Veja o faturamento bruto do mês, o total pago em comissões para a equipe e o lucro líquido que fica para a casa. Tudo calculado automaticamente com base nos agendamentos confirmados.',
      icon: 'payments',
      tab: 'financeiro'
    },
    {
      title: 'Controle de Despesas',
      target: '#expDesc',
      text: 'Lance aqui todas as saídas: aluguel, energia, produtos, taxas. O sistema desconta as despesas do lucro bruto para você ter uma visão real de quanto está sobrando. Essencial para uma gestão saudável.',
      icon: 'receipt_long',
      tab: 'financeiro'
    },
    {
      title: 'Relatório Executivo em PDF',
      target: '#tab-financeiro .btn-primary-sm',
      text: 'Gere um relatório profissional em PDF com um clique: faturamento total, comissões por barbeiro, ranking dos serviços mais pedidos e extrato completo de todos os atendimentos do mês.',
      icon: 'picture_as_pdf',
      tab: 'financeiro'
    },
    {
      title: 'Seus Horários de Trabalho',
      target: '#link-horarios',
      text: 'Nesta nova aba, você define exatamente quando sua barbearia abre e fecha, incluindo o horário de almoço. O sistema é inteligente: ele bloqueia automaticamente qualquer agendamento fora desse turno ou durante sua pausa.',
      icon: 'schedule',
      tab: 'horarios'
    },
    {
      title: 'Identidade Visual e Perfil',
      target: '#link-config',
      text: 'Personalize a cor principal da sua página, suba a logo da barbearia e atualize seus dados de contato e endereço. Aqui também fica o botão para rever este tutorial sempre que precisar.',
      icon: 'palette',
      tab: 'config'
    },
    {
      title: 'Você está pronto!',
      text: `${firstName}, agora você conhece todas as ferramentas do AgendaFio. Comece cadastrando seus serviços e equipe, depois compartilhe seu link de agendamento. Em caso de dúvida, o tutorial está sempre em Configurações. Boas vendas!`,
      icon: 'celebration',
      tab: 'overview'
    }
  ];
}

window.startTutorial = function() {
  if(typeof window.switchTab === 'function') window.switchTab('overview');
  window.tutorialSteps = window.buildTutorialSteps();
  window.currentTutorialStep = 0;
  document.getElementById('tutorialOverlay').style.display = 'block';
  document.getElementById('tutorialBalloon').style.display = 'block';
  window.showTutorialStep();
}

// --- Posicionamento do destaque (spotlight) ---
// A moldura é medida de novo a cada rolagem/redimensionamento e algumas
// vezes após trocar de passo, para nunca ficar deslocada do elemento.
window._tutToken = 0;
window._tutTarget = null;
window._tutRaf = 0;
window._tutRO = null;

window._tutIsOpen = function() {
  const o = document.getElementById('tutorialOverlay');
  return !!o && o.style.display !== 'none' && o.style.display !== '';
};

window._positionTutorial = function() {
  if (!window._tutIsOpen()) return;
  const balloon = document.getElementById('tutorialBalloon');
  const spotlight = document.getElementById('tutorialSpotlight');
  const el = window._tutTarget;
  const vw = window.innerWidth, vh = window.innerHeight;
  const rect = (el && el.isConnected) ? el.getBoundingClientRect() : null;

  if (!rect || rect.width === 0 || rect.height === 0) {
    spotlight.style.display = 'none';
    balloon.style.top = '50%';
    balloon.style.left = '50%';
    balloon.style.transform = 'translate(-50%, -50%)';
    return;
  }

  // Moldura abraçando o elemento, sem passar da tela
  const PAD = 8, EDGE = 4;
  const top = Math.max(EDGE, rect.top - PAD);
  const left = Math.max(EDGE, rect.left - PAD);
  const right = Math.min(vw - EDGE, rect.right + PAD);
  const bottom = Math.min(vh - EDGE, rect.bottom + PAD);
  spotlight.style.display = 'block';
  spotlight.style.top = top + 'px';
  spotlight.style.left = left + 'px';
  spotlight.style.width = Math.max(0, right - left) + 'px';
  spotlight.style.height = Math.max(0, bottom - top) + 'px';

  // Balão: centralizado no alvo no eixo X (limitado à tela e à sidebar),
  // acima ou abaixo conforme o espaço livre
  const BALLOON_W = 320;
  const bh = balloon.offsetHeight || 220;
  const SIDEBAR_W = vw > 768 ? 280 : 0;
  const MARGIN = 20;
  let bl = rect.left + (rect.width / 2) - (BALLOON_W / 2);
  bl = Math.max(SIDEBAR_W + MARGIN, Math.min(bl, vw - BALLOON_W - MARGIN));
  const spaceBelow = vh - rect.bottom;
  const spaceAbove = rect.top;
  let bt;
  if (spaceBelow >= bh + MARGIN + 8 || spaceBelow >= spaceAbove) bt = rect.bottom + MARGIN;
  else bt = rect.top - bh - MARGIN;
  bt = Math.max(MARGIN, Math.min(bt, vh - bh - MARGIN));
  balloon.style.top = bt + 'px';
  balloon.style.left = bl + 'px';
  balloon.style.transform = 'none';
};

window._scheduleTutorialPosition = function() {
  if (window._tutRaf) return;
  window._tutRaf = requestAnimationFrame(() => {
    window._tutRaf = 0;
    window._positionTutorial();
  });
};

if (!window._tutListeners) {
  window._tutListeners = true;
  window.addEventListener('scroll', window._scheduleTutorialPosition, { passive: true, capture: true });
  window.addEventListener('resize', window._scheduleTutorialPosition);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', window._scheduleTutorialPosition);
    window.visualViewport.addEventListener('scroll', window._scheduleTutorialPosition);
  }
}

window.showTutorialStep = function() {
  const step = window.tutorialSteps[window.currentTutorialStep];
  const token = ++window._tutToken;

  if (step.tab && typeof window.switchTab === 'function') {
    window.switchTab(step.tab);
  }

  document.getElementById('tutTitle').innerText = step.title;
  document.getElementById('tutText').innerText = step.text;
  document.getElementById('tutIcon').innerText = step.icon;

  const dotsContainer = document.getElementById('tutDots');
  dotsContainer.innerHTML = window.tutorialSteps.map((_, i) => `<div class="step-dot ${i === window.currentTutorialStep ? 'active' : ''}"></div>`).join('');

  document.getElementById('tutBtnBack').style.visibility = window.currentTutorialStep === 0 ? 'hidden' : 'visible';
  if (window.currentTutorialStep === window.tutorialSteps.length - 1) {
    document.getElementById('tutBtnNext').style.display = 'none';
    document.getElementById('tutBtnFinish').style.display = 'block';
  } else {
    document.getElementById('tutBtnNext').style.display = 'block';
    document.getElementById('tutBtnFinish').style.display = 'none';
  }

  window._tutTarget = step.target ? document.querySelector(step.target) : null;

  if (window._tutRO) { window._tutRO.disconnect(); window._tutRO = null; }
  if (window._tutTarget && window.ResizeObserver) {
    window._tutRO = new ResizeObserver(window._scheduleTutorialPosition);
    window._tutRO.observe(window._tutTarget);
  }

  const settle = () => { if (token === window._tutToken) window._positionTutorial(); };

  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (token !== window._tutToken) return;
    const el = window._tutTarget;
    if (el && el.isConnected) {
      const rect = el.getBoundingClientRect();
      if (getComputedStyle(el).position !== 'fixed' && rect.height > 0) {
        const vh = window.innerHeight;
        if (rect.top < 20 || rect.bottom > vh - 20) {
          const desiredTop = Math.max(20, (vh - rect.height) / 2);
          window.scrollBy({ top: rect.top - desiredTop, behavior: 'auto' });
        }
      }
    }
    settle();
    [60, 180, 400, 800].forEach(ms => setTimeout(settle, ms));
  }));
}

window.tutorialNext = function() {
  if (window.currentTutorialStep < window.tutorialSteps.length - 1) {
    window.currentTutorialStep++;
    window.showTutorialStep();
  }
}

window.tutorialPrev = function() {
  if (window.currentTutorialStep > 0) {
    window.currentTutorialStep--;
    window.showTutorialStep();
  }
}

window.closeTutorial = function() {
  window._tutToken++;
  window._tutTarget = null;
  if (window._tutRO) { window._tutRO.disconnect(); window._tutRO = null; }
  document.getElementById('tutorialOverlay').style.display = 'none';
  document.getElementById('tutorialBalloon').style.display = 'none';
  document.getElementById('tutorialSpotlight').style.display = 'none';
  if (window.user && window.user.id) {
    localStorage.setItem('tutorial_completed_' + window.user.id, 'true');
  }
}
