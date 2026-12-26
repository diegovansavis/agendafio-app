// AgendaFio — backend no Cloudflare Worker + D1 (grátis).
// Espelha os endpoints do api.ts original (Express + Supabase), sem depender
// do Supabase pausado. Segredos só via bindings: AUTH_SECRET, ADMIN_EMAIL,
// ADMIN_PASSWORD_HASH. Pagamento Pro: InfinitePay Checkout Integrado
// (handle público, sem chave; cada pagamento = 30 dias, renovação manual).
const enc = new TextEncoder();
const dec = new TextDecoder();
function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}
function b64u(buf) { let s = ''; const b = new Uint8Array(buf); for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function unb64u(s) { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; const bin = atob(s); const b = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i); return b; }
async function pbkdf2(password, saltB64) {
  const salt = saltB64 ? unb64u(saltB64) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, key, 256);
  return 'pbkdf2$' + b64u(salt) + '$' + b64u(bits);
}
async function checkPassword(password, stored) {
  if (!stored || !stored.startsWith('pbkdf2$')) return false;
  const [, salt] = stored.split('$');
  const calc = await pbkdf2(password, salt);
  return timingEq(calc, stored);
}
function timingEq(a, b) { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }
async function hmac(secret, data) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}
async function makeToken(env, payload) {
  const body = b64u(enc.encode(JSON.stringify({ ...payload, exp: Date.now() + 30 * 24 * 3600 * 1000 })));
  return body + '.' + await hmac(env.AUTH_SECRET, body);
}
async function readToken(env, req) {
  const h = req.headers.get('Authorization') || '';
  const t = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!t || !t.includes('.')) return null;
  const [body, sig] = t.split('.');
  if (!timingEq(sig, await hmac(env.AUTH_SECRET, body))) return null;
  try { const p = JSON.parse(dec.decode(unb64u(body))); return p.exp > Date.now() ? p : null; } catch { return null; }
}
// --- D1 document store ---
let schemaReady = null;
function ensureSchema(env) {
  if (!schemaReady) schemaReady = env.DB.prepare('CREATE TABLE IF NOT EXISTS records (collection TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (collection, id))').run();
  return schemaReady;
}
async function all(env, col) {
  await ensureSchema(env);
  const { results } = await env.DB.prepare('SELECT data FROM records WHERE collection=? ORDER BY created_at ASC').bind(col).all();
  return results.map(r => JSON.parse(r.data));
}
async function getOne(env, col, id) {
  await ensureSchema(env);
  const r = await env.DB.prepare('SELECT data FROM records WHERE collection=? AND id=?').bind(col, String(id)).first();
  return r ? JSON.parse(r.data) : null;
}
async function put(env, col, obj) {
  await ensureSchema(env);
  if (!obj.id) obj.id = crypto.randomUUID();
  if (!obj.created_at) obj.created_at = new Date().toISOString();
  await env.DB.prepare('INSERT INTO records (collection,id,data,created_at) VALUES (?,?,?,?) ON CONFLICT(collection,id) DO UPDATE SET data=excluded.data')
    .bind(col, String(obj.id), JSON.stringify(obj), obj.created_at).run();
  return obj;
}
async function del(env, col, id) {
  await ensureSchema(env);
  await env.DB.prepare('DELETE FROM records WHERE collection=? AND id=?').bind(col, String(id)).run();
}
function publicBarber(b) { if (!b) return b; const { password, cpf, ...rest } = b; return rest; }
// Para o próprio barbeiro autenticado (login/perfil): inclui o CPF/CNPJ dele.
function ownBarber(b) { if (!b) return b; const { password, ...rest } = b; return rest; }
async function logError(env, source, where, message, context) {
  try {
    const clean = (v, n) => String(v == null ? '' : v).replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]').replace(/\b\d{8,}\b/g, '[numero]').slice(0, n);
    const entry = { source: clean(source, 40), where: clean(where, 200), message: clean(message, 500), context: clean(context, 500) };
    // Agrupa repetição: mesmo erro de novo só soma no contador e atualiza a
    // hora da última vez, em vez de encher o painel com centenas de linhas.
    const logs = await all(env, 'error_logs');
    const dup = [...logs].reverse().find(l => l.source === entry.source && l.where === entry.where && l.message === entry.message);
    if (dup) { dup.count = (dup.count || 1) + 1; dup.last_at = new Date().toISOString(); await put(env, 'error_logs', dup); return; }
    await put(env, 'error_logs', { ...entry, count: 1, last_at: new Date().toISOString() });
    if (logs.length >= 500) for (const old of logs.slice(0, logs.length - 499)) await del(env, 'error_logs', old.id);
  } catch {}
}
// Plano/vencimento para o lembrete sonoro no APK (sem dados sensíveis).
function planInfo(b) { return b ? { plan: b.plan || 'free', expires_at: b.expires_at || null, status: b.status || null } : null; }
function slugify(s) { return (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }

const INFINITEPAY_HANDLE = 'diegovansavis';
const PRO_PRICE_CENTS = 1990;
const PRO_DAYS = 30;
async function createProCheckout(env, origin, order) {
  const resp = await fetch('https://api.checkout.infinitepay.io/links', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      handle: INFINITEPAY_HANDLE,
      items: [{ description: 'AgendaFio PRO — 30 dias', quantity: 1, price: PRO_PRICE_CENTS }],
      order_nsu: order.id,
      redirect_url: origin + (order.kind === 'register' ? '/login.html?pagamento=retorno' : '/dashboard.html?pagamento=retorno'),
      webhook_url: origin + '/api/webhooks/infinitepay',
    }),
  });
  const data = await resp.json().catch(() => ({}));
  const checkoutUrl = data.url || data.data?.url || data.checkoutUrl;
  if (!resp.ok || !checkoutUrl) {
    await logError(env, 'servidor', 'infinitepay links', 'Falha ao criar link: HTTP ' + resp.status, JSON.stringify(data).slice(0, 300));
    return null;
  }
  order.checkout_url = checkoutUrl; await put(env, 'payment_orders', order);
  return checkoutUrl;
}
async function activatePro(env, user) {
  const now = Date.now();
  const current = user.expires_at ? new Date(user.expires_at).getTime() : 0;
  const base = (user.plan === 'pro' && current > now) ? current : now;
  user.plan = 'pro'; user.status = 'active';
  user.expires_at = new Date(base + PRO_DAYS * 864e5).toISOString();
  await put(env, 'barbers', user);
  return user;
}
// Confirma um pagamento InfinitePay: o webhook não tem assinatura, então só
// libera depois do payment_check responder paid:true. Idempotente pelo
// status do pedido (mesmo pagamento nunca libera duas vezes).
async function processInfinitePayPayment(env, payload) {
  const src = payload.data && typeof payload.data === 'object' ? { ...payload, ...payload.data } : payload;
  const orderNsu = src.order_nsu || src.orderNsu || '';
  const transactionNsu = src.transaction_nsu || src.transactionNsu || '';
  const slug = src.slug || src.invoice_slug || src.invoiceSlug || '';
  if (!orderNsu) return { ok: false, reason: 'sem order_nsu' };
  const order = await getOne(env, 'payment_orders', orderNsu);
  if (!order) { await logError(env, 'servidor', 'infinitepay webhook', 'Pedido desconhecido ignorado', ''); return { ok: false, reason: 'pedido desconhecido' }; }
  if (order.status === 'paid') return { ok: true, already: true };
  if (!transactionNsu || !slug) return { ok: false, reason: 'sem transaction_nsu/slug para confirmar' };
  const resp = await fetch('https://api.checkout.infinitepay.io/payment_check', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ handle: INFINITEPAY_HANDLE, order_nsu: orderNsu, transaction_nsu: transactionNsu, slug }),
  });
  const check = await resp.json().catch(() => ({}));
  if (!resp.ok || check.paid !== true) return { ok: false, reason: 'payment_check não confirmou pagamento' };
  const paidAmount = Number(check.paid_amount ?? check.amount ?? PRO_PRICE_CENTS);
  if (paidAmount < PRO_PRICE_CENTS) { await logError(env, 'servidor', 'infinitepay webhook', 'Valor pago menor que o Pro', ''); return { ok: false, reason: 'valor menor' }; }
  order.status = 'paid'; order.transaction_nsu = transactionNsu; order.paid_at = new Date().toISOString();
  await put(env, 'payment_orders', order);
  if (order.kind === 'upgrade' && order.user_id) {
    const user = await getOne(env, 'barbers', order.user_id);
    if (user) await activatePro(env, user);
  } else if (order.kind === 'register' && order.pending_id) {
    const pending = await getOne(env, 'pending_registrations', order.pending_id);
    if (pending) {
      const barbers = await all(env, 'barbers');
      const existing = barbers.find(b => (b.email || '').toLowerCase() === (pending.email || '').toLowerCase());
      if (existing) await activatePro(env, existing);
      else {
        const { billingCycle, ...rest } = pending;
        await put(env, 'barbers', { ...rest, id: undefined, plan: 'pro', status: 'active', expires_at: new Date(Date.now() + PRO_DAYS * 864e5).toISOString() });
      }
      await del(env, 'pending_registrations', order.pending_id);
    }
  }
  return { ok: true };
}

