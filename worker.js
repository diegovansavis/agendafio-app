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
    await put(env, 'error_logs', { source: clean(source, 40), where: clean(where, 200), message: clean(message, 500), context: clean(context, 500) });
    const logs = await all(env, 'error_logs');
    if (logs.length > 500) for (const old of logs.slice(0, logs.length - 500)) await del(env, 'error_logs', old.id);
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
      if (path === '/api/health') return json({ app: 'AgendaFio', status: 'ok', version: '1.0.0-cloudflare', paymentConfigured: true, paymentProvider: 'infinitepay' });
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
        await logError(env, body.source || 'cliente', body.where || '', body.message || 'Erro sem mensagem', body.context || '');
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
      if (path === '/api/login' && method === 'POST') {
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
        const fetchPending = async () => (await all(env, 'appointments'))
          .filter(a => a.barber_id === tok.id && a.status === 'pending')
          .map(a => ({ id: a.id, customer_name: a.customer_name, customer_phone: a.customer_phone, service_name: a.service_name, date: a.date, time: a.time, created_at: a.created_at, barbershop_name: barber ? barber.barbershop_name : '' }));
        const deadline = Date.now() + 25_000;
        let list = await fetchPending();
        let barberNow = barber;
        while (true) {
          const ids = new Set(list.map(a => a.id));
          const changed = ids.size !== known.size || [...ids].some(id => !known.has(id));
          if (changed || Date.now() >= deadline)
            return json({ appointments: list, now: new Date().toISOString(), changed, planInfo: planInfo(barberNow) });
          await new Promise(r => setTimeout(r, 1200));
          list = await fetchPending();
          barberNow = await getOne(env, 'barbers', tok.id);
        }
      }
      // ---------- barbearia pública ----------
      if (seg[1] === 'barbershop' && seg[2] && method === 'GET') {
        const slug = seg[2];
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
      if (path === '/api/auth/me' && method === 'DELETE') {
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
      await logError(env, 'servidor', method + ' ' + path, 'Rota não encontrada (404)', '');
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
  for (const [col, key] of [['appointments', 'barber_id'], ['services', 'barber_id'], ['expenses', 'barber_id'], ['client_notes', 'barber_id'], ['staff', 'barbershop_id'], ['waitlist', 'barbershop_id'], ['gallery', 'barbershop_id']])
    for (const r of await all(env, col)) if (String(r[key]) === String(id)) await del(env, col, r.id);
  for (const o of await all(env, 'payment_orders'))
    if (String(o.user_id || '') === String(id) || (email && (o.email || '').toLowerCase() === email)) await del(env, 'payment_orders', o.id);
  if (email) for (const p of await all(env, 'pending_registrations'))
    if ((p.email || '').toLowerCase() === email) await del(env, 'pending_registrations', p.id);
  await del(env, 'barbers', id);
}
