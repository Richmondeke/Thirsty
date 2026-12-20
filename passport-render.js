/* THIRSTYNALIA — realistic Thirsty Passport renderer (600x800 canvas)
 * window.tnDrawPassport(canvas, {
 *   name, place, gender, signature, id, photo (HTMLImageElement|null),
 *   stamps: [{ slug, name, short_name, starts_on, city, stamp_color, status }],
 *   issued: Date
 * })
 */
(function () {
  const W = 600, H = 800;
  const PAPER = '#efe9dc';
  const INK = '#1d2b3a';
  const emblem = new Image();
  emblem.src = 'images/ThirstyLOGO_2026.png';
  emblem.onload = () => window.dispatchEvent(new Event('tn-passport-assets'));

  // Deterministic random so a stamp always lands the same way for the same member
  const seeded = (str) => {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return ((h >>> 0) % 10000) / 10000; };
  };

  const roundRect = (ctx, x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); };

  // Security guilloche: overlapping sine bands
  const guilloche = (ctx, x, y, w, h, colorA, colorB) => {
    ctx.save();
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    ctx.lineWidth = 0.6;
    for (let k = 0; k < 18; k++) {
      ctx.strokeStyle = k % 2 ? colorA : colorB;
      ctx.beginPath();
      for (let i = 0; i <= w; i += 3) {
        const t = i / w * Math.PI * 2;
        const yy = y + h / 2 + Math.sin(t * 3 + k * 0.35) * (h * 0.32) * Math.cos(t * 0.5 + k * 0.12) + (k - 9) * 1.6;
        i === 0 ? ctx.moveTo(x + i, yy) : ctx.lineTo(x + i, yy);
      }
      ctx.stroke();
    }
    ctx.restore();
  };

  const rosette = (ctx, cx, cy, r, color) => {
    ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 0.5;
    for (let k = 0; k < 36; k++) {
      ctx.beginPath();
      ctx.ellipse(cx, cy, r, r * 0.38, (k / 36) * Math.PI, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  };

  const microtextBorder = (ctx, x, y, w, h, text, color) => {
    ctx.save(); ctx.fillStyle = color; ctx.font = '600 5px Oswald, Arial Narrow, sans-serif';
    const unit = text + ' · ';
    const line = unit.repeat(Math.ceil(w / ctx.measureText(unit).width) + 1);
    ctx.fillText(line, x, y + 6);
    ctx.fillText(line, x, y + h - 2);
    ctx.save(); ctx.translate(x + 4, y + h); ctx.rotate(-Math.PI / 2); ctx.fillText(unit.repeat(Math.ceil(h / ctx.measureText(unit).width) + 1), 0, 0); ctx.restore();
    ctx.save(); ctx.translate(x + w - 4, y); ctx.rotate(Math.PI / 2); ctx.fillText(unit.repeat(Math.ceil(h / ctx.measureText(unit).width) + 1), 0, 0); ctx.restore();
    ctx.restore();
  };

  const paperGrain = (ctx, x, y, w, h, rnd) => {
    ctx.save();
    for (let i = 0; i < 900; i++) {
      ctx.fillStyle = `rgba(90,70,40,${0.02 + rnd() * 0.04})`;
      ctx.fillRect(x + rnd() * w, y + rnd() * h, 1, 1);
    }
    ctx.restore();
  };

  const textOnArc = (ctx, str, cx, cy, radius, startAngle, clockwise = true) => {
    ctx.save();
    const chars = str.split('');
    const total = chars.reduce((s, c) => s + ctx.measureText(c).width, 0);
    let a = startAngle - (clockwise ? 1 : -1) * (total / radius) / 2;
    chars.forEach((c) => {
      const cw = ctx.measureText(c).width;
      a += (clockwise ? 1 : -1) * (cw / 2) / radius;
      ctx.save();
      ctx.translate(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius);
      ctx.rotate(a + (clockwise ? Math.PI / 2 : -Math.PI / 2));
      ctx.fillText(c, -cw / 2, 0);
      ctx.restore();
      a += (clockwise ? 1 : -1) * (cw / 2) / radius;
    });
    ctx.restore();
  };

  const fmtDate = (d) => {
    const dt = d instanceof Date ? d : new Date(d + 'T12:00:00');
    if (isNaN(dt)) return '';
    return dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).toUpperCase();
  };

  // Ink stamp: circle / rectangle / oval, worn ink, status wording
  const drawStamp = (ctx, s, cx, cy, size, rnd) => {
    const color = s.stamp_color || '#d80911';
    const status = (s.status || 'RSVP').toUpperCase();
    const label = status === 'CHECKED_IN' ? 'ADMITTED' : status === 'PAID' ? 'ENTRY PAID' : status === 'VERIFY' ? 'VERIFY AT DOOR' : status === 'VIP' ? 'VIP ACCESS' : status === 'CONFIRMED' ? 'CONFIRMED' : "RSVP'D";
    const shape = s.slug === 'thirstynalia-2026' ? 'circle' : ['rect', 'oval', 'circle'][Math.floor(rnd() * 3)];
    const off = document.createElement('canvas'); off.width = size * 2.4; off.height = size * 2.4;
    const o = off.getContext('2d'); const ox = off.width / 2, oy = off.height / 2;
    o.strokeStyle = color; o.fillStyle = color; o.textAlign = 'center'; o.textBaseline = 'middle';
    if (status === 'RSVP') o.setLineDash([6, 4]);
    if (shape === 'circle') {
      o.lineWidth = 3.2; o.beginPath(); o.arc(ox, oy, size, 0, Math.PI * 2); o.stroke();
      o.setLineDash([]); o.lineWidth = 1.2; o.beginPath(); o.arc(ox, oy, size - 7, 0, Math.PI * 2); o.stroke();
      o.font = `700 ${Math.round(size * 0.165)}px Oswald, Arial Narrow, sans-serif`;
      textOnArc(o, (s.name || '').toUpperCase().slice(0, 26), ox, oy, size - 15, -Math.PI / 2, true);
      o.font = `700 ${Math.round(size * 0.17)}px Oswald, Arial Narrow, sans-serif`;
      textOnArc(o, `★ ${(s.city || 'LAGOS').toUpperCase()} ★`, ox, oy, size - 13, Math.PI / 2, false);
      o.font = `400 ${Math.round(size * 0.28)}px 'Alfa Slab One', Georgia, serif`;
      o.fillText(s.slug === 'thirstynalia-2026' ? '9TH' : s.slug === 'thirstyclub-unrlsd' ? '333' : '999', ox, oy - size * 0.14);
      o.font = `700 ${Math.round(size * 0.17)}px Oswald, Arial Narrow, sans-serif`;
      o.fillText(fmtDate(s.starts_on), ox, oy + size * 0.13);
      o.fillText(label, ox, oy + size * 0.34);
    } else {
      const w = shape === 'rect' ? size * 2.1 : size * 2.2, h = shape === 'rect' ? size * 1.25 : size * 1.4;
      o.lineWidth = 3;
      if (shape === 'rect') { o.beginPath(); o.roundRect(ox - w / 2, oy - h / 2, w, h, 8); o.stroke(); o.setLineDash([]); o.lineWidth = 1.2; o.beginPath(); o.roundRect(ox - w / 2 + 5, oy - h / 2 + 5, w - 10, h - 10, 5); o.stroke(); }
      else { o.beginPath(); o.ellipse(ox, oy, w / 2, h / 2, 0, 0, Math.PI * 2); o.stroke(); o.setLineDash([]); o.lineWidth = 1.2; o.beginPath(); o.ellipse(ox, oy, w / 2 - 6, h / 2 - 6, 0, 0, Math.PI * 2); o.stroke(); }
      o.font = `700 ${Math.round(size * 0.165)}px Oswald, Arial Narrow, sans-serif`;
      o.fillText((s.name || '').toUpperCase().slice(0, 24), ox, oy - h * 0.22);
      o.font = `400 ${Math.round(size * 0.26)}px 'Alfa Slab One', Georgia, serif`;
      o.fillText(fmtDate(s.starts_on), ox, oy + h * 0.02);
      o.font = `700 ${Math.round(size * 0.18)}px Oswald, Arial Narrow, sans-serif`;
      o.fillText(`${label} · ${(s.city || 'LAGOS').toUpperCase()}`, ox, oy + h * 0.26);
    }
    // worn ink
    o.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 260; i++) { o.globalAlpha = 0.25 + rnd() * 0.6; o.fillRect(rnd() * off.width, rnd() * off.height, 1 + rnd() * 2.2, 1 + rnd() * 2.2); }
    ctx.save();
    ctx.globalAlpha = 0.82;
    ctx.translate(cx, cy); ctx.rotate((rnd() - 0.5) * 0.7);
    ctx.globalCompositeOperation = 'multiply';
    ctx.drawImage(off, -ox, -oy);
    ctx.restore();
  };

  // ICAO 9303 check digit
  const checkDigit = (str) => {
    const w = [7, 3, 1]; let sum = 0;
    for (let i = 0; i < str.length; i++) {
      const c = str[i];
      const v = c === '<' ? 0 : /[0-9]/.test(c) ? +c : c.charCodeAt(0) - 55;
      sum += v * w[i % 3];
    }
    return String(sum % 10);
  };
  const mrzClean = (s) => (s || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Z0-9]+/g, '<');

  window.tnDrawPassport = function (canvas, data = {}) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    canvas.width = W; canvas.height = H;
    const rnd = seeded((data.id || '') + (data.name || 'thirsty'));
    const name = (data.name || 'THIRSTYZOID').trim();
    const parts = name.split(/\s+/);
    const surname = parts.length > 1 ? parts[parts.length - 1] : parts[0];
    const given = parts.length > 1 ? parts.slice(0, -1).join(' ') : '';
    const id = (data.id || 'T999-XXXX').toUpperCase();
    const issued = data.issued instanceof Date ? data.issued : new Date();
    const expiry = new Date(issued); expiry.setFullYear(expiry.getFullYear() + 9);
    const place = (data.place || 'LAGOS').toUpperCase();
    const gender = (data.gender || '—').toUpperCase().slice(0, 3);

    ctx.clearRect(0, 0, W, H);

    // ---- Cover (leather + gilt edge) ----
    const cov = ctx.createLinearGradient(0, 0, W, H);
    cov.addColorStop(0, '#6a0a12'); cov.addColorStop(1, '#3e050a');
    ctx.fillStyle = cov; roundRect(ctx, 0, 0, W, H, 26); ctx.fill();
    ctx.strokeStyle = 'rgba(222,180,90,.55)'; ctx.lineWidth = 1.5; roundRect(ctx, 7, 7, W - 14, H - 14, 21); ctx.stroke();

    const px = 20, pw = W - 40;
    const topY = 20, topH = 372, botY = 408, botH = 372;

    // ---- Top page: visas / stamps ----
    ctx.save(); roundRect(ctx, px, topY, pw, topH, 14); ctx.clip();
    ctx.fillStyle = PAPER; ctx.fillRect(px, topY, pw, topH);
    guilloche(ctx, px, topY + 20, pw, topH - 40, 'rgba(46,120,140,.16)', 'rgba(216,9,17,.10)');
    rosette(ctx, px + pw / 2, topY + topH / 2, 120, 'rgba(46,120,140,.10)');
    // single faint emblem watermark
    if (emblem.complete && emblem.naturalWidth) {
      ctx.save(); ctx.globalAlpha = 0.09; const e = 170;
      ctx.drawImage(emblem, px + pw / 2 - e / 2, topY + topH / 2 - e / 2, e, e); ctx.restore();
    }
    paperGrain(ctx, px, topY, pw, topH, rnd);
    microtextBorder(ctx, px + 6, topY + 4, pw - 12, topH - 8, 'THIRSTY UNIVERSE THIRSTYNALIA THIRSTYCLUB999', 'rgba(46,90,110,.35)');
    ctx.fillStyle = 'rgba(29,43,58,.75)'; ctx.font = '700 11px Oswald, Arial Narrow, sans-serif'; ctx.textAlign = 'left';
    ctx.fillText('VISAS · STAMPS · ENTRÉES', px + 22, topY + 28);
    ctx.textAlign = 'right'; ctx.fillText(String(3 + (data.stamps?.length || 0)).padStart(2, '0'), px + pw - 22, topY + 28);
    // stamps
    const hasQr = !!(data.entry && window.qrcode);
    const stamps = (data.stamps || []).slice(hasQr ? -4 : -6);
    const slots = hasQr ? [[0.2, 0.34], [0.43, 0.6], [0.19, 0.76], [0.44, 0.29]]
      : [[0.27, 0.36], [0.72, 0.33], [0.5, 0.62], [0.24, 0.76], [0.76, 0.74], [0.5, 0.3]];
    stamps.forEach((s, i) => {
      const [sx, sy] = slots[i % slots.length];
      const r2 = seeded(s.slug + id);
      drawStamp(ctx, s, px + pw * sx + (r2() - 0.5) * 24, topY + topH * sy + (r2() - 0.5) * 18, s.slug === 'thirstynalia-2026' ? 64 : 54, r2);
    });
    if (!stamps.length) {
      ctx.fillStyle = 'rgba(29,43,58,.35)'; ctx.textAlign = 'center'; ctx.font = '600 12px Oswald, Arial Narrow, sans-serif';
      ctx.fillText('YOUR EVENT STAMPS APPEAR HERE', px + pw / 2, topY + topH - 30);
    }
    // Entry pass QR (ticket holders): white card on the right of the visa page
    if (hasQr) {
      const qr = window.qrcode(0, 'M'); qr.addData(String(data.entry)); qr.make();
      const n = qr.getModuleCount(); const box = 150; const cell = Math.floor((box - 16) / n); const q = cell * n;
      const cx0 = px + pw - box - 26, cy0 = topY + 52;
      ctx.save();
      ctx.fillStyle = '#fff'; ctx.strokeStyle = INK; ctx.lineWidth = 2;
      roundRect(ctx, cx0, cy0, box, box + 58, 10); ctx.fill(); ctx.stroke();
      const ox = cx0 + (box - q) / 2, oy = cy0 + (box - q) / 2;
      ctx.fillStyle = '#060608';
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect(ox + c * cell, oy + r * cell, cell, cell);
      ctx.textAlign = 'center'; ctx.fillStyle = '#d80911'; ctx.font = "400 11px 'Alfa Slab One', Georgia, serif";
      ctx.fillText('ENTRY PASS', cx0 + box / 2, cy0 + box + 14);
      ctx.fillStyle = INK; ctx.font = "400 17px 'Alfa Slab One', Georgia, serif";
      ctx.fillText(String(data.entry).toUpperCase(), cx0 + box / 2, cy0 + box + 36);
      ctx.font = '700 9px Oswald, Arial Narrow, sans-serif'; ctx.fillStyle = 'rgba(29,43,58,.75)';
      ctx.fillText((data.ticketType ? String(data.ticketType).toUpperCase().slice(0, 22) + ' · ' : '') + 'ONE ENTRY', cx0 + box / 2, cy0 + box + 51);
      ctx.restore();
    }
    // official socials
    ctx.fillStyle = 'rgba(29,43,58,.78)'; ctx.textAlign = 'center'; ctx.font = '700 11px Oswald, Arial Narrow, sans-serif';
    ctx.fillText('IG @THIRSTYNALIA  ·  X @THIRSTYCLUB999', px + pw / 2, topY + topH - 13);
    ctx.restore();

    // ---- Spine / fold ----
    const fold = ctx.createLinearGradient(0, topY + topH, 0, botY);
    fold.addColorStop(0, 'rgba(0,0,0,.45)'); fold.addColorStop(0.5, 'rgba(0,0,0,.15)'); fold.addColorStop(1, 'rgba(0,0,0,.45)');
    ctx.fillStyle = fold; ctx.fillRect(px, topY + topH, pw, botY - topY - topH);

    // ---- Data page ----
    ctx.save(); roundRect(ctx, px, botY, pw, botH, 14); ctx.clip();
    ctx.fillStyle = PAPER; ctx.fillRect(px, botY, pw, botH);
    guilloche(ctx, px, botY + 40, pw, botH - 120, 'rgba(216,9,17,.09)', 'rgba(246,160,27,.12)');
    rosette(ctx, px + pw - 120, botY + 170, 95, 'rgba(216,9,17,.07)');
    paperGrain(ctx, px, botY, pw, botH, rnd);
    // header band
    const hb = ctx.createLinearGradient(px, 0, px + pw, 0);
    hb.addColorStop(0, '#d80911'); hb.addColorStop(1, '#a3060d');
    ctx.fillStyle = hb; ctx.fillRect(px, botY, pw, 34);
    ctx.fillStyle = '#f6c21b'; ctx.fillRect(px, botY + 34, pw, 3);
    ctx.fillStyle = '#f6e9d6'; ctx.font = "400 15px 'Alfa Slab One', Georgia, serif"; ctx.textAlign = 'left';
    ctx.fillText('THIRSTY UNIVERSE', px + 16, botY + 23);
    ctx.font = '700 11px Oswald, Arial Narrow, sans-serif'; ctx.textAlign = 'right';
    ctx.fillText('PASSPORT · PASSEPORT', px + pw - 16, botY + 22);
    if (emblem.complete && emblem.naturalWidth) { ctx.save(); ctx.globalAlpha = .9; ctx.drawImage(emblem, px + pw / 2 - 12, botY + 5, 24, 24); ctx.restore(); }

    // photo
    const phX = px + 18, phY = botY + 52, phW = 132, phH = 170;
    ctx.fillStyle = '#d9d2c4'; ctx.fillRect(phX, phY, phW, phH);
    const drawPhoto = (x, y, w, h, alpha, gray) => {
      if (!data.photo) return false;
      const img = data.photo; const ar = w / h; const iar = img.width / img.height;
      let sx = 0, sy = 0, sw = img.width, sh = img.height;
      if (iar > ar) { sw = img.height * ar; sx = (img.width - sw) / 2; } else { sh = img.width / ar; sy = (img.height - sh) / 4; }
      ctx.save(); ctx.globalAlpha = alpha; if (gray) ctx.filter = 'grayscale(1) contrast(1.1)';
      ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h); ctx.restore(); return true;
    };
    if (!drawPhoto(phX, phY, phW, phH, 1, false)) {
      ctx.fillStyle = '#b8b0a2'; ctx.beginPath(); ctx.arc(phX + phW / 2, phY + 62, 30, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(phX + phW / 2, phY + phH + 8, 56, 62, 0, Math.PI, 0); ctx.fill();
    }
    // hologram strip over photo corner
    ctx.save(); ctx.beginPath(); ctx.rect(phX, phY, phW, phH); ctx.clip();
    const holo = ctx.createLinearGradient(phX, phY + phH, phX + phW, phY);
    holo.addColorStop(0, 'rgba(255,0,140,0)'); holo.addColorStop(0.45, 'rgba(255,90,160,.18)'); holo.addColorStop(0.55, 'rgba(90,220,255,.2)'); holo.addColorStop(0.65, 'rgba(255,230,90,.16)'); holo.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = holo; ctx.fillRect(phX, phY, phW, phH);
    ctx.restore();
    ctx.strokeStyle = 'rgba(29,43,58,.35)'; ctx.lineWidth = 1; ctx.strokeRect(phX, phY, phW, phH);

    // fields
    const fx = phX + phW + 20, col2 = px + pw - 150;
    const field = (label, value, x, y, opts = {}) => {
      ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(29,43,58,.6)'; ctx.font = '500 8.5px Oswald, Arial Narrow, sans-serif'; ctx.fillText(label, x, y);
      ctx.fillStyle = INK; ctx.font = opts.font || '700 14px Oswald, Arial Narrow, sans-serif';
      ctx.fillText(value, x, y + (opts.dy || 16));
    };
    field('Type / Type', 'P', fx, botY + 58);
    field('Code / Code', 'THR', fx + 70, botY + 58);
    field('Passport No. / No. du passeport', id, col2, botY + 58, { font: "400 15px 'Alfa Slab One', Georgia, serif" });
    field('Surname / Nom', surname.toUpperCase().slice(0, 22), fx, botY + 96, { font: '700 17px Oswald, Arial Narrow, sans-serif', dy: 18 });
    field('Given names / Prénoms', (given || '—').toUpperCase().slice(0, 28), fx, botY + 134);
    field('Nationality / Nationalité', 'THIRSTY', fx, botY + 170);
    field('Sex / Sexe', gender, col2 + 60, botY + 170);
    field('Place of thirst / Lieu de soif', place.slice(0, 20), fx, botY + 206);
    field('Date of issue / Délivrance', fmtDate(issued), col2, botY + 134);
    field('Date of expiry / Expiration', fmtDate(expiry), col2, botY + 206);

    // ghost portrait + signature
    if (data.photo) drawPhoto(px + pw - 78, botY + 228, 50, 64, 0.22, true);
    ctx.fillStyle = 'rgba(29,43,58,.6)'; ctx.font = '500 8.5px Oswald, Arial Narrow, sans-serif'; ctx.textAlign = 'left';
    ctx.fillText("Holder's signature / Signature du titulaire", phX, botY + 240);
    ctx.fillStyle = '#16325c'; ctx.font = "italic 26px 'Brush Script MT', 'Segoe Script', 'Snell Roundhand', cursive";
    ctx.fillText((data.signature || name).slice(0, 22), phX + 4, botY + 270);
    ctx.strokeStyle = 'rgba(29,43,58,.25)'; ctx.beginPath(); ctx.moveTo(phX, botY + 276); ctx.lineTo(phX + 300, botY + 276); ctx.stroke();

    // MRZ
    ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.fillRect(px, botY + botH - 66, pw, 66);
    const docNo = id.replace(/[^A-Z0-9]/g, '').padEnd(9, '<').slice(0, 9);
    const yymmdd = (d) => d.toISOString().slice(2, 10).replace(/-/g, '');
    const line1 = ('P<THR' + mrzClean(surname) + '<<' + mrzClean(given)).padEnd(44, '<').slice(0, 44);
    const issuedS = yymmdd(issued), expS = yymmdd(expiry);
    const sexChar = /^M/.test(gender) ? 'M' : /^F/.test(gender) ? 'F' : '<';
    let line2 = docNo + checkDigit(docNo) + 'THR' + issuedS + checkDigit(issuedS) + sexChar + expS + checkDigit(expS);
    line2 = (line2 + '<'.repeat(44)).slice(0, 42);
    line2 = line2 + checkDigit(line2) + checkDigit(line2.slice(0, 10) + line2.slice(13, 20) + line2.slice(21, 43));
    ctx.fillStyle = INK; ctx.font = "700 15.5px 'OCR B', 'OCR-B', 'Courier New', monospace"; ctx.textAlign = 'left';
    const mrzX = px + 14; const spacing = (pw - 28) / 44;
    [line1, line2].forEach((ln, li) => { for (let i = 0; i < 44; i++) ctx.fillText(ln[i] || '<', mrzX + i * spacing, botY + botH - 38 + li * 24); });
    ctx.restore();

    // page edge shading
    ctx.strokeStyle = 'rgba(0,0,0,.18)'; ctx.lineWidth = 1;
    roundRect(ctx, px, topY, pw, topH, 14); ctx.stroke();
    roundRect(ctx, px, botY, pw, botH, 14); ctx.stroke();
  };
})();
