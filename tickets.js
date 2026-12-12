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
  };
  const tierRow = (t, sel) => t.sold_out
    ? `<div class="tier off"><span class="dot"></span><span><b>${esc(t.short)}</b><small>Early bird</small></span><span class="price">SOLD OUT</span></div>`
    : `<label class="tier${sel ? ' sel' : ''}"><input type="radio" name="tier" value="${esc(t.id)}"${sel ? ' checked' : ''}><span class="dot"></span><span><b>${esc(t.short)}</b><small>${esc(t.blurb || '')}</small></span><span class="price">${naira(t.price)}</span></label>`;
  const renderTiers = () => {
    const live = state.tiers.filter((t) => !t.sold_out); const out = state.tiers.filter((t) => t.sold_out);
    if (!live.length) { $('#tiers').innerHTML = '<p class="lead" style="text-align:center"><b>Tickets go on sale here very soon.</b></p>' + out.map((t) => tierRow(t)).join(''); $('#pay').disabled = true; return; }
    const group = (label, list) => list.length ? `<p class="grp">${label}</p>` + list.map((t) => tierRow(t, t === live[0])).join('') : '';
    $('#tiers').innerHTML = group('SINGLE TICKETS', live.filter((t) => (t.seats || 1) === 1)) + group('GROUPS OF 3', live.filter((t) => t.seats === 3)) + group('GROUPS OF 5', live.filter((t) => t.seats === 5)) + group('EARLY BIRD', out);
    state.tier = live[0];
    $('#tiers').querySelectorAll('input').forEach((r) => r.addEventListener('change', () => {
      state.tier = live.find((t) => t.id === r.value);
      $('#tiers').querySelectorAll('.tier').forEach((l) => l.classList.toggle('sel', l.contains(r) && r.checked));
      haptic(10); total();
    }));
    total();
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

  // returning from Paystack's hosted page, or refreshing after paying
  const ref = qs.get('reference') || qs.get('trxref');
  if (ref) verify(ref);
})();
