// ============================================
// TUTORIAL DA DASHBOARD MOBILE - AGENDAFIO
// ============================================

// 1. INJETAR ESTILOS NO HEAD
const tutorialStyles = `
  /* TUTORIAL STYLES MOBILE */
  .tutorial-overlay {
    position: fixed; inset: 0; background: transparent;
    z-index: 11000; display: none;
  }
  .tutorial-spotlight {
    position: fixed; z-index: 11001; pointer-events: none; box-sizing: border-box; margin: 0;
    box-shadow: 0 0 0 9999px rgba(0, 0, 0, 0.78);
    border-radius: 14px; border: 2px solid #3b82f6;
    background: transparent;
    display: none;
  }
  .tutorial-balloon {
    position: fixed; z-index: 11002; box-sizing: border-box; width: 85%; max-width: 340px;
    padding: 20px; border-radius: 24px;
    background: rgba(15, 23, 42, 0.95); backdrop-filter: blur(15px);
    border: 1px solid rgba(255, 255, 255, 0.1);
    box-shadow: 0 20px 50px rgba(0,0,0,0.6);
    display: none; animation: scaleIn 0.3s ease;
    left: 50%; transform: translateX(-50%);
  }
  @keyframes scaleIn { from { opacity: 0; transform: translateX(-50%) scale(0.9); } to { opacity: 1; transform: translateX(-50%) scale(1); } }
  .tutorial-title { font-size: 17px; font-weight: 800; margin-bottom: 8px; color: #3b82f6; display: flex; align-items: center; gap: 8px; }
  .tutorial-text { font-size: 13px; line-height: 1.5; color: #f8fafc; margin-bottom: 18px; }
  .tutorial-footer { display: flex; justify-content: space-between; gap: 10px; }
  .btn-tut { padding: 12px 16px; border-radius: 12px; font-size: 13px; font-weight: 700; cursor: pointer; border: none; transition: 0.2s; }
  .btn-tut-next { background: #3b82f6; color: white; flex: 1; }
  .btn-tut-back { background: rgba(255,255,255,0.05); color: #94a3b8; border: 1px solid rgba(255, 255, 255, 0.05); }
  .btn-tut-finish { background: #10b981; color: white; flex: 1; }
  .tutorial-step-dots { display: flex; gap: 4px; align-items: center; justify-content: center; margin-bottom: 15px; }
  .step-dot { width: 5px; height: 5px; border-radius: 50%; background: rgba(255,255,255,0.1); }
  .step-dot.active { background: #3b82f6; width: 10px; border-radius: 10px; }
  .tutorial-close {
    position: absolute; top: 10px; right: 10px; width: 28px; height: 28px;
    border: none; border-radius: 50%; background: rgba(239, 68, 68, 0.1);
    color: #ef4444; cursor: pointer; display: flex; align-items: center;
    justify-content: center;
  }
  .tutorial-close span { font-size: 16px; font-weight: bold; }
`;
const styleEl = document.createElement('style');
styleEl.innerHTML = tutorialStyles;
document.head.appendChild(styleEl);