// ---------- assistente de IA (robozinho do painel) ----------
// Resumo do dia a partir dos dados reais do próprio barbeiro. A IA só
// reescreve fatos já calculados aqui (números, horários e nomes vêm do
// servidor, nunca inventados pelo modelo); se ela falhar, o resumo simples
// calculado aqui é mostrado do mesmo jeito. Cache por barbeiro no D1: só
// chama a IA de novo quando a agenda muda ou o barbeiro pede outra dica
// (limite diário), para ficar dentro da cota gratuita do Workers AI.
const AI_MODELS = ['@cf/meta/llama-3.1-8b-instruct-fp8-fast', '@cf/meta/llama-3.1-8b-instruct-fast', '@cf/meta/llama-4-scout-17b-16e-instruct'];
const AI_MAX_PER_DAY = 20;
function spNowParts() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
  const p = Object.fromEntries(parts.map(x => [x.type, x.value]));
  return { date: p.year + '-' + p.month + '-' + p.day, minutes: Number(p.hour) * 60 + Number(p.minute) };
}
function toMin(v, fb) { const m = String(v || '').match(/^(\d{1,2}):(\d{2})/); return m ? Number(m[1]) * 60 + Number(m[2]) : fb; }
function toHHMM(min) { return String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0'); }
function firstName(n) { return String(n || '').trim().split(/\s+/)[0] || ''; }
function money(v) { return 'R$ ' + Number(v || 0).toFixed(2).replace('.', ','); }
function waPhone(phone) { let d = String(phone || '').replace(/\D/g, ''); if (d && !d.startsWith('55')) d = '55' + d; return d; }
function fnv(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36); }

