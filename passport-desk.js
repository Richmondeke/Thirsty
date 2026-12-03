/* THIRSTY PASSPORT DESK
 * One RSVP flow for everyone:
 *   returning member  -> email/Thirsty ID -> email code -> passport with past stamps -> one-tap stamp for Lagos 2026
 *   new person        -> make passport (photo + details) -> email code -> passport created + stamped
 * Activates only when the database has the Passport Desk SQL (passport_desk_version RPC);
 * otherwise the simple RSVP form in main.js stays in charge.
 */
document.addEventListener('DOMContentLoaded', () => {
  const sb = window.tnSupabase;
  const dlg = document.getElementById('desk-modal');
  if (!sb || !dlg) return;

  const $ = (sel, root = dlg) => root.querySelector(sel);
  const haptic = (p) => window.tnHaptic && window.tnHaptic(p);
  // While the desk is open, messages show inside it (a page-level card would sit behind the dialog)
  const notify = (t, m, type) => {
    if (dlg.open) { const el = dlg.querySelector('.desk-flash'); if (el) { el.innerHTML = `<b>${t}</b> ${m}`; el.hidden = false; clearTimeout(el._t); el._t = setTimeout(() => { el.hidden = true; }, 6000); } return; }
    window.showCustomNotify && window.showCustomNotify(t, m, type);
  };
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const ID_RE = /^t(c)?999-?[a-z0-9]{2,30}$/i;

  // After RSVP closes the desk is passport-only: look up, view and download. No RSVPs.
  const ticketsMode = () => typeof window.tnIsRsvpOpen === 'function' && !window.tnIsRsvpOpen();
  const state = { mode: null, email: '', ident: '', via: '', hint: '', photoBlob: null, photoImg: null, newDetails: null, passport: null, resendAt: 0 };

  // ---------- step navigation ----------
  const steps = Array.from(dlg.querySelectorAll('.desk-step'));
  const progressFor = { save: 3, lookup: 1, quick: 2, 'confirm-email': 2, new: 2, code: 2, notice: 2, passport: 3, done: 3 };
  const show = (name) => {
    steps.forEach((s) => { s.hidden = s.dataset.step !== name; });
    dlg.querySelectorAll('.desk-progress span').forEach((sp) => sp.classList.toggle('on', +sp.dataset.p <= (progressFor[name] || 1)));
    dlg.querySelectorAll('.desk-error').forEach((e) => { e.textContent = ''; });
    const step = steps.find((s) => s.dataset.step === name);
    step?.classList.remove('desk-in'); void step?.offsetWidth; step?.classList.add('desk-in');
    const first = step?.querySelector('input:not([type=file]):not([hidden])');
    if (first && window.matchMedia('(hover: hover)').matches) setTimeout(() => first.focus(), 60);
  };
  const err = (stepName, msg) => {
    const e = steps.find((s) => s.dataset.step === stepName)?.querySelector('.desk-error');
    if (e) e.textContent = msg; haptic([90, 50, 90]);
  };
  const busy = (btn, on, label) => {
    if (!btn) return;
    if (on) { btn.dataset.label = btn.textContent; btn.textContent = label || 'ONE MOMENT...'; btn.disabled = true; }
    else { btn.textContent = btn.dataset.label || btn.textContent; btn.disabled = false; }
  };
  const open = () => { if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', ''); };
  const close = () => { if (typeof dlg.close === 'function') dlg.close(); else dlg.removeAttribute('open'); };
  $('#desk-close').addEventListener('click', close);
  dlg.addEventListener('click', (e) => { if (e.target === dlg) close(); });
  dlg.querySelectorAll('[data-back]').forEach((b) => b.addEventListener('click', () => show('lookup')));

  // ---------- passport rendering ----------
  const loadImg = (src) => new Promise((res) => { if (!src) return res(null); const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
  const render = () => {
    const p = state.passport; if (!p) return;
    const prof = p.profile || {}; const soc = prof.socials || {};
    const data = {
      name: prof.username || 'THIRSTYZOID', place: soc.place_of_thirst || 'LAGOS', gender: soc.gender || '',
      signature: soc.signature && soc.signature !== 'Thirstyzoid' ? soc.signature : (prof.username || ''),
      id: prof.thirstyclub_id || 'T999-XXXX', photo: state.photoImg, stamps: p.stamps || [], issued: prof.created_at ? new Date(prof.created_at) : new Date()
    };
    window.tnPassportData = data; // the main passport section mirrors the member's passport too
    window.tnDrawPassport && window.tnDrawPassport(document.getElementById('desk-passport-canvas'), data);
  };
  window.addEventListener('tn-passport-assets', render);

  const showPassport = async (justStamped = false) => {
    const { data, error } = await sb.rpc('my_passport');
    if (error || !data?.ok) { err('lookup', 'Could not load your passport. Please try again.'); show('lookup'); return; }
    state.passport = data;
    state.photoImg = state.photoImg || await loadImg(data.profile?.avatar_url);
    render();
    const prof = data.profile || {}; const n = (data.stamps || []).length; const first = (prof.username || '').split(' ')[0];
    const lead = $('.desk-passport-lead');
    if (data.stamped_current) {
      lead.innerHTML = justStamped
        ? `<b>You're in, ${first}!</b> THIRSTYNALIA Lagos 2026 is stamped on your passport. Download it and post it.`
        : `<b>Welcome back, ${first}.</b> You're already stamped in for THIRSTYNALIA Lagos 2026. ${n} stamp${n === 1 ? '' : 's'} and counting.`;
      $('.desk-stamp-form').hidden = true;
    } else {
      lead.innerHTML = n
        ? `<b>Welcome back, ${first}.</b> Here's your passport with ${n} past stamp${n === 1 ? '' : 's'}. Tap below to get stamped in for Lagos 2026; that's your RSVP.`
        : `<b>Welcome, ${first}.</b> Tap below to get your first stamp; that's your RSVP for Lagos 2026.`;
      $('.desk-stamp-form').hidden = false;
    }
    show('passport');
    if (justStamped) {
      const fl = $('.desk-stamp-flash'); fl.classList.remove('go'); void fl.offsetWidth; fl.classList.add('go');
      haptic([30, 60, 30, 60, 120]);
    }
  };

  // ---------- Mailchimp (fire-and-forget; never blocks an RSVP) ----------
  const toMailchimp = (payload) => {
    try {
      fetch('/api/mailchimp-subscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), keepalive: true }).catch(() => {});
    } catch (e) { /* ignore */ }
  };

  // ---------- No-code passport card (member_card RPC) ----------
  const CURRENT = { slug: 'thirstynalia-2026', name: 'THIRSTYNALIA LAGOS 2026', starts_on: '2026-12-23', city: 'LAGOS', stamp_color: '#d80911', status: 'RSVP' };
  const renderData = (d) => {
    window.tnPassportData = d;
    window.tnDrawPassport && window.tnDrawPassport(document.getElementById('desk-passport-canvas'), d);
    state.passportBlob = null; setTimeout(() => { prepareBlob && prepareBlob(); }, 250);
  };
  const confirmBox = (on, title) => {
    const box = $('.desk-confirm'); if (!box) return; box.hidden = !on;
    if (on) { $('.desk-confirm-title').textContent = title; box.classList.remove('go'); void box.offsetWidth; box.classList.add('go'); }
  };
  const showCard = async (justStamped = false, keepStep = false) => {
    const c = state.card; state.cardMode = true;
    if (!state.photoImg && c.photo) { state.photoImg = await loadImg(c.photo); }
    renderData({ name: c.username, place: c.place || 'LAGOS', gender: c.gender || '', signature: c.username, id: c.thirsty_id || 'T999-XXXX',
      photo: state.photoImg, stamps: c.stamps || [], issued: c.joined ? new Date(c.joined) : new Date() });
    $('.desk-photo-change').hidden = false;
    if (keepStep) return;
    const first = (c.username || '').split(' ')[0]; const past = (c.stamps || []).filter((x) => x.slug !== 'thirstynalia-2026');
    const pastTxt = past.length ? `You've been to <b>${past.map((x) => x.name).join('</b> and <b>')}</b>.` : '';
    const lead = $('.desk-passport-lead');
    if (ticketsMode()) {
      confirmBox(false); $('.desk-stamp-form').hidden = true; $('.desk-photo-change').hidden = true; $('#desk-tickets').hidden = false;
      lead.innerHTML = `<b>Here's your Thirsty Passport, ${first}.</b> ${pastTxt} Download it, post it and ${SOCIALS}. Got your THIRSTYNALIA Lagos 2026 ticket yet?`;
      $('#desk-member-area').hidden = true; $('#desk-signout').hidden = true;
      return show('passport');
    }
    $('#desk-tickets').hidden = true;
    if (c.stamped_current) {
      confirmBox(true, justStamped ? "YOU'RE RSVP'D" : "YOU'RE ALREADY RSVP'D");
      lead.innerHTML = justStamped
        ? `<b>Welcome back, ${first}!</b> We found your Thirsty Passport and RSVP'd you for this year's THIRSTYNALIA. Nothing else to do. ${pastTxt} Your passport has the new stamp; download it and tag @thirstynalia.`
        : `<b>Welcome back, ${first}!</b> You're already on the list for this year's THIRSTYNALIA, so there's nothing else to do. ${pastTxt} See you on the 23rd!`;
      $('.desk-stamp-form').hidden = true;
    } else {
      confirmBox(false);
      lead.innerHTML = `<b>Welcome back, ${first}!</b> ${pastTxt} Add your WhatsApp number to RSVP for <b>THIRSTYNALIA Lagos 2026</b>.`;
      $('.desk-stamp-form').hidden = false;
    }
    $('#desk-member-area').hidden = true; $('#desk-signout').hidden = true;
    show('passport');
    if (justStamped) { const fl = $('.desk-stamp-flash'); fl.classList.remove('go'); void fl.offsetWidth; fl.classList.add('go'); haptic([30, 60, 30, 60, 120]); }
  };

  // Returning members are RSVP'd as soon as we find their passport
  const SOCIALS = 'tag <b>@thirstynalia</b> on Instagram and <b>@thirstyclub999</b> on X';
  const EVENT_LINE = 'THIRSTYNALIA Lagos 2026 · Wednesday 23 December · La Madisson Event Center, Lekki';
  const autoRsvp = async (btn) => {
    const c = state.card;
    if (c.stamped_current) return showCard(false);
    let email = state.email;
    if (!email) {
      await showCard(false, true); show('passport');
      email = await notice(`We found your passport, <b>${(c.username || '').split(' ')[0]}</b>. Enter the email on it to confirm your RSVP.`, { field: 'Email on your passport', ok: 'CONFIRM MY RSVP', onOk: async (v) => {
        if (!EMAIL_RE.test(v)) { err('notice', 'Enter a valid email.'); return false; }
        const chk = await sb.rpc('member_card', { p_identifier: v });
        if (!chk.data?.found || chk.data.thirsty_id !== c.thirsty_id) { err('notice', "That email doesn't match this passport."); return false; }
        return true;
      } });
      email = email.toLowerCase(); state.email = email;
    }
    busy(btn, true, 'RSVPING YOU...');
    const ok = await saveRsvp({ full_name: (c.username || email.split('@')[0]).slice(0, 80), email, phone: 'not given', city: c.place || null, source: 'member' });
    busy(btn, false);
    if (!ok) { err('lookup', 'Could not RSVP you right now. Please try again in a moment.'); return show('lookup'); }
    toMailchimp({ email, username: c.username, thirstyclub_id: c.thirsty_id, place_of_thirst: c.place, gender: c.gender, kind: 'member' });
    const fresh = await sb.rpc('member_card', { p_identifier: email });
    if (fresh.data?.found) state.card = fresh.data;
    if (!state.card.stamped_current) { state.card.stamped_current = true; state.card.stamps = [...(state.card.stamps || []), CURRENT]; }
    state.justRsvpd = true;
    return showCard(true);
  };

  // ---------- 1. lookup ----------
  $('[data-step="lookup"]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.submitter || $('[data-step="lookup"] .desk-btn');
    const ident = $('#desk-ident').value.trim();
    if (!EMAIL_RE.test(ident) && !ID_RE.test(ident)) return err('lookup', 'Enter a valid email, or your Thirsty ID (e.g. T999-1234).');
    busy(btn, true, 'CHECKING...');
    if (ticketsMode()) return findPassportOnly(ident, btn);
    const card = await sb.rpc('member_card', { p_identifier: ident });
    if (!card.error && card.data) {
      busy(btn, false);
      if (card.data.found) {
        state.card = card.data; state.ident = ident; state.mode = 'returning'; state.photoImg = null; state.photoBlob = null; state.photoUrl = null;
        state.email = EMAIL_RE.test(ident) ? ident.toLowerCase() : '';
        return autoRsvp(btn);
      }
      if (card.data.via === 'id') return err('lookup', "We couldn't find that Thirsty ID. Check it, or use your email instead.");
      state.mode = 'new'; $('#desk-email').value = ident.toLowerCase(); return show('new');
    }
    const { data, error } = await sb.rpc('passport_lookup', { p_identifier: ident });
    busy(btn, false);
    if (error) return err('lookup', 'Could not check right now. Please try again in a moment.');
    if (data.found) {
      state.mode = 'returning'; state.hint = data.hint || ''; state.ident = ident; state.via = data.via;
      state.email = data.via === 'email' ? ident.toLowerCase() : '';
      $('.desk-hint', $('[data-step="quick"]')).textContent = state.hint ? `(${state.hint})` : '';
      return show('quick');
    }
    if (data.via === 'id') return err('lookup', "We couldn't find that Thirsty ID. Check it, or use your email instead.");
    state.mode = 'new';
    $('#desk-email').value = ident.toLowerCase();
    show('new');
  });

  // ---------- passport-only lookup (RSVP closed) ----------
  const TICKETS_URL = 'https://tix.africa/discover/thirstynalia-2026';
  const findPassportOnly = async (ident, btn) => {
    state.photoImg = null; state.photoBlob = null; state.photoUrl = null;
    const card = await sb.rpc('member_card', { p_identifier: ident });
    if (!card.error && card.data?.found) {
      busy(btn, false); state.card = card.data; state.ident = ident; state.mode = 'returning';
      state.email = EMAIL_RE.test(ident) ? ident.toLowerCase() : '';
      return showCard(false);
    }
    if (EMAIL_RE.test(ident)) {
      const g = await sb.rpc('rsvp_card', { p_email: ident });
      busy(btn, false);
      if (!g.error && g.data?.found) {
        const d = g.data; const name = d.name || ident.split('@')[0];
        state.card = null; state.cardMode = true;
        state.photoImg = d.photo ? await loadImg(d.photo) : null;
        renderData({ name, place: (d.city || 'LAGOS').toUpperCase(), gender: '', signature: name, id: 'T999-NEW', photo: state.photoImg, stamps: [CURRENT], issued: d.created ? new Date(d.created) : new Date() });
        confirmBox(false); $('.desk-stamp-form').hidden = true; $('.desk-photo-change').hidden = true; $('#desk-tickets').hidden = false;
        $('#desk-member-area').hidden = true; $('#desk-signout').hidden = true;
        $('.desk-passport-lead').innerHTML = `<b>Here's your Thirsty Passport, ${name.split(' ')[0]}.</b> Download it, post it and ${SOCIALS}. Got your THIRSTYNALIA Lagos 2026 ticket yet?`;
        return show('passport');
      }
    } else busy(btn, false);
    await notice(`We couldn't find a Thirsty Passport for <b>${ident.replace(/[<>&"]/g, '')}</b>. RSVP has closed and THIRSTYNALIA Lagos 2026 tickets are on sale now.`, { ok: '★ GET TICKETS ★' });
    const w = window.open(TICKETS_URL, '_blank'); if (w) { try { w.opener = null; } catch (e) {} } else location.href = TICKETS_URL;
    show('lookup');
  };

  // ---------- custom in-desk notices (no browser pop-ups) ----------
  const notice = (html, { field = null, ok = 'OK', onOk = null } = {}) => new Promise((resolve) => {
    $('.desk-notice-lead').innerHTML = html;
    const wrap = $('.desk-notice-field'); const inp = $('#desk-notice-input');
    wrap.hidden = !field; inp.value = '';
    if (field) { $('label', wrap).textContent = field; }
    const btn = $('#desk-notice-ok'); btn.textContent = ok;
    btn.onclick = async () => {
      const v = inp.value.trim();
      if (field && v.length < 5) { err('notice', `Enter your ${field.toLowerCase()}.`); return; }
      if (onOk) { const keep = await onOk(v); if (keep === false) return; }
      resolve(v);
    };
    show('notice');
  });
  const done = (html) => { $('.desk-done-lead').innerHTML = html; show('done'); haptic([30, 60, 30, 60, 120]); };
  $('#desk-done-close').addEventListener('click', close);

  // Save to the RSVP list (no account or code needed)
  const saveRsvp = async (row) => {
    const { error } = await sb.from('rsvps').insert({ event: 'THIRSTYNALIA 2026', ...row });
    state.rsvpDuplicate = !!error && error.code === '23505';
    return !error || error.code === '23505';
  };

  // ---------- 2q. returning member quick RSVP ----------
  $('[data-step="quick"]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('#desk-quick-name').value.trim(); const phone = $('#desk-quick-phone').value.trim();
    if (!name || phone.length < 5) return err('quick', 'Add your name and phone / WhatsApp number.');
    let email = state.email;
    if (!email) {
      // Thirsty ID lookup: need the email on the passport to file the RSVP
      email = await notice(`To file your RSVP, enter the email on your passport ${state.hint ? `(${state.hint})` : ''}.`, { field: 'Email on your passport', ok: 'CONTINUE', onOk: (v) => {
        if (!EMAIL_RE.test(v)) { err('notice', 'Enter a valid email.'); return false; }
        if (state.hint) { const [hl, hd] = state.hint.split('@'); const [el, ed] = v.toLowerCase().split('@');
          if (ed !== hd || !el.startsWith(hl.replace(/•/g, '').slice(0, 2))) { err('notice', `That doesn't match the email on this passport (${state.hint}).`); return false; } }
        return true;
      } });
      email = email.toLowerCase(); state.email = email;
    }
    const btn = e.submitter || $('[data-step="quick"] .desk-btn');
    busy(btn, true, 'SAVING...');
    const ok = await saveRsvp({ full_name: name.slice(0, 80), email, phone: phone.slice(0, 25), source: 'member' });
    busy(btn, false);
    if (!ok) return err('quick', 'Could not save your RSVP. Please try again in a moment.');
    done(`<b>You're on the list, ${name.split(' ')[0]}!</b> Your THIRSTYNALIA Lagos 2026 stamp goes on your Thirsty Passport. Want to see it now? We'll email you a code.`);
  });
  dlg.querySelectorAll('[data-want-passport]').forEach((b) => b.addEventListener('click', async () => {
    if (!state.email) {
      $('.desk-hint', $('[data-step="confirm-email"]')).textContent = state.hint ? `(${state.hint})` : '';
      $('#desk-email-confirm').value = '';
      return show('confirm-email');
    }
    sendCode(b, steps.find((s) => !s.hidden)?.dataset.step || 'quick');
  }));

  // ---------- 2a. confirm email for ID lookups ----------
  $('[data-step="confirm-email"]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('#desk-email-confirm').value.trim().toLowerCase();
    if (!EMAIL_RE.test(email)) return err('confirm-email', 'Enter a valid email.');
    // light client check against the hint (first 2 letters + domain)
    if (state.hint) {
      const [hl, hd] = state.hint.split('@');
      const [el, ed] = email.split('@');
      if (ed !== hd || !el.startsWith(hl.replace(/•/g, '').slice(0, 2))) return err('confirm-email', `That doesn't match the email on this passport (${state.hint}).`);
    }
    state.email = email;
    sendCode(e.submitter, 'confirm-email');
  });

  // ---------- 2b. new passport ----------
  const processPhoto = async (f, stepName) => {
    if (!f) return false;
    if (!/^image\//.test(f.type) || f.size > 12 * 1024 * 1024) { err(stepName, 'Please choose an image under 12MB.'); return false; }
    const img = await loadImg(URL.createObjectURL(f)); if (!img) { err(stepName, "Couldn't read that image. Try another."); return false; }
    const size = Math.min(img.width, img.height); const out = Math.min(720, size);
    const c = document.createElement('canvas'); c.width = out; c.height = Math.round(out * 1.25);
    const sh = Math.min(img.height, size * 1.25); const sx = (img.width - size) / 2; const sy = Math.max(0, (img.height - sh) / 4);
    c.getContext('2d').drawImage(img, sx, sy, size, sh, 0, 0, c.width, c.height);
    state.photoBlob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.86));
    state.photoImg = await loadImg(c.toDataURL('image/jpeg', 0.86));
    state.photoUrl = null; haptic(20);
    return true;
  };
  // Upload to Storage (rsvp/ folder) and return the public URL; null if it fails (RSVP still goes through)
  const uploadPhoto = async () => {
    if (!state.photoBlob) return null;
    if (state.photoUrl) return state.photoUrl;
    const id = (crypto.randomUUID && crypto.randomUUID()) || String(Date.now()) + Math.random().toString(16).slice(2);
    const path = `rsvp/${id}.jpg`;
    const up = await sb.storage.from('passports').upload(path, state.photoBlob, { contentType: 'image/jpeg', upsert: false });
    if (up.error) { console.warn('photo upload failed', up.error); return null; }
    state.photoUrl = sb.storage.from('passports').getPublicUrl(path).data.publicUrl;
    return state.photoUrl;
  };
  const changeInput = $('#desk-photo-change-input');
  changeInput.addEventListener('change', async () => {
    if (!(await processPhoto(changeInput.files && changeInput.files[0], 'passport'))) return;
    if (state.card) { showCard(false, true); }
  });

  const photoInput = $('#desk-photo-input');
  photoInput.addEventListener('change', async () => {
    const f = photoInput.files && photoInput.files[0]; if (!f) return;
    if (!(await processPhoto(f, 'new'))) return;
    const prev = $('.desk-photo-img'); prev.src = state.photoImg.src; prev.hidden = false; $('.desk-photo-cta').hidden = true;
  });

  $('[data-step="new"]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const d = {
      name: $('#desk-name').value.trim(), email: $('#desk-email').value.trim().toLowerCase(), phone: $('#desk-phone').value.trim(),
      city: $('#desk-city').value.trim().toUpperCase() || 'LAGOS', ig: $('#desk-ig').value.trim().replace(/^@/, ''), gender: ($('#desk-gender').value || 'M').toUpperCase()
    };
    if (!d.name || !EMAIL_RE.test(d.email) || d.phone.length < 5) return err('new', 'Add your name, a valid email and your phone number.');
    // someone may type an email that already has a passport
    const { data: chk } = await sb.rpc('passport_lookup', { p_identifier: d.email });
    if (chk && chk.found) { state.mode = 'returning'; state.email = d.email; state.hint = chk.hint; notify('PASSPORT FOUND', 'That email already has a Thirsty Passport, so we\'ll sign you in instead of making a duplicate.', 'warning'); }
    else { state.mode = 'new'; state.email = d.email; }
    state.newDetails = d;
    if (state.mode === 'returning') {
      const card = await sb.rpc('member_card', { p_identifier: d.email });
      if (!card.error && card.data?.found) { state.card = card.data; state.ident = d.email; return showCard(false); }
    }
    const btn = e.submitter || $('[data-step="new"] .desk-btn');
    busy(btn, true, 'MAKING YOUR PASSPORT...');
    const photoUrl = await uploadPhoto();
    const ok = await saveRsvp({ full_name: d.name.slice(0, 80), email: d.email, phone: d.phone.slice(0, 25), instagram: d.ig || null, city: d.city || null, source: 'new', photo_url: photoUrl });
    busy(btn, false);
    if (!ok) return err('new', 'Could not save your RSVP. Please try again in a moment.');
    toMailchimp({ email: d.email, username: d.name, place_of_thirst: d.city, gender: d.gender, phone: d.phone, kind: 'new' });
    state.cardMode = true;
    renderData({ name: d.name, place: d.city, gender: d.gender, signature: d.name, id: 'T999-NEW', photo: state.photoImg, stamps: [CURRENT], issued: new Date() });
    const again = state.rsvpDuplicate;
    confirmBox(true, again ? "YOU'RE ALREADY RSVP'D" : "YOU'RE RSVP'D");
    $('.desk-passport-lead').innerHTML = again
      ? `<b>Welcome back, ${d.name.split(' ')[0]}!</b> This email is already on the list for THIRSTYNALIA Lagos 2026, so there's nothing else to do. Here's your passport again. Download it and tag @thirstynalia.`
      : `<b>Welcome to the Thirsty Universe, ${d.name.split(' ')[0]}!</b> Your Thirsty Passport is ready with your first stamp. Download it, tag @thirstynalia, and watch your email for updates.`;
    $('.desk-stamp-form').hidden = true; $('#desk-member-area').hidden = true; $('#desk-signout').hidden = true; $('.desk-photo-change').hidden = true;
    show('passport');
    const fl = $('.desk-stamp-flash'); fl.classList.remove('go'); void fl.offsetWidth; fl.classList.add('go'); haptic([30, 60, 30, 60, 120]);
  });

  // ---------- 3. code ----------
  const resendBtn = $('[data-resend]');
  let resendTimer = null;
  const armResend = () => {
    resendBtn.disabled = true; clearInterval(resendTimer);
    resendTimer = setInterval(() => {
      const left = Math.ceil((state.resendAt - Date.now()) / 1000);
      if (left <= 0) { clearInterval(resendTimer); resendBtn.disabled = false; resendBtn.textContent = 'Resend code'; }
      else resendBtn.textContent = `Resend code in ${left}s`;
    }, 500);
  };
  async function sendCode(btn, fromStep) {
    busy(btn, true, 'SENDING CODE...');
    const isNew = state.mode === 'new';
    const d = state.newDetails || {};
    const { error } = await sb.auth.signInWithOtp({
      email: state.email,
      options: {
        shouldCreateUser: isNew,
        emailRedirectTo: `${location.origin}/?desk=1`,
        data: isNew ? { username: d.name, place_of_thirst: d.city, instagram: d.ig, gender: d.gender || 'F', signature: d.name } : undefined
      }
    });
    busy(btn, false);
    if (error && /rate|limit|security purposes|sending|smtp|email/i.test(error.message) && !/invalid/i.test(error.message)) {
      // Email sending is throttled: never lose the RSVP — save it to the list and finish
      return fallbackRsvp(fromStep);
    }
    if (error) {
      const m = /rate|limit|security purposes/i.test(error.message) ? 'Too many codes requested. Wait a minute and try again.'
        : /not allowed|signups/i.test(error.message) ? 'New passports are paused right now. Please try again shortly.'
        : 'Could not send the code. Check the email and try again.';
      return err(fromStep, m);
    }
    $('.desk-sent-to').textContent = state.email;
    $('#desk-code').value = '';
    state.resendAt = Date.now() + 45000; armResend();
    show('code');
    haptic(15);
  }
  async function fallbackRsvp(fromStep) {
    const d = state.newDetails || {};
    if (state.mode === 'returning' && !d.phone) {
      // they already RSVP'd (or can) via the no-code path; just explain
      return notice('<b>Codes are busy right now.</b> Your RSVP doesn\'t need one. Go back and tap <b>RSVP me</b>, then check back later to see your full passport.', { ok: 'GOT IT', onOk: () => { show(state.ident ? 'quick' : 'lookup'); return false; } });
    }
    const ok = await saveRsvp({ full_name: (d.name || state.email.split('@')[0]).slice(0, 80), email: state.email, phone: (d.phone || 'n/a').slice(0, 25),
      instagram: d.ig || null, city: d.city || null, source: 'desk-fallback' });
    if (!ok) return err(fromStep, 'Could not save your RSVP. Please try again in a moment.');
    done(`<b>You're on the list${d.name ? ', ' + d.name.split(' ')[0] : ''}!</b> Codes are busy right now, so we've saved your RSVP for THIRSTYNALIA Lagos 2026. We'll email you to finish your Thirsty Passport.`);
  }
  resendBtn.addEventListener('click', () => sendCode(resendBtn, 'code'));
  $('#desk-code').addEventListener('input', (e) => {
    e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6);
    if (e.target.value.length === 6) $('[data-step="code"]').requestSubmit();
  });

  $('[data-step="code"]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const token = $('#desk-code').value.trim();
    if (token.length !== 6) return err('code', 'Enter the 6-digit code from your email.');
    const btn = $('[data-step="code"] .desk-btn');
    busy(btn, true, 'VERIFYING...');
    let { error } = await sb.auth.verifyOtp({ email: state.email, token, type: 'email' });
    if (error) ({ error } = await sb.auth.verifyOtp({ email: state.email, token, type: 'signup' }));
    if (error) { busy(btn, false); return err('code', 'That code is wrong or has expired. Check it or resend.'); }
    await afterSignIn(btn);
    busy(btn, false);
  });

  // ---------- signed in: finish new passports, then show ----------
  async function afterSignIn(btn) {
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return err('code', 'Sign-in did not complete. Please try again.');
    const d = state.newDetails;
    if (d) {
      let avatarUrl = null;
      if (state.photoBlob) {
        busy(btn, true, 'SAVING PHOTO...');
        const path = `${user.id}/passport-${Date.now()}.jpg`;
        const up = await sb.storage.from('passports').upload(path, state.photoBlob, { contentType: 'image/jpeg', upsert: true });
        if (!up.error) avatarUrl = sb.storage.from('passports').getPublicUrl(path).data.publicUrl;
      }
      busy(btn, true, 'MAKING YOUR PASSPORT...');
      await sb.rpc('update_my_passport', { p_username: d.name, p_place: d.city, p_gender: d.gender || null, p_signature: d.name, p_instagram: d.ig || null, p_avatar_url: avatarUrl });
      const st = await sb.rpc('stamp_me_in', { p_phone: d.phone, p_city: d.city, p_instagram: d.ig || null });
      state.newDetails = null;
      return showPassport(!st.error);
    }
    return showPassport(false);
  }

  // ---------- 4. stamp + actions ----------
  $('#desk-stamp-btn').addEventListener('click', async (e) => {
    const phone = $('#desk-stamp-phone').value.trim();
    if (phone.length < 5) return err('passport', 'Add your phone / WhatsApp number so we can send event updates.');
    if (state.cardMode) {
      const btn = e.currentTarget;
      let email = state.email;
      if (!email) {
        email = await notice('Enter the email on your passport so we can confirm your RSVP.', { field: 'Email on your passport', ok: 'CONTINUE', onOk: async (v) => {
          if (!EMAIL_RE.test(v)) { err('notice', 'Enter a valid email.'); return false; }
          const chk = await sb.rpc('member_card', { p_identifier: v });
          if (!chk.data?.found || chk.data.thirsty_id !== state.card.thirsty_id) { err('notice', "That email doesn't match this passport."); return false; }
          return true;
        } });
        email = email.toLowerCase(); state.email = email;
      }
      busy(btn, true, 'STAMPING...');
      const photoUrl = await uploadPhoto();
      const ok = await saveRsvp({ full_name: (state.card.username || email.split('@')[0]).slice(0, 80), email, phone: phone.slice(0, 25), city: state.card.place || null, source: 'member', photo_url: photoUrl });
      if (!ok) { busy(btn, false); return err('passport', 'Could not save your RSVP. Please try again in a moment.'); }
      toMailchimp({ email, username: state.card.username, thirstyclub_id: state.card.thirsty_id, place_of_thirst: state.card.place, gender: state.card.gender, phone, kind: 'member' });
      const fresh = await sb.rpc('member_card', { p_identifier: email });
      busy(btn, false);
      if (fresh.data?.found) state.card = fresh.data;
      if (!state.card.stamped_current) { state.card.stamped_current = true; state.card.stamps = [...(state.card.stamps || []), CURRENT]; }
      return showCard(true);
    }
    busy(e.currentTarget, true, 'STAMPING...');
    const { data, error } = await sb.rpc('stamp_me_in', { p_phone: phone, p_city: null, p_instagram: null });
    busy(e.currentTarget, false);
    if (error || !data?.ok) return err('passport', 'Could not stamp your passport. Please try again.');
    showPassport(true);
  });
  // ---------- Save passport (works inside the desk dialog, on phones and in in-app browsers) ----------
  const passportName = () => `thirsty-passport-${(state.card?.thirsty_id || state.passport?.profile?.thirstyclub_id || 'thirstynalia-2026').replace(/[^a-z0-9-]/gi, '')}.png`;
  const canvasBlob = () => new Promise((resolve) => {
    const c = document.getElementById('desk-passport-canvas');
    try { c.toBlob((b) => resolve(b), 'image/png'); } catch (e) { console.warn('canvas export blocked', e); resolve(null); }
  });
  const prepareBlob = async () => { state.passportBlob = await canvasBlob(); return state.passportBlob; };
  const savePassport = async () => {
    const blob = state.passportBlob || await prepareBlob();
    if (!blob) return err('passport', 'Could not create the image. Please try again.');
    const name = passportName();
    const file = new File([blob], name, { type: 'image/png' });
    const url = URL.createObjectURL(blob);
    $('.desk-save-img').src = url;
    // Phones: native share sheet ("Save Image" / "Save to Photos")
    const touch = window.matchMedia('(pointer: coarse)').matches;
    if (touch && navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'My Thirsty Passport', text: 'My Thirsty Passport · THIRSTYNALIA Lagos 2026 · IG @thirstynalia · X @thirstyclub999' }); haptic([20, 40, 20]); show('save'); return; }
      catch (e) { if (e && e.name === 'AbortError') { show('save'); return; } }
    }
    // Desktop / fallback: real file download
    const a = document.createElement('a'); a.href = url; a.download = name; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
    haptic([20, 40, 20]);
    show('save');
  };
  $('#desk-download').addEventListener('click', savePassport);
  $('#desk-save-again').addEventListener('click', savePassport);
  $('#desk-save-back').addEventListener('click', () => show('passport'));
  $('#desk-member-area').addEventListener('click', () => { close(); window.tnOpenMemberArea && window.tnOpenMemberArea(); });
  $('#desk-signout').addEventListener('click', async () => {
    await sb.auth.signOut(); state.passport = null; state.photoImg = null; window.tnPassportData = null;
    $('#desk-ident').value = ''; show('lookup');
  });

  // ---------- activation ----------
  const openDesk = async () => {
    const { data: { session } } = await sb.auth.getSession();
    open();
    state.cardMode = false; $('#desk-member-area').hidden = false; $('#desk-signout').hidden = false; confirmBox(false);
    if (session && !ticketsMode()) { show('passport'); $('.desk-passport-lead').textContent = 'Opening your passport...'; await showPassport(false); }
    else show('lookup');
    if (ticketsMode()) {
      const ll = document.getElementById('desk-lookup-lead');
      if (ll) ll.innerHTML = '<b>Find your Thirsty Passport.</b> Enter the email (or Thirsty ID) you used. We\'ll pull up your passport and stamps so you can download it.';
      $('.desk-progress') && ($('.desk-progress').hidden = true);
    }
  };
  sb.rpc('passport_desk_version').then(({ data, error }) => {
    if (error || !data) return; // SQL not run yet: keep the simple RSVP form
    window.tnDeskEnabled = true;
    const legacy = window.openThirstynaliaAccess;
    window.openThirstynaliaAccess = () => {
      // after the RSVP window the CTA goes to payment; members still use the desk for their passport
      if (typeof window.tnIsRsvpOpen === 'function' && !window.tnIsRsvpOpen()) return legacy && legacy();
      openDesk();
    };
    const passportBtn = document.getElementById('btn-toggle-passport');
    if (passportBtn) {
      passportBtn.addEventListener('click', (e) => { e.preventDefault(); e.stopImmediatePropagation(); openDesk(); }, true);
    }
    if ((/[?&]desk=1/.test(location.search) || location.hash === '#rsvp') && (typeof window.tnIsRsvpOpen !== 'function' || window.tnIsRsvpOpen())) setTimeout(openDesk, 2300);
  });
});
