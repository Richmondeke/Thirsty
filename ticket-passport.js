/* THIRSTYNALIA 2026 — ticket-holder passports (thirstynalia.com/passport)
 * A buyer proves the ticket with email + order/ticket ref, then creates one passport per ticket
 * (name + photo, locked). The passport carries the entry QR scanned at /door.
 */
(function () {
  const sb = window.supabase.createClient('https://qnzszxukvugigprimlwi.supabase.co', 'sb_publishable_syk64tdKksD56BZDt7FmZA_0KgZ581e', { auth: { persistSession: false } });
  const $ = (s) => document.querySelector(s);
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const CURRENT = { slug: 'thirstynalia-2026', name: 'THIRSTYNALIA LAGOS 2026', short_name: '9TH ANNIVERSARY', starts_on: '2026-12-23', city: 'LAGOS', stamp_color: '#d80911', status: 'PAID' };
  const state = { guest: null, linked: false, token: '', email: '', ref: '', tickets: [], member: null, ticket: null, photoBlob: null, photoImg: null, blob: null };
  const haptic = (p) => { try { navigator.vibrate && navigator.vibrate(p); } catch (e) {} };
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const loadImg = (src) => new Promise((res) => { if (!src) return res(null); const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });

  const show = (name) => {
    document.querySelectorAll('.step').forEach((s) => { s.hidden = s.dataset.step !== name; });
    document.querySelectorAll('.err').forEach((e) => { e.textContent = ''; });
    window.scrollTo({ top: name === 'find' ? 0 : document.querySelector('.frame').offsetTop + 120, behavior: 'smooth' });
  };
  const err = (step, msg) => { const e = document.querySelector(`[data-step="${step}"] .err`); if (e) e.textContent = msg; haptic([30, 40, 30]); };
  const busy = (btn, on, txt) => { if (!btn) return; if (on) { btn.dataset.t = btn.textContent; btn.textContent = txt; btn.disabled = true; } else { btn.textContent = btn.dataset.t || btn.textContent; btn.disabled = false; } };
  document.querySelectorAll('[data-back]').forEach((b) => b.addEventListener('click', () => {
    const to = b.dataset.back; if (to === 'pick' && state.tickets.length < 2) return show('find'); if (to === 'pick') renderPick(); show(to);
  }));

  // ---------- 1. find ticket ----------
  const lookup = async () => {
    const r = await sb.rpc('ticket_find', { p_email: state.email, p_key: state.ref });
    if (r.error) throw r.error;
    return r.data;
  };
  $('[data-step="find"]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('#f-email').value.trim().toLowerCase(); const ref = $('#f-ref').value.trim();
    if (!EMAIL_RE.test(email)) return err('find', 'Enter the email you bought your ticket with.');
    if (ref.replace(/[^a-z0-9]/gi, '').length < 2) return err('find', 'Enter your Order ID, or your first name.');
    const btn = e.submitter || $('[data-step="find"] .btn'); busy(btn, true, 'CHECKING...');
    try {
      state.email = email; state.ref = ref;
      const d = await lookup();
      if (!d || !d.found) {
        busy(btn, false); $('#go-open').style.fontWeight = '700';
        return err('find', "No match for that email with that Order ID or first name. Use the email you bought your ticket (or RSVP'd) with, and your first name exactly as you entered it. Bought a ticket and still stuck? Tap \"Create your passport anyway\" below.");
      }
      state.tickets = d.tickets; state.member = d.member || null; state.linked = false;
      state.guest = state.member ? null : await rsvpGuest(email);
      busy(btn, false); haptic(20);
      if (state.tickets.length === 1) return openTicket(state.tickets[0]);
      renderPick(); show('pick');
    } catch (ex) { console.warn(ex); busy(btn, false); err('find', 'Something went wrong. Please try again.'); }
  });

  // ---------- 2. pick ----------
  const renderPick = () => {
    const n = state.tickets.length, made = state.tickets.filter((t) => t.claimed).length, inn = state.tickets.filter((t) => t.checked_in).length;
    $('#pick-title').textContent = `YOUR ${n} TICKETS`;
    $('#pick-sum').textContent = `${n} ticket${n > 1 ? 's' : ''} · ${made} passport${made === 1 ? '' : 's'} made · ${inn} checked in`;
    $('#pick-list').innerHTML = state.tickets.map((t, i) => `
      <div class="card">
        ${t.photo ? `<img class="ph" src="${esc(t.photo)}" alt="">` : '<span class="ph"></span>'}
        <div><b>${t.claimed ? esc(t.holder_name) : `Ticket ${i + 1}`}</b><small>${esc(t.ticket_type || 'TICKET')} · ${t.checked_in ? `<b style="color:#1a7f37">✓ CHECKED IN${t.checked_in_at ? ' ' + new Date(t.checked_in_at).toLocaleTimeString('en-NG', { hour: 'numeric', minute: '2-digit' }) : ''}</b>` : t.claimed ? 'PASSPORT READY · NOT IN YET' : 'NO PASSPORT YET'}</small></div>
        <span class="acts"><button type="button" class="btn go" data-i="${i}">${t.claimed ? 'VIEW' : 'CREATE'}</button>${!t.claimed && t.claim_token ? `<button type="button" class="btn go send" data-i="${i}">SEND TO FRIEND</button>` : ''}</span>
      </div>`).join('');
    $('#pick-list').querySelectorAll('.go:not(.send)').forEach((b) => b.addEventListener('click', () => openTicket(state.tickets[+b.dataset.i])));
    $('#pick-list').querySelectorAll('.send').forEach((b) => b.addEventListener('click', () => shareTicket(state.tickets[+b.dataset.i], +b.dataset.i)));
    const unclaimed = state.tickets.filter((t) => !t.claimed).length;
    $('#pick-hint').hidden = unclaimed < 1 || state.tickets.length < 2;
  };
  const openTicket = (t) => {
    state.ticket = t;
    $('#claim-back').hidden = $('#pp-back').hidden = state.tickets.length < 2;
    if (t.claimed) return showPassport(t, false);
    // claim form
    state.photoBlob = null; state.photoImg = null; $('#c-photo').value = '';
    $('#c-photo-prev').outerHTML = '<span class="ph0" id="c-photo-prev">📷</span>';
    $('#c-photo-txt').textContent = 'Tap to add a photo. The door team checks this against your face.';
    const buyerTaken = !!state.token || state.tickets.some((x) => x.is_buyer);
    const forMeDefault = !state.token && !buyerTaken && state.tickets.filter((x) => x.claimed).length === 0;
    $('#c-forme').checked = forMeDefault; $('#c-forme-row').hidden = buyerTaken;
    const m = state.member;
    $('#c-name').value = forMeDefault ? (t.buyer_name || (m && m.username) || '') : '';
    $('#c-city').value = forMeDefault && m && m.place ? m.place : 'Lagos';
    $('#c-gender').value = forMeDefault && m && m.gender === 'F' ? 'F' : 'M';
    if (forMeDefault && (state.member || state.guest)) return showExpress(t);
    $('#c-mine').hidden = !state.token; $('#c-mine-form').hidden = true;
    $('#claim-title').textContent = state.token ? `${(t.buyer_name || 'A friend').split(' ')[0].toUpperCase()} GOT YOU A TICKET` : state.tickets.length > 1 ? `PASSPORT FOR TICKET ${state.tickets.indexOf(t) + 1}` : 'CREATE YOUR PASSPORT';
    show('claim');
  };
  $('#c-forme').addEventListener('change', (e) => {
    const m = state.member;
    if (e.target.checked && !$('#c-name').value) $('#c-name').value = state.ticket.buyer_name || (m && m.username) || '';
    if (!e.target.checked && $('#c-name').value === (state.ticket.buyer_name || (m && m.username))) $('#c-name').value = '';
  });

  // ---------- 3. claim ----------
  $('#c-photo').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0]; if (!f) return;
    if (!/^image\//.test(f.type) || f.size > 15 * 1024 * 1024) return err('claim', 'Please choose an image under 15MB.');
    const img = await loadImg(URL.createObjectURL(f)); if (!img) return err('claim', "Couldn't read that image. Try another.");
    const size = Math.min(img.width, img.height); const out = Math.min(720, size);
    const c = document.createElement('canvas'); c.width = out; c.height = Math.round(out * 1.25);
    const sh = Math.min(img.height, size * 1.25); const sx = (img.width - size) / 2; const sy = Math.max(0, (img.height - sh) / 4);
    c.getContext('2d').drawImage(img, sx, sy, size, sh, 0, 0, c.width, c.height);
    state.photoBlob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.86));
    const url = c.toDataURL('image/jpeg', 0.86); state.photoImg = await loadImg(url);
    $('#c-photo-prev').outerHTML = `<img id="c-photo-prev" src="${url}" alt="">`;
    $('#c-photo-txt').textContent = 'Looking good. Tap to change.'; haptic(20);
    document.querySelector('[data-step="claim"] .err').textContent = '';
  });
  $('[data-step="claim"]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('#c-name').value.trim().replace(/\s+/g, ' ');
    if (!state.photoBlob) return err('claim', 'Add a clear photo of your face. It is checked at the door.');
    if (name.length < 2 || !/\s/.test(name)) return err('claim', 'Enter the full name (first and last) as it appears on the ID.');
    const btn = e.submitter || $('[data-step="claim"] .btn'); busy(btn, true, 'CREATING...');
    try {
      const id = (crypto.randomUUID && crypto.randomUUID()) || String(Date.now()) + Math.random().toString(16).slice(2);
      const path = `rsvp/t-${id}.jpg`;
      const up = await sb.storage.from('passports').upload(path, state.photoBlob, { contentType: 'image/jpeg', upsert: false });
      if (up.error) throw up.error;
      const photoUrl = sb.storage.from('passports').getPublicUrl(path).data.publicUrl;
      const r = state.token
        ? await sb.rpc('ticket_claim_by_token', { p_token: state.token, p_name: name, p_city: $('#c-city').value.trim() || 'Lagos', p_gender: $('#c-gender').value, p_photo_url: photoUrl })
        : await sb.rpc('ticket_claim', { p_email: state.email, p_ref: state.ticket.ref || state.ref, p_ticket_id: state.ticket.id, p_name: name,
          p_city: $('#c-city').value.trim() || 'Lagos', p_gender: $('#c-gender').value, p_photo_url: photoUrl, p_for_me: $('#c-forme').checked && !$('#c-forme-row').hidden });
      if (r.error) throw r.error;
      if (!r.data.ok) {
        busy(btn, false);
        if (r.data.error === 'already_claimed') { await refresh(); return err('claim', 'This ticket already has a passport. Go back to view it.'); }
        return err('claim', r.data.error === 'name' ? 'Enter a valid full name.' : 'Could not create the passport. Please try again.');
      }
      await refresh();
      busy(btn, false); haptic([20, 40, 20]);
      showPassport(state.tickets.find((x) => x.id === state.ticket.id), true);
    } catch (ex) { console.warn(ex); busy(btn, false); err('claim', 'Upload failed. Check your connection and try again.'); }
  });
  // ---------- returning members / RSVP guests ----------
  const rsvpGuest = async (email) => {
    try { const g = await sb.rpc('rsvp_card', { p_email: email }); return !g.error && g.data && g.data.found ? g.data : null; } catch (e) { return null; }
  };
  const existing = () => {
    const m = state.member; const g = state.guest;
    if (m) return { name: m.username, city: m.place || 'LAGOS', gender: m.gender || '', photo: m.photo, id: m.thirsty_id, stamps: (m.stamps || []).filter((s) => s.slug !== CURRENT.slug && s.status !== 'CANCELLED') };
    if (g) return { name: g.name, city: (g.city || 'LAGOS').toUpperCase(), gender: '', photo: g.photo, id: null, stamps: [] };
    return null;
  };
  const showExpress = async (t) => {
    state.ticket = t; const x = existing(); const first = String(x.name || '').split(' ')[0];
    $('#ex-title').textContent = `WELCOME BACK, ${first.toUpperCase()}`;
    $('#ex-back').hidden = state.tickets.length < 2;
    $('#ex-lead').innerHTML = `${x.id ? `We found your Thirsty Passport <b>${esc(x.id)}</b>${x.stamps.length ? ` with ${x.stamps.length} past stamp${x.stamps.length > 1 ? 's' : ''}` : ''}.` : 'We found the passport you made when you RSVP\'d.'} Add this <b>${esc(t.ticket_type || 'ticket')}</b> to it. You'll get the entry QR and the THIRSTYNALIA 2026 stamp. No need to fill anything in again.`;
    const photo = await loadImg(x.photo);
    try { await document.fonts.load("400 17px 'Alfa Slab One'"); } catch (e) {}
    const data = { name: x.name, place: x.city, gender: x.gender, signature: x.name, id: x.id || 'T999-NEW', photo, stamps: [...x.stamps, { ...CURRENT, status: 'RSVP' }], issued: new Date() };
    const draw = () => window.tnDrawPassport($('#ex-pp'), data); draw(); window.addEventListener('tn-passport-assets', draw, { once: true });
    state.exPhoto = photo;
    show('express');
  };
  const photoToBlob = (img) => new Promise((res) => {
    try {
      const size = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height); if (!size) return res(null);
      const out = Math.min(720, size); const c = document.createElement('canvas'); c.width = out; c.height = Math.round(out * 1.25);
      const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height; const sh = Math.min(h, size * 1.25);
      c.getContext('2d').drawImage(img, (w - size) / 2, Math.max(0, (h - sh) / 4), size, sh, 0, 0, c.width, c.height);
      c.toBlob((b) => res(b), 'image/jpeg', 0.86);
    } catch (e) { res(null); }   // e.g. photo hosted somewhere that blocks re-use
  });
  $('#ex-go').addEventListener('click', async () => {
    const x = existing(); const btn = $('#ex-go');
    const blob = state.exPhoto ? await photoToBlob(state.exPhoto) : null;
    if (!blob) { $('#ex-other').click(); return err('claim', 'We couldn\'t reuse your old photo. Please add a photo to finish.'); }
    busy(btn, true, 'ADDING...');
    try {
      const path = `rsvp/t-${(crypto.randomUUID && crypto.randomUUID()) || Date.now()}.jpg`;
      const up = await sb.storage.from('passports').upload(path, blob, { contentType: 'image/jpeg', upsert: false }); if (up.error) throw up.error;
      const photoUrl = sb.storage.from('passports').getPublicUrl(path).data.publicUrl;
      const name = String(x.name || state.ticket.buyer_name || '').trim();
      const r = state.token
        ? await sb.rpc('ticket_claim_by_token', { p_token: state.token, p_name: name, p_city: x.city, p_gender: x.gender, p_photo_url: photoUrl })
        : await sb.rpc('ticket_claim', { p_email: state.email, p_ref: state.ticket.ref || state.ref, p_ticket_id: state.ticket.id, p_name: name, p_city: x.city, p_gender: x.gender, p_photo_url: photoUrl, p_for_me: true });
      if (r.error) throw r.error;
      if (!r.data.ok) { busy(btn, false); if (r.data.error === 'already_claimed') { await refresh(); return err('express', 'This ticket already has a passport. Go back to view it.'); } return err('express', 'Could not add the ticket. Please try again.'); }
      state.linked = state.ticket.id; await refresh(); busy(btn, false); haptic([20, 40, 20]);
      showPassport(state.tickets.find((y) => y.id === state.ticket.id), true);
    } catch (ex) { console.warn(ex); busy(btn, false); err('express', 'Something went wrong. Check your connection and try again.'); }
  });
  $('#ex-other').addEventListener('click', () => {
    const t = state.ticket; const x = existing() || {};
    state.photoBlob = null; state.photoImg = null; $('#c-photo').value = '';
    $('#c-photo-prev').outerHTML = '<span class="ph0" id="c-photo-prev">📷</span>';
    $('#c-photo-txt').textContent = 'Tap to add a photo. The door team checks this against your face.';
    $('#c-forme').checked = !state.token; $('#c-forme-row').hidden = !!state.token;
    $('#c-name').value = x.name || t.buyer_name || ''; $('#c-city').value = x.city || 'Lagos'; $('#c-gender').value = x.gender === 'F' ? 'F' : 'M';
    $('#c-mine').hidden = true; $('#claim-back').hidden = state.tickets.length < 2;
    $('#claim-title').textContent = 'CREATE YOUR PASSPORT'; show('claim');
  });
  // friend link: "Already have a Thirsty Passport? Use it"
  $('#c-mine-open').addEventListener('click', () => { $('#c-mine-form').hidden = false; $('#c-mine-email').focus(); });
  $('#c-mine-go').addEventListener('click', async () => {
    const email = $('#c-mine-email').value.trim().toLowerCase(); const btn = $('#c-mine-go');
    if (!EMAIL_RE.test(email)) return err('claim', 'Enter the email on your Thirsty Passport.');
    busy(btn, true, '…');
    try {
      const m = await sb.rpc('member_card', { p_identifier: email });
      state.member = !m.error && m.data && m.data.found ? m.data : null;
      state.guest = state.member ? null : await rsvpGuest(email);
      busy(btn, false);
      if (!state.member && !state.guest) return err('claim', 'No Thirsty Passport found for that email. Fill in the form below instead.');
      showExpress(state.ticket);
    } catch (e) { busy(btn, false); err('claim', 'Something went wrong. Try again.'); }
  });

  // ---------- open registration (ticket verified at the door) ----------
  const openState = { blob: null };
  $('#go-open').addEventListener('click', () => {
    $('#o-email').value = $('#f-email').value.trim(); $('#o-order').value = /\d/.test($('#f-ref').value) ? $('#f-ref').value.trim() : '';
    show('open'); if ($('#o-email').value) recogniseOpen();
  });
  const setOpenPhoto = async (img, note) => {
    const blob = await photoToBlob(img); if (!blob) return false;
    openState.blob = blob; const url = URL.createObjectURL(blob);
    $('#o-photo-prev').outerHTML = `<img id="o-photo-prev" src="${url}" alt="" style="width:84px;height:105px;border-radius:6px;border:2px solid var(--ink);object-fit:cover">`;
    $('#o-photo-txt').textContent = note || 'Looking good. Tap to change.'; return true;
  };
  let openChecked = '';
  const recogniseOpen = async () => {
    const email = $('#o-email').value.trim().toLowerCase(); if (!EMAIL_RE.test(email) || email === openChecked) return; openChecked = email;
    try {
      let who = null;
      const m = await sb.rpc('member_card', { p_identifier: email });
      if (!m.error && m.data && m.data.found) who = { name: m.data.username, city: m.data.place, gender: m.data.gender, photo: m.data.photo };
      else { const g = await rsvpGuest(email); if (g) who = { name: g.name, city: g.city, photo: g.photo }; }
      if (!who) return;
      if (!$('#o-name').value.trim() && who.name) $('#o-name').value = who.name;
      if (who.city) $('#o-city').value = who.city; if (who.gender === 'F') $('#o-gender').value = 'F';
      if (!openState.blob && who.photo) { const img = await loadImg(who.photo); if (img) await setOpenPhoto(img, 'Welcome back! Using your Thirsty Passport photo. Tap to change.'); }
    } catch (e) {}
  };
  $('#o-email').addEventListener('change', recogniseOpen); $('#o-email').addEventListener('blur', recogniseOpen);
  $('#o-photo').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0]; if (!f) return;
    if (!/^image\//.test(f.type) || f.size > 15 * 1024 * 1024) return err('open', 'Please choose an image under 15MB.');
    const img = await loadImg(URL.createObjectURL(f)); if (!img || !(await setOpenPhoto(img))) return err('open', "Couldn't read that image. Try another.");
    haptic(20); document.querySelector('[data-step="open"] .err').textContent = '';
  });
  $('[data-step="open"]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('#o-email').value.trim().toLowerCase(); const name = $('#o-name').value.trim().replace(/\s+/g, ' ');
    if (!EMAIL_RE.test(email)) return err('open', 'Enter the email you bought your ticket with.');
    if (!openState.blob) return err('open', 'Add a clear photo of your face. It is checked at the door.');
    if (name.length < 2 || !/\s/.test(name)) return err('open', 'Enter your full name (first and last) as on your ID.');
    const btn = e.submitter || $('[data-step="open"] .btn'); busy(btn, true, 'CREATING...');
    try {
      const path = `rsvp/o-${(crypto.randomUUID && crypto.randomUUID()) || Date.now()}.jpg`;
      const up = await sb.storage.from('passports').upload(path, openState.blob, { contentType: 'image/jpeg', upsert: false }); if (up.error) throw up.error;
      const photoUrl = sb.storage.from('passports').getPublicUrl(path).data.publicUrl;
      const r = await sb.rpc('open_passport_create', { p_email: email, p_name: name, p_city: $('#o-city').value.trim() || 'Lagos', p_gender: $('#o-gender').value, p_photo_url: photoUrl, p_order_hint: $('#o-order').value.trim() });
      if (r.error) throw r.error;
      if (!r.data.ok) { busy(btn, false); return err('open', r.data.error === 'name' ? 'Enter a valid full name.' : r.data.error === 'email' ? 'Enter a valid email.' : 'Could not create the passport. Please try again.'); }
      busy(btn, false); haptic([20, 40, 20]);
      state.token = r.data.claim_token; state.tickets = [r.data.ticket]; state.member = null; state.guest = null;
      try { const m = await sb.rpc('member_card', { p_identifier: email }); if (!m.error && m.data && m.data.found) { state.member = m.data; state.linked = r.data.ticket.id; } } catch (x) {}
      showPassport(r.data.ticket, true);
    } catch (ex) { console.warn(ex); busy(btn, false); err('open', 'Upload failed. Check your connection and try again.'); }
  });

  const refresh = async () => {
    if (state.token) { const r = await sb.rpc('ticket_by_token', { p_token: state.token }); if (!r.error && r.data.found) state.tickets = [r.data.ticket]; return; }
    const d = await lookup(); if (d && d.found) { state.tickets = d.tickets; state.member = d.member || null; }
  };

  // ---------- friend links ----------
  const shareTicket = async (t, i) => {
    const url = `${location.origin}/passport?claim=${encodeURIComponent(t.claim_token)}`;
    const who = (t.buyer_name || '').split(' ')[0] || 'I';
    const text = `${who} got you a ticket to THIRSTYNALIA Lagos 2026 🎟️ Wed 23 Dec, La Madisson, Lekki.\n\nCreate your Thirsty Passport here, it's your entry pass at the door (link is just for you, don't share it):\n${url}`;
    haptic(20);
    if (navigator.share) { try { await navigator.share({ title: 'Your THIRSTYNALIA ticket', text }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
    const box = $('#share-box'); box.hidden = false;
    box.innerHTML = `<b>Ticket ${i + 1}: send this link to your friend</b><input readonly value="${esc(url)}"><span class="acts"><a class="btn go" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(text)}">WHATSAPP</a><a class="btn go" href="sms:?&body=${encodeURIComponent(text)}">SMS</a><button type="button" class="btn go" id="share-copy">COPY LINK</button></span>`;
    $('#share-copy').addEventListener('click', async () => { try { await navigator.clipboard.writeText(url); $('#share-copy').textContent = 'COPIED ✓'; } catch (e) { box.querySelector('input').select(); } });
    box.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  // ---------- 4. passport ----------
  const showPassport = async (t, fresh) => {
    state.ticket = t; state.blob = null;
    const m = state.member;
    const own = (t.is_buyer || state.linked === t.id) && m;
    const past = own ? (m.stamps || []).filter((s) => s.slug !== CURRENT.slug && s.status !== 'CANCELLED') : [];
    const photo = await loadImg(t.photo);
    try { await Promise.all([document.fonts.load("400 17px 'Alfa Slab One'"), document.fonts.load('700 11px Oswald')]); } catch (e) {}
    const data = { name: t.holder_name, place: t.holder_city || 'LAGOS', gender: t.holder_gender || '', signature: t.holder_name,
      id: own && m.thirsty_id ? m.thirsty_id : t.entry_code, photo, stamps: [...past, t.verified === false ? { ...CURRENT, status: 'VERIFY' } : CURRENT], issued: t.claimed_at ? new Date(t.claimed_at) : new Date(),
      entry: t.entry_code, ticketType: t.verified === false ? 'TO BE VERIFIED' : t.ticket_type };
    const draw = () => window.tnDrawPassport($('#pp'), data);
    draw(); window.addEventListener('tn-passport-assets', draw, { once: true });
    setTimeout(prep, 400);
    $('#ok-title').textContent = t.checked_in ? 'CHECKED IN · WELCOME' : t.verified === false ? 'PASSPORT READY · TICKET CHECKED AT DOOR' : fresh ? "YOU'RE IN" : 'YOUR ENTRY PASS';
    document.querySelector('[data-step="passport"] .ok').style.background = t.verified === false ? '#c27a00' : '';
    const first = String(t.holder_name || '').split(' ')[0];
    $('#pp-lead').innerHTML = `<b>${fresh ? (state.linked === t.id ? `Ticket added to your passport, ${esc(first)}!` : `Passport created, ${esc(first)}!`) : `Here's your passport, ${esc(first)}.`}</b> Entry code <b>${esc(t.entry_code)}</b>. ${t.verified === false ? 'Download it. At the door, show this QR <b>plus your ticket confirmation</b> (tix.africa email or Paystack receipt) and a valid ID, and the team will verify and let you in.' : 'Download it and show the QR code at the door with a valid ID. One scan, one entry.'} Then post it and tag <b>@thirstynalia</b> on Instagram and <b>@thirstyclub999</b> on X.`;
    show('passport');
    keepSafe(t, fresh);
  };

  // ---------- keep it safe: saved on this device + WhatsApp/copy/email link ----------
  const SAVE_KEY = 'tn26_passports';
  const savedList = () => { try { return JSON.parse(localStorage.getItem(SAVE_KEY) || '[]').filter((x) => x && x.token); } catch (e) { return []; } };
  const tokenOf = (t) => t.claim_token || (state.token && state.tickets.length === 1 ? state.token : '');
  const linkOf = (token) => `${location.origin}/passport?claim=${encodeURIComponent(token)}`;
  const mailState = {};
  const sendMail = async (token, mode) => {
    const note = $('#keep-mail-note'); const btn = $('#keep-mail');
    if (mode === 'resend') { note.hidden = false; note.textContent = 'Sending…'; btn.disabled = true; }
    try {
      let img = '';
      if (mode === 'auto' || !mailState[token]) {
        const blob = state.blob || await prep();
        if (blob) {
          const path = `rsvp/pp-${(crypto.randomUUID && crypto.randomUUID()) || Date.now()}.png`;
          const up = await sb.storage.from('passports').upload(path, blob, { contentType: 'image/png', upsert: false });
          if (!up.error) img = sb.storage.from('passports').getPublicUrl(path).data.publicUrl;
        }
      }
      const r = await fetch('/api/passport-email', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, img, mode }) }).then((x) => x.json()).catch(() => ({}));
      mailState[token] = r;
      if (r.ok) { note.hidden = false; note.textContent = `📩 We've emailed your passport to ${r.to} (the email on the ticket). Check spam/promotions if you don't see it in a few minutes.`; }
      else if (mode === 'resend') {
        note.textContent = r.error === 'recent' ? 'We just sent it. Give it a few minutes (check spam/promotions) before asking again.'
          : r.error === 'unsubscribed' ? `That email (${r.to}) unsubscribed from our emails, so we can't send it. Use WhatsApp or Copy instead.`
          : "Couldn't send the email right now. Use WhatsApp or Copy to keep your link.";
      }
    } catch (e) { if (mode === 'resend') note.textContent = "Couldn't send the email right now. Use WhatsApp or Copy to keep your link."; }
    btn.disabled = false;
  };
  const keepSafe = (t, fresh) => {
    const token = tokenOf(t); $('#keep').hidden = !token; if (!token) return;
    const url = linkOf(token);
    try {
      const list = savedList().filter((x) => x.token !== token);
      list.unshift({ token, name: t.holder_name || '', code: t.entry_code || '', at: Date.now() });
      localStorage.setItem(SAVE_KEY, JSON.stringify(list.slice(0, 12)));
    } catch (e) {}
    const text = `My THIRSTYNALIA Lagos 2026 passport 🎟️ (${t.entry_code}). Open it at the door:\n${url}`;
    $('#keep-wa').href = `https://wa.me/?text=${encodeURIComponent(text)}`;
    $('#keep-copy').textContent = 'COPY MY LINK';
    $('#keep-copy').onclick = async () => { try { await navigator.clipboard.writeText(url); $('#keep-copy').textContent = 'COPIED ✓'; } catch (e) { prompt('Copy your passport link:', url); } };
    $('#keep-mail').hidden = true;
    const note = $('#keep-mail-note'); const prev = mailState[token];
    note.hidden = !(prev && prev.ok); if (prev && prev.ok) note.textContent = `📩 We've emailed your passport to ${prev.to}.`;
    // automatic passport emails are off (one general email with thirstynalia.com/passport goes out instead)
  };
  const renderSaved = () => {
    const list = savedList(); const box = $('#saved'); if (!box || !list.length) return;
    box.innerHTML = `<b>★ YOUR PASSPORT${list.length > 1 ? 'S' : ''} ON THIS PHONE</b>` + list.map((x) => `<div class="row"><span>${esc(x.name || 'Passport')}<small>${esc(x.code || '')}</small></span><a href="/passport?claim=${encodeURIComponent(x.token)}">OPEN</a></div>`).join('');
    box.hidden = false;
  };

  // ---------- download (share sheet on phones, PNG on desktop, press-and-hold fallback) ----------
  const prep = async () => { try { state.blob = await new Promise((r) => $('#pp').toBlob(r, 'image/png')); } catch (e) { state.blob = null; } return state.blob; };
  const save = async () => {
    const blob = state.blob || await prep(); if (!blob) return;
    const fname = `thirsty-passport-${(state.ticket.entry_code || 'tn26').replace(/[^a-z0-9-]/gi, '')}.png`;
    const file = new File([blob], fname, { type: 'image/png' }); const url = URL.createObjectURL(blob);
    $('#save-img').src = url;
    if (window.matchMedia('(pointer: coarse)').matches && navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'My Thirsty Passport', text: 'My Thirsty Passport · THIRSTYNALIA Lagos 2026 · IG @thirstynalia · X @thirstyclub999' }); haptic([20, 40, 20]); return show('save'); }
      catch (e) { if (e && e.name === 'AbortError') return show('save'); }
    }
    const a = document.createElement('a'); a.href = url; a.download = fname; document.body.appendChild(a); a.click(); a.remove();
    haptic([20, 40, 20]); show('save');
  };
  $('#dl').addEventListener('click', save); $('#dl-again').addEventListener('click', save);

  // deep link: /passport?email=...&ref=...
  const qs = new URLSearchParams(location.search);
  if (!qs.get('claim') && !(qs.get('email') && qs.get('ref'))) renderSaved();
  if (qs.get('email')) $('#f-email').value = qs.get('email');
  if (qs.get('ref')) $('#f-ref').value = qs.get('ref');
  if (qs.get('email') && qs.get('ref')) setTimeout(() => $('[data-step="find"]').requestSubmit(), 300);
  if (qs.get('claim')) (async () => {
    state.token = qs.get('claim');
    const r = await sb.rpc('ticket_by_token', { p_token: state.token });
    if (r.error || !r.data.found) { state.token = ''; return err('find', 'That passport link is not valid any more. Ask the person who bought your ticket for a new link, or enter the email and Order ID below.'); }
    state.tickets = [r.data.ticket]; openTicket(r.data.ticket);
  })();
})();
