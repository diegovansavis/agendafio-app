/* AgendaFio — robozinho assistente de IA no painel do barbeiro.
   Bonequinho mascote (SVG azul-marinho/dourado) com balão de fala trazendo
   o resumo inteligente do dia, gerado no servidor a partir dos dados do
   próprio barbeiro, e botões de ação. Na primeira entrada da conta ele se
   apresenta uma única vez. Atualiza ao abrir, ao voltar para a aba e de
   tempos em tempos se a agenda mudar — sem notificação, sem encher o saco.
   Se a IA falhar, o servidor manda o resumo simples. */
(function () {
  var mount = document.getElementById('aiAssistantCard');
  if (!mount) return;
  var token = localStorage.getItem('token');
  if (!token) { mount.style.display = 'none'; return; }
  var loading = false;
  var lastSignature = '';
  var introShown = false;

  var userId = '';
  try {
    var rawUser = localStorage.getItem('barber_user') || localStorage.getItem('user');
    if (rawUser) userId = String(JSON.parse(rawUser).id || '');
  } catch (e) {}
  var introLocalKey = 'ai_assistant_intro_seen_' + (userId || 'conta');

  /* Animação leve do mascote (flutuar + acenar) e entrada do balão. */
  if (!document.getElementById('aiAssistantStyle')) {
    var style = document.createElement('style');
    style.id = 'aiAssistantStyle';
    style.textContent =
      '@keyframes aiMascotBob{0%,100%{transform:translateY(0)}50%{transform:translateY(-5px)}}' +
      '@keyframes aiMascotWave{0%,100%{transform:rotate(0deg)}25%{transform:rotate(-18deg)}75%{transform:rotate(14deg)}}' +
      '@keyframes aiBubbleIn{from{opacity:0;transform:translateY(8px) scale(.98)}to{opacity:1;transform:none}}' +
      '@keyframes aiIntroIn{from{opacity:0;transform:translateY(16px) scale(.97)}to{opacity:1;transform:none}}' +
      '.ai-mascot{animation:aiMascotBob 2.6s ease-in-out infinite;flex:none;}' +
      '.ai-mascot .ai-arm{transform-origin:96px 84px;animation:aiMascotWave 1.6s ease-in-out 3;}' +
      '.ai-bubble{animation:aiBubbleIn .45s ease both;}' +
      '.ai-intro-card{animation:aiIntroIn .4s ease both;}';
    document.head.appendChild(style);
  }

  /* Bonequinho: robozinho barbeiro azul-marinho com detalhes dourados,
     tesourinha no peito e bracinho acenando. */
  function mascot(size) {
    return '<svg class="ai-mascot" width="' + size + '" height="' + size + '" viewBox="0 0 120 120" role="img" aria-label="Robozinho assistente do AgendaFio">' +
      '<line x1="60" y1="8" x2="60" y2="24" stroke="#d4af37" stroke-width="4" stroke-linecap="round"/>' +
      '<circle cx="60" cy="8" r="6" fill="#d4af37"/>' +
      '<rect x="14" y="48" width="10" height="20" rx="5" fill="#d4af37"/>' +
      '<rect x="96" y="48" width="10" height="20" rx="5" fill="#d4af37"/>' +
      '<rect x="24" y="24" width="72" height="60" rx="20" fill="#10294f" stroke="#d4af37" stroke-width="3"/>' +
      '<rect x="34" y="36" width="52" height="38" rx="14" fill="#eaf4ff"/>' +
      '<circle cx="50" cy="52" r="5" fill="#10294f"/>' +
      '<circle cx="70" cy="52" r="5" fill="#10294f"/>' +
      '<circle cx="51.5" cy="50.5" r="1.6" fill="#fff"/>' +
      '<circle cx="71.5" cy="50.5" r="1.6" fill="#fff"/>' +
      '<path d="M50 63 Q60 71 70 63" fill="none" stroke="#10294f" stroke-width="3.5" stroke-linecap="round"/>' +
      '<circle cx="42" cy="62" r="4" fill="#f6c177" opacity=".8"/>' +
      '<circle cx="78" cy="62" r="4" fill="#f6c177" opacity=".8"/>' +
      '<path d="M42 88 h36 l6 24 a6 6 0 0 1 -6 8 H42 a6 6 0 0 1 -6 -8 z" fill="#10294f" stroke="#d4af37" stroke-width="3"/>' +
      '<g stroke="#d4af37" stroke-width="3" stroke-linecap="round">' +
      '<line x1="52" y1="96" x2="68" y2="110"/><line x1="68" y1="96" x2="52" y2="110"/></g>' +
      '<circle cx="50" cy="112" r="4" fill="none" stroke="#d4af37" stroke-width="3"/>' +
      '<circle cx="70" cy="112" r="4" fill="none" stroke="#d4af37" stroke-width="3"/>' +
      '<path d="M38 94 q-14 4 -16 16" fill="none" stroke="#10294f" stroke-width="8" stroke-linecap="round"/>' +
      '<g class="ai-arm"><path d="M84 94 q14 -2 18 -14" fill="none" stroke="#10294f" stroke-width="8" stroke-linecap="round"/>' +
      '<circle cx="103" cy="78" r="6" fill="#d4af37"/></g>' +
      '</svg>';
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function money(v) { return 'R$ ' + Number(v || 0).toFixed(2).replace('.', ','); }

  function shell(inner) {
    mount.innerHTML =
      '<div style="border-radius:20px;border:1px solid rgba(59,130,246,.45);' +
      'background:linear-gradient(135deg,rgba(59,130,246,.16),rgba(59,130,246,.04));padding:18px;">' +
      '<div style="display:flex;align-items:center;gap:10px;margin-bottom:12px;">' +
      '<div style="flex:1;min-width:0;">' +
      '<div style="font-weight:800;font-size:15px;">Seu assistente</div>' +
      '<div style="font-size:12px;color:var(--text-muted,#94a3b8);">Dicas do dia para sua barbearia</div>' +
      '</div>' +
      '<button type="button" id="aiAssistantRefresh" title="Pedir outra dica" ' +
      'style="background:rgba(59,130,246,.15);color:var(--primary,#3b82f6);border:1px solid rgba(59,130,246,.4);' +
      'border-radius:999px;padding:8px 14px;font-size:12px;font-weight:800;cursor:pointer;">✨ Nova dica</button>' +
      '</div>' + inner + '</div>';
    var btn = document.getElementById('aiAssistantRefresh');
    if (btn) btn.addEventListener('click', function () { load(true); });
  }

  function bubble(html) {
    return '<div style="display:flex;gap:12px;align-items:flex-start;margin-bottom:14px;">' +
      mascot(76) +
      '<div class="ai-bubble" style="position:relative;flex:1;min-width:0;background:rgba(234,244,255,.96);color:#10294f;' +
      'border-radius:16px;padding:14px 16px;font-size:15px;line-height:1.55;">' +
      '<span style="position:absolute;left:-7px;top:26px;width:14px;height:14px;background:rgba(234,244,255,.96);transform:rotate(45deg);border-radius:3px;"></span>' +
      html + '</div></div>';
  }

  function renderLoading() {
    shell(bubble('Olhando sua agenda de hoje… ✂️'));
  }

  function chip(label, value) {
    return '<span style="background:rgba(0,0,0,.25);border:1px solid rgba(255,255,255,.08);border-radius:999px;' +
      'padding:6px 12px;font-size:12px;font-weight:700;">' + esc(label) + ' <strong>' + esc(value) + '</strong></span>';
  }

  function render(data) {
    var f = data.facts || {};
    var chips = '';
    chips += chip('✂️ Hoje:', f.cortesHoje + (f.cortesHoje === 1 ? ' corte' : ' cortes'));
    if (f.proximo) chips += chip('⏰ Próximo:', f.proximo.horario + ' ' + f.proximo.cliente);
    if (f.pendentes) chips += chip('⏳ Pendentes:', f.pendentes);
    if (f.faturamentoPrevistoHoje > 0) chips += chip('💰 Previsto:', money(f.faturamentoPrevistoHoje));
    if (f.buracos && f.buracos.length) chips += chip('🕳️ Buraco:', f.buracos[0].start + '–' + f.buracos[0].end);

    var actions = (data.actions || []).map(function (a) {
      var style = 'display:inline-flex;align-items:center;gap:6px;background:var(--primary,#3b82f6);color:#fff;' +
        'border:none;border-radius:12px;padding:11px 16px;font-size:13px;font-weight:800;cursor:pointer;text-decoration:none;';
      if (a.type === 'accept')
        return '<button type="button" class="ai-action" data-accept="' + esc(a.appointmentId) + '" style="' + style + '">' + esc(a.label) + '</button>';
      return '<a class="ai-action" href="' + esc(a.url) + '" target="_blank" rel="noopener" style="' + style + '">' + esc(a.label) + '</a>';
    }).join('');

    shell(
      bubble(esc(data.message) +
        (data.tip ? '<div style="margin-top:10px;background:rgba(16,41,79,.08);border-left:4px solid #d4af37;border-radius:10px;padding:10px 12px;font-size:14px;">💡 ' + esc(data.tip) + '</div>' : '')) +
      '<div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:' + (actions ? '14px' : '0') + ';">' + chips + '</div>' +
      (actions ? '<div style="display:flex;flex-wrap:wrap;gap:10px;">' + actions + '</div>' : '')
    );

    mount.querySelectorAll('[data-accept]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        btn.disabled = true; btn.textContent = 'Aceitando…';
        try {
          var res = await fetch('/api/appointments/' + encodeURIComponent(btn.getAttribute('data-accept')) + '/status', {
            method: 'PATCH', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: 'confirmed' })
          });
          if (!res.ok) throw new Error('erro');
          if (typeof window.fetchData === 'function') { try { window.fetchData(); } catch (e) {} }
          if (typeof window.loadDashboardData === 'function') { try { window.loadDashboardData(); } catch (e) {} }
          load(false);
        } catch (e) {
          btn.disabled = false; btn.textContent = 'Tentar de novo';
        }
      });
    });
  }

  /* Apresentação na primeira entrada da conta (uma vez só, guardado no
     servidor e também no aparelho). */
  function showIntro() {
    if (introShown || localStorage.getItem(introLocalKey)) return;
    introShown = true;
    var overlay = document.createElement('div');
    overlay.id = 'aiAssistantIntro';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:90000;background:rgba(3,7,18,.72);' +
      'display:flex;align-items:center;justify-content:center;padding:20px;';
    overlay.innerHTML =
      '<div class="ai-intro-card" style="width:100%;max-width:420px;background:linear-gradient(160deg,#10294f,#0b1a33);' +
      'border:1px solid rgba(212,175,55,.55);border-radius:26px;padding:26px 24px;text-align:center;color:#fff;' +
      'box-shadow:0 24px 60px rgba(0,0,0,.55);">' +
      '<div style="display:flex;justify-content:center;margin-bottom:6px;">' + mascot(150) + '</div>' +
      '<div class="ai-bubble" style="position:relative;background:rgba(234,244,255,.97);color:#10294f;border-radius:18px;' +
      'padding:16px 18px;font-size:16px;line-height:1.55;text-align:left;margin-bottom:16px;">' +
      '<span style="position:absolute;left:50%;top:-7px;width:14px;height:14px;margin-left:-7px;background:rgba(234,244,255,.97);transform:rotate(45deg);border-radius:3px;"></span>' +
      '<strong>Olá! Sou seu agente de IA</strong> 🤖✂️<br>' +
      'Vou ajudar no seu dia a dia com as tarefas do seu serviço: acompanho os cortes do dia, ' +
      'aviso dos agendamentos pendentes, dos horários vagos e até dos clientes sumidos. ' +
      'É só olhar meu cartão aqui no painel!' +
      '</div>' +
      '<button type="button" id="aiAssistantIntroOk" style="width:100%;background:#d4af37;color:#10294f;border:none;' +
      'border-radius:14px;padding:15px;font-size:15px;font-weight:900;cursor:pointer;">Entendi, vamos lá!</button>' +
      '</div>';
    document.body.appendChild(overlay);
    function dismiss() {
      localStorage.setItem(introLocalKey, '1');
      overlay.remove();
      fetch('/api/barber/ai-assistant/intro-seen', {
        method: 'POST', headers: { Authorization: 'Bearer ' + token }
      }).catch(function () {});
    }
    document.getElementById('aiAssistantIntroOk').addEventListener('click', dismiss);
    overlay.addEventListener('click', function (e) { if (e.target === overlay) dismiss(); });
  }

  async function load(refresh) {
    if (loading) return;
    loading = true;
    if (!lastSignature) renderLoading();
    try {
      var res = await fetch('/api/barber/ai-assistant' + (refresh ? '?refresh=1' : ''), {
        headers: { Authorization: 'Bearer ' + token }
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      var data = await res.json();
      var sig = JSON.stringify([data.message, data.tip, data.actions, data.facts]);
      if (refresh || sig !== lastSignature) { render(data); lastSignature = sig; }
      if (!data.introSeen) showIntro();
    } catch (e) {
      if (!lastSignature) {
        shell(bubble('Não consegui olhar sua agenda agora. Toque em “Nova dica” para tentar de novo.'));
      }
    } finally { loading = false; }
  }

  load(false);
  /* Agenda mudou (novo agendamento, aceite etc.): confere de tempos em
     tempos só com a aba visível; o servidor usa cache e só chama a IA
     quando algo relevante muda. */
  setInterval(function () { if (!document.hidden) load(false); }, 60000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) load(false); });
  window.refreshAiAssistant = function () { load(false); };
})();
