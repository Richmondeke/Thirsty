/* THIRSTYNALIA 2026 — on-site checkout (thirstynalia.com/tickets). Prices come from /api/tickets-init (server). */
(function () {
  const $ = (s) => document.querySelector(s);
  const naira = (n) => '₦' + Number(n).toLocaleString('en-NG');
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const qs = new URLSearchParams(location.search);
  const testCode = qs.get('test') || '';
  const state = { tiers: [], tier: null, qty: 1, max: 10 };
  const show = (n) => { document.querySelectorAll('.step').forEach((s) => { s.hidden = s.dataset.step !== n; }); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const err = (m) => { $('[data-step="buy"] .err').textContent = m || ''; };
  const haptic = (p) => { try { navigator.vibrate && navigator.vibrate(p); } catch (e) {} };

  const maxUnits = () => Math.max(1, Math.floor(state.max / ((state.tier && state.tier.seats) || 1)));
  const total = () => {
    if (state.tier) state.qty = Math.min(state.qty, maxUnits());
    const seats = (state.tier && state.tier.seats) || 1; const tickets = state.qty * seats;
    $('#total').textContent = state.tier ? naira(state.tier.price * state.qty) : '₦0';
    $('#qty').textContent = state.qty;
    $('#qty-label').textContent = seats > 1 ? `How many groups? (${tickets} tickets)` : 'How many tickets?';
    $('#sel-name').textContent = state.tier ? `${state.qty} × ${state.tier.name}${seats > 1 ? ` · ${tickets} tickets` : ''}` : '';
  };
  const CATS = [
    { key: 'ga', name: 'GENERAL ADMISSION' },
    { key: 'vip', name: 'VIP' },
    { key: 'aa', name: 'ALL ACCESS' },
  ];
  const catOf = (t) => (t.id.startsWith('vip') ? 'vip' : t.id.startsWith('aa') ? 'aa' : t.id.startsWith('ga') ? 'ga' : 'other');
  const optLabel = (t) => ((t.seats || 1) === 1 ? '1 PERSON' : `GROUP OF ${t.seats}`);
  const select = (id) => {
    state.tier = state.tiers.find((t) => t.id === id);
    $('#tiers').querySelectorAll('.opt').forEach((b) => { const on = b.dataset.id === id; b.classList.toggle('sel', on); b.setAttribute('aria-checked', on); });
    $('#tiers').querySelectorAll('.cat').forEach((c) => c.classList.toggle('has-sel', !!c.querySelector('.opt.sel')));
    total();
  };
  const renderTiers = () => {
    const live = state.tiers.filter((t) => !t.sold_out); const out = state.tiers.filter((t) => t.sold_out);
    const early = out.length ? `<section class="early"><h3>EARLY BIRD <span>SOLD OUT</span></h3><div class="opts">${out.map((t) => `<div class="eo"><b>${esc(t.short.replace(/\s*·\s*EARLY BIRD/i, '').replace('GENERAL ADMISSION', 'GEN. ADMISSION'))}</b>${t.price ? `<s>${naira(t.price)}</s>` : ''}<span>SOLD OUT</span></div>`).join('')}</div></section>` : '';
    if (!live.length) { $('#tiers').innerHTML = early + '<p class="lead" style="text-align:center"><b>Tickets go on sale here very soon.</b></p>'; $('#pay').disabled = true; return; }
    const cards = CATS.map((c) => {
      const opts = live.filter((t) => catOf(t) === c.key).sort((a, b) => (a.seats || 1) - (b.seats || 1));
      if (!opts.length) return '';
      return `<section class="cat"><h3>${c.name}</h3><div class="opts" role="radiogroup" aria-label="${c.name}">${opts.map((t) => {
        const each = (t.seats || 1) > 1 ? `${naira(Math.round(t.price / t.seats))} each` : '&nbsp;';
        return `<button type="button" class="opt" role="radio" aria-checked="false" data-id="${esc(t.id)}"><span class="ol">${optLabel(t)}</span><span class="op">${naira(t.price)}</span><span class="oe">${each}</span></button>`;
      }).join('')}</div></section>`;
    }).join('');
    const other = live.filter((t) => catOf(t) === 'other').map((t) => `<section class="cat"><h3>${esc(t.short)}</h3><div class="opts"><button type="button" class="opt" role="radio" data-id="${esc(t.id)}"><span class="ol">${esc(t.blurb || '')}</span><span class="op">${naira(t.price)}</span><span class="oe">&nbsp;</span></button></div></section>`).join('');
    $('#tiers').innerHTML = early + '<p class="pick">CHOOSE YOUR TICKET</p>' + cards + other;
    $('#tiers').querySelectorAll('.opt').forEach((b) => b.addEventListener('click', () => { haptic(10); state.qty = 1; select(b.dataset.id); }));
    select(live[0].id);
  };
  $('#minus').addEventListener('click', () => { state.qty = Math.max(1, state.qty - 1); total(); });
  $('#plus').addEventListener('click', () => { state.qty = Math.min(maxUnits(), state.qty + 1); total(); });

  fetch('/api/tickets-init' + (testCode ? `?test=${encodeURIComponent(testCode)}` : ''))
    .then((r) => r.json()).then((d) => { state.tiers = d.tiers || []; state.max = d.max || 10; renderTiers(); })
    .catch(() => { $('#tiers').innerHTML = '<p class="err">Could not load tickets. Refresh the page.</p>'; });

  // ---- pay ----
  $('[data-step="buy"]').addEventListener('submit', async (e) => {
    e.preventDefault(); err('');
    const name = $('#b-name').value.trim(); const email = $('#b-email').value.trim(); const phone = $('#b-phone').value.trim();
    if (!state.tier) return err('Choose a ticket type.');
    if (name.length < 3 || !/\s/.test(name)) return err('Enter your full name (first and last).');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return err('Enter a valid email. Your Order ID is sent there.');
    if (phone.replace(/\D/g, '').length < 10) return err('Enter a valid phone number.');
    const btn = $('#pay'); btn.disabled = true; btn.textContent = 'STARTING PAYMENT…';
    try {
      const r = await fetch('/api/tickets-init', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tier: state.tier.id, qty: state.qty, email, name, phone, test: testCode || undefined }) });
      const d = await r.json();
      if (!r.ok || !d.access_code) throw new Error(d.error || 'Could not start the payment.');
      try { sessionStorage.setItem('tn-last-order', JSON.stringify({ reference: d.reference, email })); } catch (x) {}
      btn.disabled = false; btn.textContent = 'PAY WITH PAYSTACK';
      if (window.PaystackPop) {
        const popup = new window.PaystackPop();
        popup.resumeTransaction(d.access_code, {
          onSuccess: () => verify(d.reference),
          onCancel: () => { err('Payment cancelled. You can try again.'); },
          onError: () => { location.href = d.authorization_url; },
        });
      } else location.href = d.authorization_url;     // Paystack's hosted page, returns to /tickets?reference=
    } catch (ex) { btn.disabled = false; btn.textContent = 'PAY WITH PAYSTACK'; err(ex.message || 'Could not start the payment.'); }
  });

  // ---- confirm (polls briefly: bank transfers can take a moment) ----
  async function verify(reference) {
    show('wait');
    for (let i = 0; i < 12; i++) {
      try {
        const r = await fetch(`/api/tickets-verify?reference=${encodeURIComponent(reference)}`); const d = await r.json();
        if (d.paid) return done(d);
        if (d.state && ['failed', 'abandoned', 'reversed'].includes(d.state) && i > 1) break;
      } catch (e) {}
      $('#wait-msg').textContent = i < 3 ? 'Confirming your payment…' : 'Still confirming with Paystack. Please keep this page open…';
      await new Promise((res) => setTimeout(res, i < 4 ? 2500 : 5000));
    }
    $('#fail-msg').innerHTML = `<b>We couldn't confirm payment ${esc(reference)} yet.</b> If you were charged, don't pay again: your tickets will appear automatically within a few minutes. Refresh this page, or DM @thirstynalia with your Order ID.`;
    show('fail');
  }
  function done(d) {
    haptic([20, 40, 20]);
    $('#done-sum').textContent = `${d.qty} × ${d.tier_name} · ${naira(d.amount)}`;
    $('#done-ref').textContent = d.reference;
    $('#done-pass').href = `/passport?email=${encodeURIComponent(d.email)}&ref=${encodeURIComponent(d.reference)}`;
    $('#done-pass').textContent = d.qty > 1 ? `CREATE ${d.qty} PASSPORTS` : 'CREATE MY PASSPORT';
    show('done');
    try { history.replaceState(null, '', `/tickets?reference=${encodeURIComponent(d.reference)}`); } catch (e) {}
  }
  $('#retry').addEventListener('click', () => show('buy'));

  // ---- returning members / RSVP guests: recognise by email ----
  const sb = window.supabase ? window.supabase.createClient('https://qnzszxukvugigprimlwi.supabase.co', 'sb_publishable_syk64tdKksD56BZDt7FmZA_0KgZ581e', { auth: { persistSession: false } }) : null;
  let lastChecked = '';
  const recognise = async () => {
    const email = $('#b-email').value.trim().toLowerCase(); const box = $('#welcome');
    if (!sb || email === lastChecked) return; lastChecked = email;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { box.hidden = true; return; }
    try {
      let who = null;
      const m = await sb.rpc('member_card', { p_identifier: email });
      if (!m.error && m.data && m.data.found) who = { name: m.data.username, id: m.data.thirsty_id, photo: m.data.photo, rsvp: m.data.stamped_current, stamps: (m.data.stamps || []).filter((s) => s.slug !== 'thirstynalia-2026').length };
      else { const g = await sb.rpc('rsvp_card', { p_email: email }); if (!g.error && g.data && g.data.found) who = { name: g.data.name, id: null, photo: g.data.photo, rsvp: true, stamps: 0 }; }
      if ($('#b-email').value.trim().toLowerCase() !== email) return;
      if (!who) { box.hidden = true; return; }
      const first = String(who.name || '').split(' ')[0];
      box.innerHTML = `${who.photo ? `<img src="${esc(who.photo)}" alt="">` : '<span class="ph"></span>'}<div><b>Welcome back, ${esc(first)}!</b><small>${who.id ? `Thirsty Passport ${esc(who.id)}${who.stamps ? ` · ${who.stamps} past stamp${who.stamps > 1 ? 's' : ''}` : ''}<br>` : 'Thirsty Passport found<br>'}${who.rsvp ? '<span class="ok2">✓ You RSVP\'d for THIRSTYNALIA 2026</span><br>' : ''}Your ticket goes straight onto your existing passport. Buying for friends too? You can send them their own passport links after paying.</small></div>`;
      box.hidden = false; haptic(15);
      if (!$('#b-name').value.trim() && who.name && /\s/.test(who.name.trim())) $('#b-name').value = who.name.trim();
    } catch (e) { box.hidden = true; }
  };
  $('#b-email').addEventListener('change', recognise);
  $('#b-email').addEventListener('blur', recognise);
  let rt; $('#b-email').addEventListener('input', () => { clearTimeout(rt); rt = setTimeout(recognise, 700); });

  // returning from Paystack's hosted page, or refreshing after paying
  const ref = qs.get('reference') || qs.get('trxref');
  if (ref) verify(ref);
})();