async function buildAssistant(env, barber, origin) {
  const { date: today, minutes: nowMin } = spNowParts();
  const [appointmentsAll, services, staff, waitlistAll, notes] = await Promise.all([
    all(env, 'appointments'), all(env, 'services'), all(env, 'staff'), all(env, 'waitlist'), all(env, 'client_notes'),
  ]);
  const mine = appointmentsAll.filter(a => String(a.barber_id) === String(barber.id) && a.status !== 'cancelled');
  const priceOf = a => {
    const p = Number(a.service_price);
    if (p > 0) return p;
    const s = services.find(x => String(x.id) === String(a.service_id) || x.name === a.service_name);
    return s ? Number(s.price) || 0 : 0;
  };
  const durationOf = a => {
    const s = services.find(x => String(x.id) === String(a.service_id) || x.name === a.service_name);
    const d = parseInt(s && s.duration, 10);
    return Number.isFinite(d) && d > 0 ? d : 30;
  };
  const byWhen = (a, b) => a.date === b.date ? String(a.time).localeCompare(String(b.time)) : String(a.date).localeCompare(String(b.date));
  const todayAppts = mine.filter(a => a.date === today).sort(byWhen);
  const confirmedToday = todayAppts.filter(a => a.status === 'confirmed');
  const pending = mine.filter(a => a.status === 'pending' && a.date >= today).sort(byWhen);
  const upcomingToday = todayAppts.filter(a => toMin(a.time, 0) + durationOf(a) > nowMin);
  const next = upcomingToday[0] || mine.filter(a => a.date > today).sort(byWhen)[0] || null;
  const revenueToday = confirmedToday.reduce((s, a) => s + priceOf(a), 0);
  const pendingRevenue = pending.filter(a => a.date === today).reduce((s, a) => s + priceOf(a), 0);

  // Buracos de hoje: horários de funcionamento menos os ocupados (contando
  // a capacidade da equipe). Só horários que ainda dá para vender.
  let wh = {};
  try { const cfg = notes.find(n => String(n.barber_id) === String(barber.id) && n.phone === 'CONFIG_HORARIOS'); if (cfg && cfg.notes) wh = JSON.parse(cfg.notes); } catch {}
  const open = toMin(wh.open, 9 * 60), close = toMin(wh.close, 20 * 60);
  const lunchStart = toMin(wh.lunch_start, 12 * 60), lunchEnd = toMin(wh.lunch_end, 13 * 60);
  const capacity = Math.max(1, staff.filter(s => String(s.barbershop_id) === String(barber.id) && (s.status === 'active' || !s.status)).length);
  const freeSlots = [];
  for (let t = open; t + 30 <= close; t += 30) {
    if (t < lunchEnd && t + 30 > lunchStart) continue;
    if (t <= nowMin + 5) continue;
    const busy = todayAppts.filter(a => { const s = toMin(a.time, -999); return t < s + durationOf(a) && t + 30 > s; }).length;
    if (busy < capacity) freeSlots.push(toHHMM(t));
  }
  // Agrupa horários livres seguidos em janelas (ex.: 14:00–15:30).
  const gaps = [];
  for (const slot of freeSlots) {
    const m = toMin(slot, 0);
    const last = gaps[gaps.length - 1];
    if (last && last.end === m) last.end = m + 30;
    else gaps.push({ start: m, end: m + 30 });
  }
  const bigGaps = gaps.filter(g => g.end - g.start >= 60).map(g => ({ start: toHHMM(g.start), end: toHHMM(g.end) }));

  // Clientes sumidos: última visita há mais de 30 dias, sem retorno marcado.
  const futurePhones = new Set(mine.filter(a => a.date >= today).map(a => a.customer_phone));
  const lastByPhone = new Map();
  for (const a of [...mine].sort(byWhen)) if (a.customer_phone && a.customer_phone !== 'CONFIG_HORARIOS') lastByPhone.set(a.customer_phone, a);
  const inactive = [...lastByPhone.values()]
    .filter(a => !a.marketing_dismissed && !futurePhones.has(a.customer_phone))
    .map(a => ({ a, days: Math.floor((new Date(today + 'T12:00:00') - new Date(a.date + 'T12:00:00')) / 864e5) }))
    .filter(x => x.days > 30)
    .sort((x, y) => y.days - x.days)
    .slice(0, 3);

  const waitToday = waitlistAll.filter(w => String(w.barbershop_id) === String(barber.id) && (!w.date || w.date >= today));
  const shopName = barber.barbershop_name || 'sua barbearia';
  const bookingUrl = origin + '/b/' + slugify(shopName);

  // Vencimento do plano: o robozinho reforça o aviso amarelo (sem substituir)
  // quando faltam poucos dias ou quando já venceu, em tom amigável.
  const expiresMs = barber.expires_at ? new Date(barber.expires_at).getTime() : NaN;
  const daysLeft = Number.isFinite(expiresMs) ? Math.ceil((expiresMs - Date.now()) / 864e5) : null;
  const planAlert = daysLeft !== null && daysLeft <= 5
    ? { plan: barber.plan === 'pro' ? 'pro' : 'free', daysLeft, expired: daysLeft <= 0, expires_at: barber.expires_at }
    : null;

  const facts = {
    hoje: today,
    cortesHoje: todayAppts.length,
    confirmadosHoje: confirmedToday.length,
    restantesHoje: upcomingToday.length,
    primeiroHoje: todayAppts[0] ? { cliente: firstName(todayAppts[0].customer_name), horario: todayAppts[0].time, servico: todayAppts[0].service_name || 'corte' } : null,
    proximo: next ? { cliente: firstName(next.customer_name), horario: next.time, data: next.date, servico: next.service_name || 'corte', pendente: next.status === 'pending' } : null,
    pendentes: pending.length,
    faturamentoPrevistoHoje: Math.round(revenueToday * 100) / 100,
    pendentesHojeValor: Math.round(pendingRevenue * 100) / 100,
    buracos: bigGaps.slice(0, 3),
    horariosLivres: freeSlots.slice(0, 6),
    sumidos: inactive.map(x => ({ cliente: firstName(x.a.customer_name), dias: x.days })),
    listaEspera: waitToday.length,
    plano: planAlert,
  };

  // Ações prontas (botões no cartão), em ordem de importância.
  const actions = [];
  if (planAlert) actions.push({ type: 'renew', label: (planAlert.plan === 'pro' ? '💳 Renovar PRO' : '💳 Assinar PRO') + ' — R$ 19,90' });
  if (pending[0]) actions.push({ type: 'accept', appointmentId: pending[0].id, label: '✅ Aceitar ' + firstName(pending[0].customer_name) + ' (' + pending[0].time + ')' });
  if (waitToday[0] && freeSlots[0]) {
    const w = waitToday[0];
    const msg = 'Olá ' + firstName(w.customer_name) + '! Aqui é da ' + shopName + '. Abriu um horário hoje às ' + freeSlots[0] + ', quer garantir? É só responder aqui ou agendar pelo link: ' + bookingUrl;
    actions.push({ type: 'link', label: '💬 Avisar lista de espera (' + freeSlots[0] + ')', url: 'https://wa.me/' + waPhone(w.customer_phone) + '?text=' + encodeURIComponent(msg) });
  } else if (freeSlots[0]) {
    const msg = '✂️ ' + shopName + ' tem horário livre hoje às ' + freeSlots[0] + '! Garanta o seu pelo link de agendamento: ' + bookingUrl;
    actions.push({ type: 'link', label: '📣 Divulgar horário das ' + freeSlots[0], url: 'https://wa.me/?text=' + encodeURIComponent(msg) });
  }
  if (inactive[0]) {
    const { a, days } = inactive[0];
    const msg = 'Olá ' + firstName(a.customer_name) + '! Aqui é da ' + shopName + '. Faz ' + days + ' dias que você não aparece — que tal renovar o visual? Agende pelo link: ' + bookingUrl;
    actions.push({ type: 'link', label: '💬 Chamar ' + firstName(a.customer_name) + ' (sumiu há ' + days + ' dias)', url: 'https://wa.me/' + waPhone(a.customer_phone) + '?text=' + encodeURIComponent(msg) });
  }

  // Resumo simples calculado aqui (também é a base que a IA reescreve).
  const period = nowMin < 12 * 60 ? 'Bom dia' : nowMin < 18 * 60 ? 'Boa tarde' : 'Boa noite';
  const parts = [];
  if (todayAppts.length === 0) parts.push('Hoje a agenda está livre por enquanto.');
  else parts.push('Hoje você tem ' + todayAppts.length + (todayAppts.length === 1 ? ' corte' : ' cortes') + (upcomingToday.length && upcomingToday.length !== todayAppts.length ? ' (' + upcomingToday.length + ' ainda por vir)' : '') + '.');
  if (next && next.date === today) parts.push('O próximo é ' + firstName(next.customer_name) + ' às ' + next.time + ' (' + (next.service_name || 'corte') + ').');
  else if (next) parts.push('O próximo cliente é ' + firstName(next.customer_name) + ' no dia ' + next.date.split('-').reverse().slice(0, 2).join('/') + ' às ' + next.time + '.');
  if (pending.length) parts.push('Tem ' + pending.length + (pending.length === 1 ? ' agendamento pendente' : ' agendamentos pendentes') + ' esperando seu aceite.');
  if (revenueToday > 0) parts.push('Faturamento previsto de hoje: ' + money(revenueToday) + (pendingRevenue > 0 ? ' (mais ' + money(pendingRevenue) + ' se aceitar os pendentes)' : '') + '.');
  let tip = '';
  if (pending.length) tip = 'Aceite os pendentes para o cliente ficar tranquilo e o horário garantido.';
  else if (bigGaps.length) tip = 'Você tem um buraco das ' + bigGaps[0].start + ' às ' + bigGaps[0].end + ' — divulgar esse horário pode render um corte extra.';
  else if (inactive.length) tip = firstName(inactive[0].a.customer_name) + ' sumiu há ' + inactive[0].days + ' dias. Um WhatsApp rápido pode trazer ele de volta.';
  else if (todayAppts.length === 0) tip = 'Compartilhe seu link de agendamento nos status do WhatsApp para encher a agenda.';
  else tip = 'Agenda no ritmo! Confira o material e deixe tudo pronto para o próximo cliente.';
  // Plano vencendo/vencido tem prioridade na dica do robozinho, sem tom de
  // cobrança: ele avisa, tranquiliza sobre os dados e oferece o botão.
  let planSentence = '', planTip = '';
  if (planAlert) {
    const isPro = planAlert.plan === 'pro';
    if (planAlert.expired) {
      planSentence = isPro
        ? 'Só um aviso amigo: seu PRO venceu. Seus dados estão guardadinhos; renovando por mais 30 dias, você volta a usar tudo normalmente.'
        : 'Só um aviso amigo: seu teste grátis acabou. Seus dados estão guardadinhos; assinando o PRO por 30 dias, você continua usando tudo normalmente.';
      planTip = 'É só tocar no botão aqui do meu balão para pagar no Pix ou cartão e liberar o painel.';
    } else {
      const when = planAlert.daysLeft === 1 ? 'amanhã' : 'em ' + planAlert.daysLeft + ' dias';
      planSentence = isPro
        ? 'Só um aviso amigo: seu PRO vence ' + when + '. Renovar agora soma mais 30 dias ao que você já tem, sem perder nada.'
        : 'Só um aviso amigo: seu teste grátis acaba ' + when + '. Se estiver gostando, assine o PRO e continue sem interrupção.';
      planTip = 'Você pode renovar em um toque aqui no meu balão, no Pix ou cartão, quando quiser — sem pressa e sem perder os dias que restam.';
    }
  }
  const fallback = {
    message: period + ', ' + firstName(barber.name) + '! ' + parts.join(' ') + (planSentence ? ' ' + planSentence : ''),
    tip: planTip || tip,
  };

  const signature = fnv(JSON.stringify([
    today, period, todayAppts.map(a => [a.id, a.status, a.time]), pending.map(a => a.id),
    next && next.id, bigGaps, inactive.map(x => x.a.id), waitToday.map(w => w.id), revenueToday,
    planAlert ? [planAlert.plan, planAlert.daysLeft, planAlert.expired, planAlert.expires_at] : null,
  ]));
  return { facts, actions: actions.slice(0, 3), fallback, signature, period, planAlert };
}

