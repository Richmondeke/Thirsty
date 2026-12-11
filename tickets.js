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

  const total = () => { $('#total').textContent = state.tier ? naira(state.tier.price * state.qty) : '₦0'; $('#qty').textContent = state.qty; };
  const renderTiers = () => {
    if (!state.tiers.length) { $('#tiers').innerHTML = '<p class="lead" style="text-align:center"><b>Tickets go on sale here very soon.</b></p>'; $('#pay').disabled = true; return; }
    $('#tiers').innerHTML = state.tiers.map((t, i) => `<label class="tier${i === 0 ? ' sel' : ''}"><input type="radio" name="tier" value="${esc(t.id)}"${i === 0 ? ' checked' : ''}><span class="dot"></span><span><b>${esc(t.short)}</b><small>${esc(t.blurb || '')}</small></span><span class="price">${naira(t.price)}</span></label>`).join('');
    state.tier = state.tiers[0];
    $('#tiers').querySelectorAll('input').forEach((r) => r.addEventListener('change', () => {
      state.tier = state.tiers.find((t) => t.id === r.value);
      $('#tiers').querySelectorAll('.tier').forEach((l) => l.classList.toggle('sel', l.contains(r) && r.checked));
      haptic(10); total();
    }));
    total();
  };
  $('#minus').addEventListener('click', () => { state.qty = Math.max(1, state.qty - 1); total(); });
  $('#plus').addEventListener('click', () => { state.qty = Math.min(state.max, state.qty + 1); total(); });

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