// 2. INJETAR HTML NA PÁGINA
const tutorialHtml = `
  <div id="tutorialOverlay" class="tutorial-overlay"></div>
  <div id="tutorialSpotlight" class="tutorial-spotlight"></div>
  <div id="tutorialBalloon" class="tutorial-balloon">
    <button class="tutorial-close" onclick="window.closeTutorial()">
      <span class="material-symbols-rounded">close</span>
    </button>
    <div class="tutorial-title">
      <span class="material-symbols-rounded" id="tutIcon">rocket_launch</span>
      <span id="tutTitle">Título</span>
    </div>
    <div class="tutorial-step-dots" id="tutDots"></div>
    <div class="tutorial-text" id="tutText">Descrição explicativa...</div>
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
  const localUser = JSON.parse(localStorage.getItem('barber_user')) || JSON.parse(localStorage.getItem('user')) || {};
  const firstName = (localUser.name || 'Barbeiro').split(' ')[0];
  return [
    {
      title: `Olá, ${firstName}!`,
      text: 'Bem-vindo à sua nova Dashboard Mobile. Vamos conhecer as ferramentas que vão facilitar sua rotina.',
      icon: 'waving_hand',
      tab: 'home'
    },
    {
      title: 'Resumo do Dia',
      target: '.scroller',
      text: 'Aqui você vê rapidamente: agendamentos de hoje, receita prevista e novos clientes. Deslize para o lado para ver todos.',
      icon: 'analytics',
      tab: 'home'
    },
    {
      title: 'Próximos Horários',
      target: '#m-next-list',
      text: 'Os próximos cortes confirmados aparecem aqui. Você pode ver detalhes ou cancelar se necessário.',
      icon: 'schedule',
      tab: 'home'
    },
    {
      title: 'Seu Link de Agendamento',
      target: '#m-booking-url',
      text: 'Este é o link que você deve colocar no seu Instagram. Seus clientes agendam sozinhos por aqui!',
      icon: 'link',
      tab: 'home'
    },
    {
      title: 'Agenda Completa',
      target: '#btn-agenda',
      text: 'No calendário, você gerencia todos os dias do mês. Toque em um dia para ver os horários marcados.',
      icon: 'calendar_month',
      tab: 'agenda'
    },
    {
      title: 'Lista de Espera',
      target: '#card-waitlist',
      text: 'Se alguém tentar agendar e estiver lotado, ele entra na lista de espera. Você pode avisá-lo se abrir vaga.',
      icon: 'hourglass_top',
      tab: 'agenda'
    },
    {
      title: 'Agendamento Manual',
      target: '.fab',
      text: 'Use este botão para cadastrar clientes que ligam ou aparecem na barbearia. É super rápido!',
      icon: 'add_circle',
      tab: 'home'
    },
    {
      title: 'Diretório de Clientes',
      target: '#btn-clientes',
      text: 'Aqui ficam todos os seus clientes, histórico de visitas e o status do Programa de Fidelidade.',
      icon: 'group',
      tab: 'clientes'
    },
    {
      title: 'Atrair Clientes Sumidos',
      target: '#card-marketing',
      text: 'O sistema avisa quem não aparece há mais de 30 dias. Um toque e você envia um convite no WhatsApp!',
      icon: 'campaign',
      tab: 'clientes'
    },
    {
      title: 'Menu Lateral',
      target: '#btn-nav-menu',
      text: 'Toque aqui para acessar as configurações avançadas: Equipe, Serviços, Financeiro e muito mais.',
      icon: 'menu',
      tab: 'home'
    },
    {
      title: 'Tudo Pronto!',
      text: 'Agora você já sabe o básico. Comece configurando seus serviços no Menu e compartilhe seu link! Boas vendas!',
      icon: 'celebration',
      tab: 'home'
    }
  ];
}

window.startTutorial = function() {
  window.tutorialSteps = window.buildTutorialSteps();
  window.currentTutorialStep = 0;
  document.getElementById('tutorialOverlay').style.display = 'block';
  document.getElementById('tutorialBalloon').style.display = 'block';
  window.showTutorialStep();
}

// --- Posicionamento do destaque (spotlight) ---
// A moldura é medida de novo a cada rolagem/redimensionamento e algumas
// vezes após trocar de passo, para nunca ficar deslocada do elemento
// (antes era medida uma vez só, no meio da rolagem suave, e desalinhava).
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
    balloon.style.left = '50%';
    balloon.style.top = '50%';
    balloon.style.transform = 'translate(-50%, -50%)';
    return;
  }

  // Moldura abraçando o elemento, sem passar da tela
  const PAD = 6, EDGE = 4;
  const top = Math.max(EDGE, rect.top - PAD);
  const left = Math.max(EDGE, rect.left - PAD);
  const right = Math.min(vw - EDGE, rect.right + PAD);
  const bottom = Math.min(vh - EDGE, rect.bottom + PAD);
  spotlight.style.display = 'block';
  spotlight.style.top = top + 'px';
  spotlight.style.left = left + 'px';
  spotlight.style.width = Math.max(0, right - left) + 'px';
  spotlight.style.height = Math.max(0, bottom - top) + 'px';

  // Balão acima ou abaixo do elemento, conforme o espaço livre
  balloon.style.left = '50%';
  balloon.style.transform = 'translateX(-50%)';
  const bh = balloon.offsetHeight || 200;
  const spaceBelow = vh - rect.bottom;
  const spaceAbove = rect.top;
  let bt;
  if (spaceBelow >= bh + 28 || spaceBelow >= spaceAbove) bt = rect.bottom + 16;
  else bt = rect.top - bh - 16;
  bt = Math.max(10, Math.min(bt, vh - bh - 10));
  balloon.style.top = bt + 'px';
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

  if (step.tab && typeof window.tab === 'function') {
    window.tab(step.tab);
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

  // Se o tamanho do elemento mudar (conteúdo carregando), reposiciona
  if (window._tutRO) { window._tutRO.disconnect(); window._tutRO = null; }
  if (window._tutTarget && window.ResizeObserver) {
    window._tutRO = new ResizeObserver(window._scheduleTutorialPosition);
    window._tutRO.observe(window._tutTarget);
  }

  const settle = () => { if (token === window._tutToken) window._positionTutorial(); };

  // Espera a aba trocar/renderizar, rola até o elemento (instantâneo,
  // sem rolagem suave para a medição não ficar para trás) e posiciona.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (token !== window._tutToken) return;
    const el = window._tutTarget;
    if (el && el.isConnected) {
      const rect = el.getBoundingClientRect();
      const fixed = getComputedStyle(el).position === 'fixed' || !!el.closest('.bottom-nav');
      if (!fixed && rect.height > 0) {
        const vh = window.innerHeight;
        // Área útil: abaixo do cabeçalho fixo e acima da barra inferior
        if (rect.top < 80 || rect.bottom > vh - 115) {
          const desiredTop = Math.max(80, (vh - rect.height) / 2);
          window.scrollBy({ top: rect.top - desiredTop, behavior: 'auto' });
        }
      }
    }
    settle();
    // Reposiciona enquanto fontes/conteúdo/animação da aba assentam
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
  const localUser = JSON.parse(localStorage.getItem('barber_user')) || JSON.parse(localStorage.getItem('user')) || {};
  if (localUser.id) {
    localStorage.setItem('tutorial_mobile_completed_' + localUser.id, 'true');
  }
}