async function aiAssistant(env, barber, origin, refresh) {
  const { facts, actions, fallback, signature, period, planAlert } = await buildAssistant(env, barber, origin);
  const today = facts.hoje;
  const cache = await getOne(env, 'ai_assistant_cache', barber.id);
  const sameDay = cache && cache.date === today;
  const count = sameDay ? Number(cache.count) || 0 : 0;
  if (cache && cache.signature === signature && !refresh) {
    const age = Date.now() - new Date(cache.generated_at).getTime();
    if (cache.source === 'ia' || age < 30 * 60 * 1000)
      return { source: cache.source, message: cache.message, tip: cache.tip, facts, actions, planAlert, generatedAt: cache.generated_at, cached: true, introSeen: !!barber.ai_intro_seen_at };
  }
  let message = fallback.message, tip = fallback.tip, source = 'resumo';
  // Com plano vencendo/vencido, a mensagem vai exata do servidor (a IA não
  // reescreve), para o aviso nunca sumir nem mudar de tom.
  if (!planAlert && env.AI && count < AI_MAX_PER_DAY) {
    const angles = ['organização do dia', 'preencher horários vagos', 'trazer clientes de volta', 'cuidar bem dos clientes de hoje'];
    const angle = angles[count % angles.length];
    const prompt = [
      'Você é o robozinho assistente do AgendaFio, ajudando um barbeiro brasileiro.',
      'Reescreva o resumo abaixo de forma amigável e curta (máximo 3 frases), em português simples, começando com "' + period + '".',
      'Preserve EXATAMENTE todos os números, horários, valores e nomes. Não invente nada que não esteja no resumo.',
      'Depois, dê UMA dica prática e curta (1 frase) com foco em: ' + angle + (cache && cache.tip ? '. Não repita esta dica anterior: "' + cache.tip + '"' : '') + '.',
      'Responda SOMENTE nestas duas linhas, sem markdown e sem aspas ao redor:','MENSAGEM: <o resumo reescrito>','DICA: <a dica>',
      '',
      'Resumo: ' + fallback.message,
      'Dica sugerida pelos dados: ' + fallback.tip,
    ].join('\n');
    let lastErr = null;
    for (const model of [...AI_MODELS.slice(0,2), ...AI_MODELS]) {
      try {
        const out = await Promise.race([
          env.AI.run(model, { messages: [{ role: 'user', content: prompt }], max_tokens: 220, temperature: 0.6 }),
          new Promise((_, rej) => setTimeout(() => rej(new Error('ai timeout ' + model)), 30000)),
        ]);
        const text = (out && (out.response || (out.choices && out.choices[0] && out.choices[0].message && out.choices[0].message.content))) || '';
        const rawText = String(text || '').replace(/```(?:json)?/gi, '').trim();
        let parsed = null;
        const s = rawText.indexOf('{'), e = rawText.lastIndexOf('}');
        if (s >= 0 && e > s) { try { parsed = JSON.parse(rawText.slice(s, e + 1)); } catch {} }
        let msg = parsed && String(parsed.mensagem || '').trim().slice(0, 500);
        let dica = parsed && String(parsed.dica || '').trim().slice(0, 300);
        if (!msg || !dica) {
          const m1 = rawText.match(/MENSAGEM:\s*([\s\S]*?)(?=\n\s*DICA:|$)/i);
          const m2 = rawText.match(/DICA:\s*([\s\S]*)$/i);
          if (m1 && m1[1].trim()) msg = m1[1].trim().replace(/\s+/g, ' ').slice(0, 500);
          if (m2 && m2[1].trim()) dica = m2[1].trim().replace(/\s+/g, ' ').slice(0, 300);
        }
        if (!msg && rawText.length >= 30) { msg = rawText.replace(/\s+/g, ' ').slice(0, 500); dica = dica || fallback.tip; }
        if (msg) msg = msg.replace(/\s*DICA:\s*[\s\S]*$/i, '').trim();
        // Trava anti-invenção: todo número/horário da resposta precisa existir
        // nos fatos calculados pelo servidor; senão descarta e tenta o próximo.
        const allowedNums = new Set((fallback.message + ' ' + fallback.tip).match(/\d+(?:[.,]\d+)?/g) || []);
        const usedNums = ((msg || '') + ' ' + (dica || '')).match(/\d+(?:[.,]\d+)?/g) || [];
        const invented = usedNums.filter(n => !allowedNums.has(n) && !allowedNums.has(n.replace(/^0+(?=\d)/, '')));
        if (msg && dica && invented.length === 0) { message = msg; tip = dica; source = 'ia'; break; }
        if (invented.length) lastErr = new Error(model + ' inventou número: ' + invented.join(','));
        if (!lastErr || !String(lastErr.message).includes('inventou')) lastErr = new Error(model + ' respondeu sem texto aproveitável');
      } catch (err) { lastErr = err; await logError(env, 'servidor', 'ai-assistant-modelo', model + ': ' + String(err && err.message || err), ''); }
    }
    if (source !== 'ia' && lastErr)
      await logError(env, 'servidor', 'ai-assistant', 'IA falhou, usando resumo simples: ' + String(lastErr && lastErr.message || lastErr), '');
  }
  const generatedAt = new Date().toISOString();
  await put(env, 'ai_assistant_cache', {
    id: String(barber.id), date: today, signature, message, tip, source,
    count: source === 'ia' ? count + 1 : count, generated_at: generatedAt,
  });
  return { source, message, tip, facts, actions, planAlert, generatedAt, cached: false, limited: count >= AI_MAX_PER_DAY, introSeen: !!barber.ai_intro_seen_at };
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const path = url.pathname;
    if (path.startsWith('/b/')) {
      // Buscar '/booking' (sem .html): com html_handling auto-trailing-slash,
      // '/booking.html' responde 307 para '/booking' e o navegador perde o slug.
      const r = await env.ASSETS.fetch(new Request(new URL('/booking', url), req));
      // Cartão de prévia (WhatsApp etc.) com nome da barbearia e do barbeiro:
      // injeta título/descrição/imagem próprios de cada barbearia no HTML.
      try {
        const slug = decodeURIComponent(path.slice(3).split('/')[0] || '');
        const barbers = (await all(env, 'barbers')).filter(b => b.status === 'active');
        const shop = barbers.find(b => slugify(b.barbershop_name) === slug || (b.barbershop_name || '').toLowerCase().replace(/\s+/g, '-') === slug);
        if (shop && r.ok) {
          const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
          const shopName = shop.barbershop_name || 'Barbearia';
          const barberName = shop.name || '';
          const title = esc(shopName) + ' — Link de agendamento';
          const desc = esc('Agende seu horário' + (barberName ? ' com ' + barberName : '') + ' na ' + shopName + '. Escolha o serviço, o dia e o horário pelo link.');
          const img = shop.logo_url && /^https?:\/\//.test(shop.logo_url) ? shop.logo_url : url.origin + '/icon-512.png';
          const meta = '<meta name="description" content="' + desc + '">'
            + '<meta property="og:type" content="website">'
            + '<meta property="og:site_name" content="AgendaFio">'
            + '<meta property="og:title" content="' + title + '">'
            + '<meta property="og:description" content="' + desc + '">'
            + '<meta property="og:url" content="' + esc(url.origin + '/b/' + slug) + '">'
            + '<meta property="og:image" content="' + esc(img) + '">'
            + '<meta name="twitter:card" content="summary">'
            + '<meta name="twitter:title" content="' + title + '">'
            + '<meta name="twitter:description" content="' + desc + '">'
            + '<meta name="twitter:image" content="' + esc(img) + '">';
          let html = await r.text();
          html = html.replace(/<title>[^<]*<\/title>/, '<title>' + title + '</title>');
          html = html.replace('</head>', meta + '</head>');
          const h = new Headers(r.headers);
          h.set('Content-Type', 'text/html; charset=utf-8');
          h.set('Cache-Control', 'public, max-age=300');
          h.delete('Content-Length');
          h.delete('ETag');
          return new Response(html, { status: 200, headers: h });
        }
      } catch (e) { /* prévia é enfeite: se falhar, entrega a página normal */ }
      return r;
    }
    if (path === '/AgendaFio.apk') {
      const r = await env.ASSETS.fetch(req);
      const h = new Headers(r.headers);
      h.set('Content-Type', 'application/vnd.android.package-archive');
      h.set('Content-Disposition', 'attachment; filename="AgendaFio.apk"');
      return new Response(r.body, { status: r.status, headers: h });
    }
    if (!path.startsWith('/api/')) return env.ASSETS.fetch(req);
    let body = {};
    const raw = await req.text();
    if (raw) { try { body = JSON.parse(raw); } catch { body = {}; } }
    const seg = path.split('/').filter(Boolean).map(decodeURIComponent); // ['api',...]
    const method = req.method;
    try {
      // ---------- health ----------
      if (path === '/api/health') return json({ app: 'AgendaFio', status: 'ok', version: '1.4', paymentConfigured: true, paymentProvider: 'infinitepay' });
      // ---------- admin login ----------
      if (path === '/api/admin/login' && method === 'POST') {
        if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD_HASH) return json({ error: 'Admin não configurado.' }, 503);
        if ((body.email || '').toLowerCase() !== env.ADMIN_EMAIL.toLowerCase() || !(await checkPassword(body.password || '', env.ADMIN_PASSWORD_HASH)))
          return json({ error: 'Credenciais inválidas.' }, 401);
        return json({ success: true, token: await makeToken(env, { role: 'admin' }) });
      }
      const isAdminRoute = path.startsWith('/api/admin/') && path !== '/api/admin/login';
      if (isAdminRoute) {
        const tok = await readToken(env, req);
        if (!tok || tok.role !== 'admin') return json({ error: 'Acesso admin necessário.' }, 401);
      }
      // ---------- logs de erro do cliente (site/painel/agendamento/APK) ----------
      if (path === '/api/logs/client' && method === 'POST') {
        await logError(env, body.source || 'cliente', body.where || '', body.message || ('Erro do cliente sem mensagem em ' + (body.where || 'tela desconhecida')), body.context || '');
        return json({ success: true });
      }
      // ---------- cadastro ----------
      if (path === '/api/auth/register-now' && method === 'POST') {
        const { plan, name, email, password, cpf, phone, barbershopName, cep, address, addressNumber, complement, city, state, billingCycle } = body;
        if (!name || !email || !password || !cpf || !phone || !barbershopName || !cep || !address || !addressNumber || !city || !state)
          return json({ error: 'Preencha todos os campos obrigatórios corretamente.' }, 400);
        const blacklist = await all(env, 'email_blacklist');
        if (blacklist.some(x => (x.email || '').toLowerCase() === email.toLowerCase()))
          return json({ message: 'Este e-mail não pode ser utilizado para criar uma nova conta.' }, 403);
        const barbers = await all(env, 'barbers');
        if (barbers.some(b => (b.email || '').toLowerCase() === email.toLowerCase()))
          return json({ message: 'Este e-mail já está cadastrado.' }, 400);
        const base = {
          email, name, barbershop_name: barbershopName, password: await pbkdf2(password),
          cpf, phone, cep, address, address_number: addressNumber, complement: complement || null, city, state,
        };
        if (plan === 'free') {
          await put(env, 'barbers', { ...base, plan: 'free', status: 'active', expires_at: new Date(Date.now() + 7 * 864e5).toISOString() });
          return json({ success: true, message: 'Conta grátis criada com sucesso!' });
        }
        for (const old of await all(env, 'pending_registrations'))
          if ((old.email || '').toLowerCase() === email.toLowerCase()) await del(env, 'pending_registrations', old.id);
        const pending = await put(env, 'pending_registrations', { ...base, billingCycle: 'ONE_TIME' });
        const order = await put(env, 'payment_orders', { kind: 'register', pending_id: pending.id, email, amount_cents: PRO_PRICE_CENTS, status: 'pending', provider: 'infinitepay' });
        const checkoutUrl = await createProCheckout(env, url.origin, order);
        if (!checkoutUrl) return json({ message: 'Não foi possível gerar o pagamento agora. Tente de novo ou comece pelo teste grátis de 7 dias.' }, 502);
        return json({ checkoutUrl, orderId: order.id });
      }
      // ---------- login ----------
      if ((path === '/api/login' || path === '/api/auth/login') && method === 'POST') {
        const barbers = await all(env, 'barbers');
        const user = barbers.find(b => (b.email || '').toLowerCase() === (body.email || '').toLowerCase());
        if (!user || !(await checkPassword(body.password || '', user.password))) return json({ error: 'Credenciais inválidas.' }, 401);
        if (user.status !== 'active') return json({ error: 'Conta não ativada. Realize o pagamento.' }, 403);
        return json({ message: 'Login realizado com sucesso!', user: ownBarber(user), token: await makeToken(env, { role: 'barber', id: user.id }) });
      }
      // ---------- upgrade / renovação Pro (InfinitePay) ----------
      if (path === '/api/auth/upgrade' && method === 'POST') {
        if (!body.userId) return json({ error: 'User ID missing' }, 400);
        const user = await getOne(env, 'barbers', body.userId);
        if (!user) return json({ error: 'Usuário não encontrado.' }, 404);
        const order = await put(env, 'payment_orders', { kind: 'upgrade', user_id: user.id, email: user.email, amount_cents: PRO_PRICE_CENTS, status: 'pending', provider: 'infinitepay' });
        const checkoutUrl = await createProCheckout(env, url.origin, order);
        if (!checkoutUrl) return json({ error: 'Não foi possível gerar o pagamento agora. Tente de novo em instantes.' }, 502);
        return json({ checkoutUrl, orderId: order.id });
      }
      // ---------- webhook InfinitePay ----------
      if (path === '/api/webhooks/infinitepay' && method === 'POST') {
        const r = await processInfinitePayPayment(env, body);
        return json({ received: true, activated: !!r.ok, already: !!r.already });
      }
      // ---------- confirmação no retorno do checkout ----------
      // Se o webhook atrasar, a página de retorno confirma com os dados que
      // a InfinitePay devolve na URL (sempre validando no payment_check).
      if (path === '/api/payments/confirm' && method === 'POST') {
        const r = await processInfinitePayPayment(env, body);
        return json({ success: !!r.ok, already: !!r.already, message: r.ok ? 'Pagamento confirmado! Plano PRO ativo por 30 dias.' : 'Pagamento ainda não confirmado. Se você já pagou, aguarde alguns segundos e tente entrar de novo.' });
      }
      // ---------- novos agendamentos (aviso no app do barbeiro) ----------
      if (path === '/api/barber/new-appointments' && method === 'GET') {
        const tok = await readToken(env, req);
        if (!tok || tok.role !== 'barber' || !tok.id) return json({ error: 'Login necessário.' }, 401);
        const since = url.searchParams.get('since') || '';
        const barber = await getOne(env, 'barbers', tok.id);
        const list = (await all(env, 'appointments'))
          .filter(a => a.barber_id === tok.id && a.status === 'pending')
          .map(a => ({ id: a.id, customer_name: a.customer_name, customer_phone: a.customer_phone, service_name: a.service_name, date: a.date, time: a.time, created_at: a.created_at, barbershop_name: barber ? barber.barbershop_name : '' }));
        return json({ appointments: list, now: new Date().toISOString(), planInfo: planInfo(barber) });
      }
      // ---------- espera longa: avisa o app NA HORA que agendar ----------
      // O app mantém esta conexão aberta; o servidor segura a resposta e só
      // devolve quando o conjunto de pendentes mudar (novo agendamento ou
      // resolvido) ou após ~25s. Assim o som toca em 1-2s, sem o celular
      // ficar consultando de tempos em tempos (timer que o Android congela
      // com a tela bloqueada).
      if (path === '/api/barber/wait-appointments' && method === 'GET') {
        const tok = await readToken(env, req);
        if (!tok || tok.role !== 'barber' || !tok.id) return json({ error: 'Login necessário.' }, 401);
        const known = new Set((url.searchParams.get('known') || '').split(',').filter(Boolean));
        const barber = await getOne(env, 'barbers', tok.id);
        // Economia de bateria (1.2): cliente novo pede espera de até 150s
        // (?wait=150) e reconecta 6x menos; cliente antigo sem o parâmetro
        // continua nos 25s de sempre (o timeout dele é de 40s).
        const waitSec = Math.min(180, Math.max(5, Number(url.searchParams.get('wait')) || 25));
        const fetchPending = async () => {
          await ensureSchema(env);
          const { results } = await env.DB.prepare(
            "SELECT data FROM records WHERE collection='appointments' AND json_extract(data,'$.barber_id')=? AND json_extract(data,'$.status')='pending' ORDER BY created_at ASC"
          ).bind(tok.id).all();
          return results.map(r => JSON.parse(r.data))
            .map(a => ({ id: a.id, customer_name: a.customer_name, customer_phone: a.customer_phone, service_name: a.service_name, date: a.date, time: a.time, created_at: a.created_at, barbershop_name: barber ? barber.barbershop_name : '' }));
        };
        const deadline = Date.now() + waitSec * 1000;
        let list = await fetchPending();
        let barberNow = barber;
        let lastBarberMs = Date.now();
        while (true) {
          const ids = new Set(list.map(a => a.id));
          const changed = ids.size !== known.size || [...ids].some(id => !known.has(id));
          if (changed || Date.now() >= deadline)
            return json({ appointments: list, now: new Date().toISOString(), changed, planInfo: planInfo(barberNow) });
          await new Promise(r => setTimeout(r, waitSec > 30 ? 2000 : 1200));
          list = await fetchPending();
          // Plano/vencimento só precisa refrescar de vez em quando.
          if (Date.now() - lastBarberMs > 30_000) {
            barberNow = await getOne(env, 'barbers', tok.id);
            lastBarberMs = Date.now();
          }
        }
      }
      // ---------- assistente de IA (robozinho do painel) ----------
      if (path === '/api/barber/ai-assistant/intro-seen' && method === 'POST') {
        const tok = await readToken(env, req);
        if (!tok || tok.role !== 'barber' || !tok.id) return json({ error: 'Login necessário.' }, 401);
        const barber = await getOne(env, 'barbers', tok.id);
        if (!barber) return json({ error: 'Barbeiro não encontrado.' }, 404);
        if (!barber.ai_intro_seen_at) { barber.ai_intro_seen_at = new Date().toISOString(); await put(env, 'barbers', barber); }
        return json({ success: true, introSeen: true });
      }
      if (path === '/api/barber/ai-assistant' && method === 'GET') {
        const tok = await readToken(env, req);
        if (!tok || tok.role !== 'barber' || !tok.id) return json({ error: 'Login necessário.' }, 401);
        const barber = await getOne(env, 'barbers', tok.id);
        if (!barber) return json({ error: 'Barbeiro não encontrado.' }, 404);
        const r = await aiAssistant(env, barber, url.origin, url.searchParams.get('refresh') === '1');
        return json({ success: true, ...r });
      }
      // ---------- barbearia pública ----------
      if (((seg[1] === 'barbershop' && seg[2]) || (seg[1] === 'public' && seg[2] === 'barbershop' && seg[3])) && method === 'GET') {
        const slug = seg[1] === 'public' ? seg[3] : seg[2];
        const barbers = (await all(env, 'barbers')).filter(b => b.status === 'active');
        const shop = barbers.find(b => slugify(b.barbershop_name) === slug || (b.barbershop_name || '').toLowerCase().replace(/\s+/g, '-') === slug);
        if (!shop) return json({ error: 'Barbearia não encontrada.' }, 404);
        const staff = (await all(env, 'staff')).filter(s => s.barbershop_id === shop.id && (s.status === 'active' || !s.status));
        const services = (await all(env, 'services')).filter(s => s.barber_id === shop.id).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        return json({ shop: { id: shop.id, name: shop.name, barbershop_name: shop.barbershop_name, plan: shop.plan, logo_url: shop.logo_url || null, primary_color: shop.primary_color || null, phone: shop.phone, owner_id: shop.id }, staff, services });
      }
      // ---------- agendamentos ----------
      if (path === '/api/appointments' && method === 'POST') {
        if (!body.barberId || !body.customerName || !body.customerPhone || !body.date || !body.time)
          return json({ error: 'Preencha nome, WhatsApp, dia e horário.' }, 400);
        const conflict = (await all(env, 'appointments')).some(a =>
          a.barber_id === body.barberId && a.date === body.date && a.time === body.time && a.status !== 'cancelled' &&
          (!body.staffId || !a.staff_id || a.staff_id === body.staffId));
        if (conflict) return json({ error: 'Este horário acabou de ser ocupado. Escolha outro horário.' }, 409);
        const a = await put(env, 'appointments', {
          barber_id: body.barberId, customer_name: body.customerName, customer_phone: body.customerPhone,
          service_id: body.serviceId || null, service_name: body.serviceName, service_price: body.servicePrice || 0,
          date: body.date, time: body.time, staff_id: body.staffId || null, staff_name: body.staffName || null,
          status: body.status || 'pending',
        });
        return json({ success: true, data: [a] });
      }
      if (seg[1] === 'appointments' && seg[2] === 'occupied' && method === 'GET') {
        const [, , , barberId, date] = seg;
        const staffId = url.searchParams.get('staffId');
        let appts = (await all(env, 'appointments')).filter(a => a.barber_id === barberId && a.date === date && a.status !== 'cancelled');
        if (staffId && staffId !== 'null') appts = appts.filter(a => a.staff_id === staffId);
        const occupied = appts.map(a => a.time);
        if (staffId && staffId !== 'null') {
          const dow = new Date(date + 'T12:00:00').getDay();
          const pauses = (await all(env, 'staff_pauses')).filter(p => p.staff_id === staffId && Number(p.day_of_week) === dow);
          for (const p of pauses) for (let h = 0; h < 24; h++) for (const m of ['00', '30']) {
            const slot = String(h).padStart(2, '0') + ':' + m;
            if (slot >= p.start_time && slot < p.end_time && !occupied.includes(slot)) occupied.push(slot);
          }
        }
        return json(occupied);
      }
      if (seg[1] === 'appointments' && seg[2] && seg[3] === 'status' && method === 'PATCH') {
        const a = await getOne(env, 'appointments', seg[2]);
        if (a) { a.status = body.status; await put(env, 'appointments', a); }
        return json({ success: true });
      }
      if (seg[1] === 'appointments' && seg[2] && method === 'DELETE') { await del(env, 'appointments', seg[2]); return json({ success: true }); }
      if (seg[1] === 'appointments' && seg[2] && (method === 'PATCH' || method === 'PUT')) {
        const a = await getOne(env, 'appointments', seg[2]);
        if (a) { Object.assign(a, body); await put(env, 'appointments', a); }
        return json({ success: true });
      }
      // ---------- barbeiro ----------
      if (seg[1] === 'barber' && seg[2] === 'expenses' && method === 'GET') {
        return json((await all(env, 'expenses')).filter(e => e.barber_id === seg[3]).sort((a, b) => (b.date || '').localeCompare(a.date || '')));
      }
      if (path === '/api/barber/expenses' && method === 'POST') {
        return json(await put(env, 'expenses', { barber_id: body.barberId, description: body.description, amount: body.amount, date: body.date, category: body.category }));
      }
      if (seg[1] === 'barber' && seg[2] === 'expenses' && method === 'DELETE') { await del(env, 'expenses', seg[3]); return json({ success: true }); }
      if (seg[1] === 'barber' && seg[2] === 'client-notes' && method === 'GET') {
        const n = (await all(env, 'client_notes')).find(x => x.barber_id === seg[3] && x.phone === seg[4]);
        return json({ notes: n ? n.notes : '' });
      }
      if (path === '/api/barber/client-notes' && method === 'PATCH') {
        const notes = await all(env, 'client_notes');
        const existing = notes.find(x => x.barber_id === body.barberId && x.phone === body.phone);
        await put(env, 'client_notes', { ...(existing || {}), barber_id: body.barberId, phone: body.phone, notes: body.notes });
        return json({ success: true });
      }
      if (path === '/api/barber/settings' && method === 'PATCH') {
        const u = await getOne(env, 'barbers', body.userId);
        if (!u) return json({ error: 'userId obrigatório' }, 400);
        if (body.primaryColor) u.primary_color = body.primaryColor;
        if (body.logoUrl) u.logo_url = body.logoUrl;
        await put(env, 'barbers', u); return json({ success: true });
      }
      if (path === '/api/barber/profile' && method === 'PATCH') {
        const u = await getOne(env, 'barbers', body.userId);
        if (!u) return json({ error: 'userId obrigatório' }, 400);
        if (body.cpf !== undefined && String(body.cpf).replace(/\D/g, '') && ![11, 14].includes(String(body.cpf).replace(/\D/g, '').length))
          return json({ error: 'CPF/CNPJ inválido.' }, 400);
        for (const k of ['phone', 'address', 'address_number', 'complement', 'city', 'cep', 'state', 'cpf']) if (body[k] !== undefined) u[k] = body[k];
        await put(env, 'barbers', u); return json({ success: true, message: 'Perfil atualizado com sucesso!' });
      }
      if (seg[1] === 'barber' && seg[2] === 'dashboard-stats' && method === 'GET') {
        const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
        const mes = hoje.substring(0, 7);
        const appts = (await all(env, 'appointments')).filter(a => a.barber_id === seg[3] && a.status !== 'cancelled');
        const proximos = appts.filter(a => a.date >= hoje).sort((a, b) => a.date === b.date ? (a.time || '').localeCompare(b.time || '') : a.date.localeCompare(b.date)).slice(0, 5)
          .map(a => ({ id: a.id, cliente: a.customer_name, telefone: a.customer_phone, servico: a.service_name || 'Serviço', horario: a.time, data: a.date, status: a.status }));
        return json({
          agendamentosHoje: appts.filter(a => a.date === hoje).length,
          receitaPrevista: appts.filter(a => (a.date || '').startsWith(mes) && a.status === 'confirmed').reduce((s, a) => s + (Number(a.service_price) || 0), 0),
          novosClientes: new Set(appts.map(a => a.customer_phone)).size,
          proximosHorarios: proximos, todosAgendamentos: appts, totalExpenses: 0,
        });
      }
      if (seg[1] === 'barber' && seg[2] === 'inactive-clients' && method === 'GET') {
        const appts = (await all(env, 'appointments')).filter(a => a.barber_id === seg[3]).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
        const seen = new Set(); const out = []; const limit = Date.now() - 30 * 864e5;
        for (const a of appts) {
          if (seen.has(a.customer_phone)) continue; seen.add(a.customer_phone);
          if (a.marketing_dismissed) continue;
          const d = (a.date || '').includes('-') ? new Date(a.date) : new Date();
          if (d.getTime() < limit) out.push({ id: a.id, name: a.customer_name, phone: a.customer_phone, lastVisit: a.date });
        }
        return json(out);
      }
      if (seg[1] === 'barber' && seg[2] === 'clients' && seg[3] === 'update' && method === 'PATCH') {
        for (const a of await all(env, 'appointments')) if (a.barber_id === body.barberId && a.customer_phone === body.oldPhone) { a.customer_name = body.newName; a.customer_phone = body.newPhone; await put(env, 'appointments', a); }
        return json({ success: true });
      }
      if (seg[1] === 'barber' && seg[2] === 'clients' && seg[3] === 'delete' && method === 'DELETE') {
        for (const a of await all(env, 'appointments')) if (a.barber_id === body.barberId && a.customer_phone === body.phone) await del(env, 'appointments', a.id);
        return json({ success: true });
      }
      if (seg[1] === 'barber' && seg[2] === 'clients' && method === 'GET') {
        const appts = (await all(env, 'appointments')).filter(a => a.barber_id === seg[3]).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
        const map = new Map();
        for (const a of appts) {
          if (!map.has(a.customer_phone)) map.set(a.customer_phone, { name: a.customer_name, phone: a.customer_phone, lastVisit: a.date, visitCount: 1 });
          else map.get(a.customer_phone).visitCount++;
        }
        return json([...map.values()]);
      }
      if (seg[1] === 'barber' && seg[2] && method === 'GET') {
        const u = await getOne(env, 'barbers', seg[2]);
        if (!u) return json({ error: 'Barbeiro não encontrado.' }, 404);
        if (!u.expires_at) { u.expires_at = new Date(Date.now() + (u.plan === 'pro' ? 30 : 7) * 864e5).toISOString(); await put(env, 'barbers', u); }
        const tok = await readToken(env, req);
        const isOwner = tok && ((tok.role === 'barber' && String(tok.id) === String(u.id)) || tok.role === 'admin');
        return json(isOwner ? ownBarber(u) : publicBarber(u));
      }
      // ---------- pausas ----------
      if (seg[1] === 'staff-pauses' && method === 'GET') return json((await all(env, 'staff_pauses')).filter(p => p.staff_id === seg[2]).sort((a, b) => a.day_of_week - b.day_of_week));
      if (path === '/api/staff-pauses' && method === 'POST') return json(await put(env, 'staff_pauses', { staff_id: body.staffId, day_of_week: parseInt(body.dayOfWeek), start_time: body.startTime, end_time: body.endTime }));
      if (seg[1] === 'staff-pauses' && method === 'DELETE') { await del(env, 'staff_pauses', seg[2]); return json({ success: true }); }
      // ---------- serviços ----------
      if (seg[1] === 'services' && method === 'GET') return json((await all(env, 'services')).filter(s => s.barber_id === seg[2]).sort((a, b) => (a.name || '').localeCompare(b.name || '')));
      if (path === '/api/services' && method === 'POST') return json(await put(env, 'services', { barber_id: body.barberId, name: body.name, price: body.price, duration: body.duration }));
      if (seg[1] === 'services' && method === 'DELETE') { await del(env, 'services', seg[2]); return json({ success: true }); }
      if (seg[1] === 'services' && method === 'PUT') { const s = await getOne(env, 'services', seg[2]); if (s) { s.name = body.name; s.price = body.price; s.duration = body.duration; await put(env, 'services', s); } return json({ success: true }); }
      // ---------- equipe ----------
      if (seg[1] === 'staff' && method === 'GET') return json((await all(env, 'staff')).filter(s => s.barbershop_id === seg[2]).sort((a, b) => (a.name || '').localeCompare(b.name || '')));
      if (path === '/api/staff' && method === 'POST') return json(await put(env, 'staff', { barbershop_id: body.barbershopId, name: body.name, commission_percentage: body.commission || 50, status: 'active' }));
      if (seg[1] === 'staff' && method === 'DELETE') { await del(env, 'staff', seg[2]); return json({ success: true }); }
      if (seg[1] === 'staff' && method === 'PUT') { const s = await getOne(env, 'staff', seg[2]); if (s) { s.name = body.name; s.commission_percentage = body.commission_percentage; await put(env, 'staff', s); } return json({ success: true }); }
      // ---------- marketing / waitlist / gallery ----------
      if (path === '/api/marketing/dismiss' && method === 'POST') { const a = await getOne(env, 'appointments', body.appointmentId); if (a) { a.marketing_dismissed = true; await put(env, 'appointments', a); } return json({ success: true }); }
      if (path === '/api/waitlist' && method === 'POST') { await put(env, 'waitlist', { barbershop_id: body.barbershopId, customer_name: body.customerName, customer_phone: body.customerPhone, date: body.date }); return json({ success: true }); }
      if (seg[1] === 'waitlist' && method === 'GET') return json((await all(env, 'waitlist')).filter(w => w.barbershop_id === seg[2]));
      if (path === '/api/gallery' && method === 'POST') { const g = await put(env, 'gallery', { barbershop_id: body.barbershopId, photo_url: body.photoUrl, title: body.title || '', description: body.description || '' }); return json({ success: true, ...g }); }
      if (seg[1] === 'gallery' && method === 'GET') return json((await all(env, 'gallery')).filter(g => g.barbershop_id === seg[2]).reverse());
      if (seg[1] === 'gallery' && method === 'DELETE') { await del(env, 'gallery', seg[2]); return json({ success: true }); }
      if (seg[1] === 'gallery' && method === 'PUT') { const g = await getOne(env, 'gallery', seg[2]); if (g) { g.description = body.description; await put(env, 'gallery', g); } return json({ success: true }); }
      // ---------- admin ----------
      if (path === '/api/admin/barbers' && method === 'GET') return json((await all(env, 'barbers')).map(publicBarber).reverse());
      if (path === '/api/admin/barbers' && method === 'POST') {
        const { name, email, password, plan } = body;
        if (!name || !email || !password) return json({ error: 'Preencha nome, e-mail e senha.' }, 400);
        const barbers = await all(env, 'barbers');
        if (barbers.some(b => (b.email || '').toLowerCase() === String(email).toLowerCase()))
          return json({ error: 'Este e-mail já está cadastrado.' }, 400);
        const isPro = plan === 'pro';
        const created = await put(env, 'barbers', {
          name, email, barbershop_name: body.barbershopName || name, password: await pbkdf2(password),
          cpf: body.cpf || '000.000.000-00', phone: body.phone || '(00) 00000-0000', cep: body.cep || '00000-000',
          address: body.address || 'Criado via Admin', address_number: body.addressNumber || '1',
          complement: null, city: body.city || 'Admin City', state: body.state || 'AD',
          plan: isPro ? 'pro' : 'free', status: 'active',
          expires_at: new Date(Date.now() + (isPro ? 30 : 7) * 864e5).toISOString(),
        });
        return json({ success: true, barber: publicBarber(created) });
      }
      if (path === '/api/admin/logs' && method === 'GET') return json((await all(env, 'error_logs')).reverse().slice(0, 500));
      if (path === '/api/admin/logs' && method === 'DELETE') {
        for (const l of await all(env, 'error_logs')) await del(env, 'error_logs', l.id);
        return json({ success: true });
      }
      if (seg[1] === 'admin' && seg[2] === 'barber' && seg[4] === 'days' && method === 'PATCH') {
        const u = await getOne(env, 'barbers', seg[3]);
        if (u) { const d = new Date(); d.setDate(d.getDate() + Number(body.newDaysLeft || 0)); d.setHours(0, 0, 0, 0); u.expires_at = d.toISOString(); if (body.plan) u.plan = body.plan; await put(env, 'barbers', u); }
        return json({ success: true });
      }
      if (seg[1] === 'admin' && seg[2] === 'barber' && method === 'PATCH') { const u = await getOne(env, 'barbers', seg[3]); if (u) { u.plan = body.plan; await put(env, 'barbers', u); } return json({ success: true }); }
      if (seg[1] === 'admin' && seg[2] === 'barber' && method === 'DELETE') { await deleteBarber(env, seg[3]); return json({ success: true }); }
      if (path === '/api/admin/blacklist' && method === 'GET') return json((await all(env, 'email_blacklist')).reverse());
      if (seg[1] === 'admin' && seg[2] === 'blacklist' && method === 'DELETE') { await del(env, 'email_blacklist', seg[3]); return json({ success: true }); }
      // ---------- senha / exclusão ----------
      if (path === '/api/auth/reset-password' && method === 'POST') {
        const barbers = await all(env, 'barbers');
        const u = barbers.find(b => (b.email || '').toLowerCase() === (body.email || '').toLowerCase());
        if (!u || String(u.cpf || '').replace(/\D/g, '') !== String(body.cpf || '').replace(/\D/g, ''))
          return json({ success: false, message: 'E-mail ou CPF inválidos.' }, 400);
        u.password = await pbkdf2(body.password); await put(env, 'barbers', u);
        return json({ success: true, message: 'Senha atualizada com sucesso!' });
      }
      if ((path === '/api/auth/me' || path === '/api/barber/delete-account') && method === 'DELETE') {
        // Exclusão da própria conta ("Não renovar"): exige login do dono e a
        // senha da conta, para ninguém apagar a conta de outro nem sem querer.
        const tok = await readToken(env, req);
        if (!tok || tok.role !== 'barber' || !tok.id) return json({ error: 'Login necessário.' }, 401);
        if (body.userId && String(body.userId) !== String(tok.id)) return json({ error: 'Você só pode excluir a sua própria conta.' }, 403);
        const u = await getOne(env, 'barbers', tok.id);
        if (!u) return json({ error: 'Conta não encontrada.' }, 404);
        if (!body.password || !(await checkPassword(body.password, u.password)))
          return json({ error: 'Senha incorreta. Digite a senha da sua conta para confirmar a exclusão.' }, 401);
        await deleteBarber(env, u.id);
        if (!body.skipBlacklist && u.email && u.plan === 'free')
          await put(env, 'email_blacklist', { email: u.email.toLowerCase(), reason: 'free_trial_self_deleted', deleted_at: new Date().toISOString() });
        return json({ success: true, message: 'Conta excluída.' });
      }
      // 404 de scanner/cliente velho não é erro do app: não polui o painel.
      const noise404 = method === 'HEAD' || path.startsWith('/api/logs/client') || path.includes('https:') || path.includes('http:');
      if (!noise404) await logError(env, 'servidor', method + ' ' + path, 'Rota não encontrada (404)', '');
      return json({ error: 'Rota não encontrada.' }, 404);
    } catch (err) {
      await logError(env, 'servidor', method + ' ' + path, 'Erro interno: ' + String(err && err.message || err), err && err.stack || '');
      return json({ error: 'Erro interno no servidor.', detail: String(err && err.message || err) }, 500);
    }
  },
};
async function deleteBarber(env, id) {
  // Apaga tudo que é da conta: agendamentos, serviços, equipe (e pausas),
  // clientes/notas, despesas, galeria, lista de espera, pedidos de pagamento
  // e cadastro pendente do mesmo e-mail. Outras contas não são tocadas.
  const barber = await getOne(env, 'barbers', id);
  const email = (barber?.email || '').toLowerCase();
  const staffIds = new Set((await all(env, 'staff')).filter(s => String(s.barbershop_id) === String(id)).map(s => String(s.id)));
  for (const p of await all(env, 'staff_pauses')) if (staffIds.has(String(p.staff_id))) await del(env, 'staff_pauses', p.id);
  await del(env, 'ai_assistant_cache', id);
  for (const [col, key] of [['appointments', 'barber_id'], ['services', 'barber_id'], ['expenses', 'barber_id'], ['client_notes', 'barber_id'], ['staff', 'barbershop_id'], ['waitlist', 'barbershop_id'], ['gallery', 'barbershop_id']])
    for (const r of await all(env, col)) if (String(r[key]) === String(id)) await del(env, col, r.id);
  for (const o of await all(env, 'payment_orders'))
    if (String(o.user_id || '') === String(id) || (email && (o.email || '').toLowerCase() === email)) await del(env, 'payment_orders', o.id);
  if (email) for (const p of await all(env, 'pending_registrations'))
    if ((p.email || '').toLowerCase() === email) await del(env, 'pending_registrations', p.id);
  await del(env, 'barbers', id);
}
