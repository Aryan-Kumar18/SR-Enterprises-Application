/* ===========================================================
   S R Enterprises — script.js
   Home menu · Invoice generator · PDF export (pdf-lib)
   =========================================================== */
(() => {
  'use strict';

  /* ---------- helpers ---------- */
  const $  = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const round2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
  const fmt = n => round2(n).toFixed(2);                                   // 21543.30 (used in the PDF)
  const fmtIN = n => round2(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtDate = iso => { if (!iso) return ''; const [y, m, d] = iso.split('-'); return `${d}.${m}.${y}`; };
  const todayISO = () => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode etc. */ } }
  };

  /* ---------- amount in words (Indian system) ---------- */
  const ONES = ['', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINE', 'TEN', 'ELEVEN', 'TWELVE', 'THIRTEEN', 'FOURTEEN', 'FIFTEEN', 'SIXTEEN', 'SEVENTEEN', 'EIGHTEEN', 'NINETEEN'];
  const TENS = ['', '', 'TWENTY', 'THIRTY', 'FORTY', 'FIFTY', 'SIXTY', 'SEVENTY', 'EIGHTY', 'NINETY'];
  const below100 = n => n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : '');
  const below1000 = n => { const h = Math.floor(n / 100), r = n % 100; return [h ? ONES[h] + ' HUNDRED' : '', r ? below100(r) : ''].filter(Boolean).join(' '); };
  function intWords(n) {
    if (n === 0) return 'ZERO';
    const out = [];
    const cr = Math.floor(n / 1e7); n %= 1e7;
    const lk = Math.floor(n / 1e5); n %= 1e5;
    const th = Math.floor(n / 1e3); n %= 1e3;
    if (cr) out.push(intWords(cr) + ' CRORE');
    if (lk) out.push(below100(lk) + ' LAKH');
    if (th) out.push(below100(th) + ' THOUSAND');
    if (n) out.push(below1000(n));
    return out.join(' ');
  }
  function amountWords(total) {
    if (!total || total <= 0) return '';
    const rupees = Math.floor(total + 1e-9);
    const paise = Math.round((total - rupees) * 100);
    const parts = [];
    if (rupees) parts.push(intWords(rupees) + ' RUPEES');
    if (paise) parts.push(intWords(paise) + ' PAISE');
    return parts.join(' AND ') + ' ONLY';
  }

  /* ---------- state ---------- */
  const COMPANY_KEY = 'sre_companies_v1';
  const DEFAULTS = [{
    id: 'rungta', locked: true,
    name: 'RUNGTA MINES LIMITED',
    address: 'CHALIYAMA STEEL PLANT\nSPONGE IRON DIVISION\nVILL : CHALIYAMA, P.O. KESHARGARIA, P.S. RAJNAGAR\nSERAIKELA-KHARSWAN, 833201',
    state: 'JHARKHAND, 20',
    gstin: '20AABCR6463N2Z7'
  }];
  const S = {
    companies: [...DEFAULTS, ...store.get(COMPANY_KEY, [])],
    bill: null, ship: null, same: false,
    items: [], editIdx: null,
    mode: 'cgst',
    wordsManual: false,
    companyEditId: null, companyTarget: null,
    lastHsn: '', lastUnit: 'NOS',
    pdfUrl: null
  };
  const findCo = id => S.companies.find(c => c.id === id);
  const saveCompanies = () => store.set(COMPANY_KEY, S.companies.filter(c => !c.locked));

  /* ---------- toast ---------- */
  let toastT;
  function toast(msg, err = false) {
    const t = $('#toast');
    t.textContent = msg; t.classList.toggle('err', err); t.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600);
  }

  /* ---------- views ---------- */
  const docks = $$('.dock');
  docks.forEach(d => document.body.appendChild(d));   // keep fixed bars out of animated containers
  const VIEWS = ['home', 'invoice', 'certificate', 'calculator'];
  function showView(name, push = true) {
    const target = $('#' + name) || $('#home');
    $$('.view').forEach(v => v.classList.toggle('active', v === target));
    docks.forEach(d => d.classList.toggle('show', d.dataset.for === target.id));
    window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
    if (push && location.hash !== '#' + target.id) history.pushState(null, '', '#' + target.id);
    if (target.id !== 'home') revealPanels();
  }
  const viewFromHash = () => { const h = location.hash.slice(1); return VIEWS.includes(h) ? h : 'home'; };
  $('#openInvoice').addEventListener('click', () => showView('invoice'));
  $('#openCert').addEventListener('click', () => showView('certificate'));
  $('#backHome').addEventListener('click', () => showView('home'));
  $('#backHome2').addEventListener('click', () => showView('home'));
  $('#backHome3').addEventListener('click', () => showView('home'));
  $('#openCalc').addEventListener('click', () => showView('calculator'));
  $('#brandLink').addEventListener('click', e => { e.preventDefault(); showView('home'); });
  window.addEventListener('popstate', () => showView(viewFromHash(), false));

  // scroll reveal
  let io;
  function revealPanels() {
    const els = $$('.reveal:not(.in)');
    if (!('IntersectionObserver' in window)) { els.forEach(e => e.classList.add('in')); return; }
    io = io || new IntersectionObserver(es => es.forEach(en => { if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); } }), { threshold: .08 });
    els.forEach((e, i) => { e.style.transitionDelay = Math.min(i * 70, 280) + 'ms'; io.observe(e); });
  }

  // spotlight on the tool card
  $$('.tool').forEach(c => c.addEventListener('pointermove', e => {
    const r = c.getBoundingClientRect();
    c.style.setProperty('--mx', (e.clientX - r.left) + 'px');
    c.style.setProperty('--my', (e.clientY - r.top) + 'px');
  }));

  // button ripple
  document.addEventListener('pointerdown', e => {
    const b = e.target.closest('.btn'); if (!b) return;
    const r = b.getBoundingClientRect(), d = Math.max(r.width, r.height);
    const s = document.createElement('span'); s.className = 'ripple';
    s.style.cssText = `width:${d}px;height:${d}px;left:${e.clientX - r.left - d / 2}px;top:${e.clientY - r.top - d / 2}px`;
    b.appendChild(s); setTimeout(() => s.remove(), 700);
  });

  /* ---------- modals ---------- */
  function openModal(el) {
    el.hidden = false; el.classList.remove('closing'); document.body.classList.add('lock');
    setTimeout(() => { const f = $('input:not([type=hidden]), textarea', el); f && f.focus({ preventScroll: true }); }, 350);
  }
  function closeModal(el) {
    if (el.hidden) return;
    el.classList.add('closing');
    setTimeout(() => { el.hidden = true; el.classList.remove('closing'); if (!$$('.overlay').some(o => !o.hidden)) document.body.classList.remove('lock'); }, 260);
  }
  $$('.overlay').forEach(o => {
    o.addEventListener('click', e => { if (e.target === o || e.target.closest('[data-close]')) closeModal(o); });
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { $$('.overlay').forEach(closeModal); closeSelects(); }
  });

  /* ---------- number tween ---------- */
  function tween(el, to, formatter = fmtIN) {
    const from = el._v || 0; el._v = to;
    if (from === to) { el.textContent = formatter(to); return; }
    const t0 = performance.now(), dur = 450;
    cancelAnimationFrame(el._raf);
    const step = now => {
      const p = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - p, 3);
      el.textContent = formatter(from + (to - from) * e);
      if (p < 1) el._raf = requestAnimationFrame(step); else el.textContent = formatter(to);
    };
    el._raf = requestAnimationFrame(step);
  }

  /* ===========================================================
     Company dropdowns
     =========================================================== */
  const selects = { bill: $('.select[data-key=bill]'), ship: $('.select[data-key=ship]') };
  const plusIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';

  function closeSelects(except) {
    Object.values(selects).forEach(s => {
      if (s === except) return;
      s.classList.remove('open'); $('.select-panel', s).hidden = true;
      $('.select-btn', s).setAttribute('aria-expanded', 'false');
      s.closest('.panel').classList.remove('raise');
    });
  }
  function renderSelect(key) {
    const root = selects[key], panel = $('.select-panel', root), label = $('.select-label', root);
    const cur = findCo(S[key]);
    label.textContent = cur ? cur.name : 'Select company';
    label.classList.toggle('placeholder', !cur);
    panel.innerHTML = S.companies.map(c => `
      <button type="button" class="opt ${c.id === S[key] ? 'sel' : ''}" role="option" data-id="${esc(c.id)}">
        <span class="opt-main"><b>${esc(c.name)}</b><span>${esc(c.address.split('\n').filter(Boolean).slice(-1)[0] || '')}</span></span>
      </button>`).join('') +
      `<button type="button" class="opt add" data-add>${plusIcon} Add new company</button>`;
    renderCard(key);
  }
  function renderCard(key) {
    const id = key === 'ship' && S.same ? S.bill : S[key];
    const c = findCo(id), card = $('#' + key + 'Card');
    if (!c) { card.hidden = true; card.innerHTML = ''; return; }
    card.hidden = false;
    card.innerHTML = `<b>${esc(c.name)}</b>
      ${c.address.split('\n').filter(Boolean).map(l => esc(l)).join('<br>')}
      <div class="meta">STATE NAME &amp; CODE : ${esc(c.state)}${c.gstin ? '<br>GSTIN NO. ' + esc(c.gstin) : ''}</div>
      ${c.locked || (key === 'ship' && S.same) ? '' : `<div class="actions"><button type="button" class="link" data-edit="${esc(c.id)}">Edit</button><button type="button" class="link" data-del="${esc(c.id)}" style="color:var(--danger)">Delete</button></div>`}`;
  }
  Object.entries(selects).forEach(([key, root]) => {
    const btn = $('.select-btn', root), panel = $('.select-panel', root);
    btn.addEventListener('click', () => {
      const open = panel.hidden;
      closeSelects(root);
      panel.hidden = !open; root.classList.toggle('open', open);
      btn.setAttribute('aria-expanded', String(open));
      root.closest('.panel').classList.toggle('raise', open);
    });
    panel.addEventListener('click', e => {
      const add = e.target.closest('[data-add]'), opt = e.target.closest('.opt[data-id]');
      closeSelects();
      if (add) return openCompany(null, key);
      if (opt) {
        S[key] = opt.dataset.id;
        if (key === 'bill' && S.same) S.ship = S.bill;
        renderAllSelects(); clearInvalid($('#' + key + 'Field'));
      }
    });
    $('#' + key + 'Card').addEventListener('click', e => {
      const ed = e.target.closest('[data-edit]'), dl = e.target.closest('[data-del]');
      if (ed) openCompany(ed.dataset.edit, key);
      if (dl) {
        const id = dl.dataset.del;
        S.companies = S.companies.filter(c => c.id !== id);
        if (S.bill === id) S.bill = null; if (S.ship === id) S.ship = null;
        saveCompanies(); renderAllSelects(); toast('Company deleted');
      }
    });
  });
  document.addEventListener('click', e => { if (!e.target.closest('.select')) closeSelects(); });
  function renderAllSelects() { renderSelect('bill'); renderSelect('ship'); renderChips(); }

  $('#sameShip').addEventListener('change', e => {
    S.same = e.target.checked;
    $('.select-btn', selects.ship).disabled = S.same;
    if (S.same) { S.ship = S.bill; closeSelects(); }
    renderAllSelects(); clearInvalid($('#shipField'));
  });

  /* company modal */
  const coModal = $('#companyModal'), coForm = $('#companyForm');
  function openCompany(id, targetKey) {
    S.companyEditId = id; S.companyTarget = targetKey;
    const c = id ? findCo(id) : { name: '', address: '', state: 'JHARKHAND, 20', gstin: '' };
    $('#companyModalTitle').textContent = id ? 'Edit company' : 'Add company';
    $('#companySubmit').textContent = id ? 'Save changes' : 'Save company';
    $('#cName').value = c.name; $('#cAddress').value = c.address; $('#cState').value = c.state; $('#cGstin').value = c.gstin;
    $$('.field', coForm).forEach(clearInvalid);
    openModal(coModal);
  }
  coForm.addEventListener('submit', e => {
    e.preventDefault();
    const name = $('#cName').value.trim().toUpperCase(), address = $('#cAddress').value.split('\n').map(l => l.trim()).filter(Boolean).join('\n');
    const state = $('#cState').value.trim().toUpperCase(), gstin = $('#cGstin').value.trim().toUpperCase();
    let bad = false;
    if (!name) { markInvalid($('#cName').closest('.field')); bad = true; }
    if (!address) { markInvalid($('#cAddress').closest('.field')); bad = true; }
    if (bad) return;
    let id = S.companyEditId;
    if (id) Object.assign(findCo(id), { name, address: address.toUpperCase(), state, gstin });
    else { id = 'c' + Date.now(); S.companies.push({ id, name, address: address.toUpperCase(), state, gstin }); }
    saveCompanies();
    const key = S.companyTarget;
    if (!S.companyEditId && key) {
      S[key] = id;
      if (key === 'bill' && S.same) S.ship = id;
    }
    renderAllSelects(); closeModal(coModal); toast(S.companyEditId ? 'Company updated' : 'Company added');
  });

  /* ===========================================================
     Items
     =========================================================== */
  const itemModal = $('#itemModal'), itemForm = $('#itemForm');
  const iF = { code: $('#iCode'), desc: $('#iDesc'), hsn: $('#iHsn'), qty: $('#iQty'), unit: $('#iUnit'), rate: $('#iRate') };
  const itemAmount = () => round2((parseFloat(iF.qty.value) || 0) * (parseFloat(iF.rate.value) || 0));
  const updateItemAmount = () => tween($('#iAmount'), itemAmount());
  ['input', 'change'].forEach(ev => { iF.qty.addEventListener(ev, updateItemAmount); iF.rate.addEventListener(ev, updateItemAmount); });

  function openItem(idx = null) {
    S.editIdx = idx;
    const it = idx != null ? S.items[idx] : { code: '', desc: '', hsn: S.lastHsn, qty: '', unit: S.lastUnit, rate: '' };
    iF.code.value = it.code; iF.desc.value = it.desc; iF.hsn.value = it.hsn; iF.qty.value = it.qty; iF.unit.value = it.unit; iF.rate.value = it.rate;
    $('#itemModalTitle').textContent = idx != null ? `Edit item · SL ${idx + 1}` : `Add item · SL ${S.items.length + 1}`;
    $('#itemSubmit').textContent = idx != null ? 'Save item' : 'Add item';
    $$('.field', itemForm).forEach(clearInvalid);
    $('#iAmount')._v = 0; updateItemAmount();
    openModal(itemModal);
  }
  $('#addItemBtn').addEventListener('click', () => openItem());

  itemForm.addEventListener('submit', e => {
    e.preventDefault();
    const desc = iF.desc.value.trim(), qty = parseFloat(iF.qty.value), rate = parseFloat(iF.rate.value);
    let bad = false;
    if (!desc) { markInvalid(iF.desc.closest('.field')); bad = true; }
    if (!(qty > 0)) { markInvalid(iF.qty.closest('.field')); bad = true; }
    if (!(rate >= 0)) { markInvalid(iF.rate.closest('.field')); bad = true; }
    if (bad) return;
    const it = { code: iF.code.value.trim(), desc, hsn: iF.hsn.value.trim(), qty, unit: (iF.unit.value.trim() || 'NOS').toUpperCase(), rate, amount: round2(qty * rate) };
    S.lastHsn = it.hsn; S.lastUnit = it.unit;
    if (S.editIdx != null) S.items[S.editIdx] = it; else S.items.push(it);
    renderItems(S.editIdx == null ? S.items.length - 1 : -1);
    closeModal(itemModal); clearInvalid($('#itemsField'));
    toast(S.editIdx != null ? 'Item updated' : `Added as SL ${S.items.length}`);
  });

  const editIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>';
  const trashIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/></svg>';
  function renderItems(newIdx = -1) {
    const ul = $('#itemList');
    ul.innerHTML = S.items.map((it, i) => `
      <li class="item" ${i !== newIdx ? 'style="animation:none"' : ''} data-i="${i}">
        <span class="item-sl">SL ${i + 1}</span>
        <span class="item-desc">${esc(it.desc)}</span>
        <span class="item-actions">
          <button type="button" class="icon-btn" data-edit-item="${i}" aria-label="Edit item ${i + 1}">${editIcon}</button>
          <button type="button" class="icon-btn del" data-del-item="${i}" aria-label="Delete item ${i + 1}">${trashIcon}</button>
        </span>
        <span class="item-meta">
          ${it.code ? `<span>Code <b>${esc(it.code)}</b></span>` : ''}
          ${it.hsn ? `<span>HSN <b>${esc(it.hsn)}</b></span>` : ''}
          <span><b>${it.qty}</b> ${esc(it.unit)} × <b>${fmt(it.rate)}</b></span>
          <span>= <b>${fmtIN(it.amount)}</b></span>
        </span>
      </li>`).join('');
    $('#itemsEmpty').hidden = S.items.length > 0;
    recalc();
  }
  $('#itemList').addEventListener('click', e => {
    const ed = e.target.closest('[data-edit-item]'), dl = e.target.closest('[data-del-item]');
    if (ed) openItem(+ed.dataset.editItem);
    if (dl) {
      const li = dl.closest('.item'); li.classList.add('out');
      setTimeout(() => { S.items.splice(+dl.dataset.delItem, 1); renderItems(); }, 330);
    }
  });

  /* ===========================================================
     GST & totals
     =========================================================== */
  const seg = $('#gstSeg');
  seg.dataset.mode = 'cgst';
  seg.addEventListener('click', e => {
    const b = e.target.closest('button[data-mode]'); if (!b) return;
    S.mode = b.dataset.mode; seg.dataset.mode = S.mode;
    $$('button', seg).forEach(x => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-checked', String(on)); });
    recalc();
  });

  function calc() {
    const value = round2(S.items.reduce((s, i) => s + i.amount, 0));
    let t1, t2 = 0;
    if (S.mode === 'cgst') { t1 = round2(value * 0.09); t2 = round2(value * 0.09); }
    else t1 = round2(value * 0.18);
    const total = round2(value * 1.18);       // same as the sample sheet: (value) + 9% + 9%
    return { value, t1, t2, total };
  }
  function recalc() {
    const c = calc(), cg = S.mode === 'cgst';
    tween($('#sumValue'), c.value);
    $('#lblTax1').textContent = cg ? 'CGST 9%' : 'IGST 18%';
    tween($('#sumTax1'), c.t1);
    tween($('#sumTax2'), c.t2);
    $('#rowTax2').classList.toggle('gone', !cg);
    tween($('#sumTotal'), c.total);
    tween($('#dockTotal'), c.total, v => '₹ ' + fmtIN(v));
    if (!S.wordsManual) $('#words').value = amountWords(c.total);
    return c;
  }
  $('#words').addEventListener('input', () => { S.wordsManual = true; $('#resetWords').hidden = false; });
  $('#resetWords').addEventListener('click', () => { S.wordsManual = false; $('#resetWords').hidden = true; recalc(); });

  /* ---------- validation ---------- */
  function markInvalid(el) { el.classList.remove('invalid'); void el.offsetWidth; el.classList.add('invalid'); }
  function clearInvalid(el) { el && el.classList.remove('invalid'); }
  $$('#invoiceForm input, #invoiceForm textarea, #itemForm input, #itemForm textarea, #companyForm input, #companyForm textarea').forEach(i => i.addEventListener('input', () => clearInvalid(i.closest('.field'))));

  function validate() {
    const checks = [
      [!$('#invNo').value.trim(), $('#invNo').closest('.field'), 'Enter the invoice number'],
      [!$('#invDate').value, $('#invDate').closest('.field'), 'Select the invoice date'],
      [!S.bill, $('#billField'), 'Select a Bill to company'],
      [!(S.same ? S.bill : S.ship), $('#shipField'), 'Select a Shipped to company'],
      [!S.items.length, $('#itemsField'), 'Add at least one item']
    ];
    const bad = checks.filter(c => c[0]);
    if (!bad.length) return true;
    bad.forEach(c => markInvalid(c[1]));
    bad[0][1].scrollIntoView({ behavior: 'smooth', block: 'center' });
    toast(bad[0][2], true);
    return false;
  }

  /* ===========================================================
     PDF (pdf-lib) — laid out to match the reference invoice
     =========================================================== */
  const PDF_BANK = { name: 'STATE BANK OF INDIA', branch: 'ADITYAPUR', ac: '43535069307', ifsc: 'SBIN0011831' };

  // Standard PDF fonts only cover Latin-1; strip anything else so drawing never throws.
  const clean = s => String(s ?? '')
    .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/₹/g, 'Rs.')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '');

  async function buildPdf(d) {
    const { PDFDocument, StandardFonts, rgb } = PDFLib;
    const pdf = await PDFDocument.create();
    pdf.setTitle(`Tax Invoice ${d.invNo}`); pdf.setAuthor('S R Enterprises'); pdf.setCreator('S R Enterprises');
    const PW = 595.28, PH = 841.89, M = 16;                         // A4, pt
    const page = pdf.addPage([PW, PH]);
    const reg = await pdf.embedFont(StandardFonts.Helvetica);
    const bld = await pdf.embedFont(StandardFonts.HelveticaBold);
    const ink = rgb(0, 0, 0);

    const W = 922, B = 13.5, PITCH = 19.4, LP = 19.8;               // layout units follow the reference sheet
    const tw = (s, size = B, b = false) => (b ? bld : reg).widthOfTextAtSize(clean(s), size);
    function wrap(str, maxW, size = B, b = false) {
      const out = [];
      clean(str).split('\n').forEach(par => {
        let line = '';
        par.split(/\s+/).filter(Boolean).forEach(word => {
          const t = line ? line + ' ' + word : word;
          if (tw(t, size, b) <= maxW || !line) line = t; else { out.push(line); line = word; }
        });
        out.push(line);
      });
      return out;
    }
    const fit = (s, maxW, size = B, b = false) => { while (size > 8 && tw(s, size, b) > maxW) size -= .5; return size; };

    /* ----- measure everything first ----- */
    const party = c => ({
      name: clean(c.name).toUpperCase(),
      addr: c.address.split('\n').filter(Boolean).flatMap(l => wrap(l.toUpperCase(), 492)),
      state: 'STATE NAME & CODE  : ' + clean(c.state).toUpperCase(),
      gstin: c.gstin ? 'GSTIN NO. ' + clean(c.gstin).toUpperCase() : ''
    });
    const bill = party(d.bill), ship = party(d.ship);
    const rows = Math.max(5, 1 + bill.addr.length, 1 + ship.addr.length);
    const headH = 202, partyH = PITCH * (rows + 3), thH = 24;
    const blocks = d.items.map(it => ({ it, desc: wrap(it.desc.toUpperCase(), 360) }));
    let lineCount = blocks.reduce((n, b) => n + b.desc.length + (b.it.code ? 1 : 0), 0);
    const noteLines = d.note ? wrap(d.note, 360) : [];
    if (noteLines.length) lineCount += 1 + noteLines.length;
    const itemsH = Math.max(480, lineCount * LP + 22);
    const totH = 123, bankH = 147;
    const yParty = headH, yTH = yParty + partyH, yItems = yTH + thH, yTot = yItems + itemsH, yBank = yTot + totH;
    const H = yBank + bankH;

    const k = Math.min((PW - 2 * M) / W, (PH - 2 * M) / H);        // pt per unit
    const mx = (PW - W * k) / 2;
    const X = u => mx + u * k, Y = u => PH - M - u * k;

    /* ----- drawing primitives ----- */
    const line = (x1, y1, x2, y2) => page.drawLine({ start: { x: X(x1), y: Y(y1) }, end: { x: X(x2), y: Y(y2) }, thickness: 1.05 * k, color: ink });
    function text(s, x, yc, o = {}) {
      s = clean(s); if (!s) return;
      const size = o.size || B, f = o.bold ? bld : reg, w = f.widthOfTextAtSize(s, size);
      const xx = o.align === 'center' ? x - w / 2 : o.align === 'right' ? x - w : x;
      page.drawText(s, { x: X(xx), y: Y(yc) - size * k * 0.34, size: size * k, font: f, color: ink });
    }

    /* ----- boxes ----- */
    page.drawRectangle({ x: X(0), y: Y(H), width: W * k, height: H * k, borderColor: ink, borderWidth: 1.2 * k });
    line(639, 0, 639, headH);
    line(0, yParty, W, yParty);
    line(511, yParty, 511, yTH);
    line(0, yTH, W, yTH);
    line(0, yItems, W, yItems);
    [57, 430, 511].forEach(x => line(x, yItems, x, yTot));
    line(0, yTot, W, yTot);
    line(639, yTot, 639, yBank);
    line(0, yBank, W, yBank);
    line(429, yBank, 429, H); line(639, yBank, 639, H);

    /* ----- header: seller ----- */
    const cx = 319;
    text('TAX INVOICE', cx, 12, { bold: true, align: 'center', size: 14.5 });
    text('S R ENTERPRISES', cx, 35, { bold: true, align: 'center', size: 21 });
    [['79/2/3 , ROAD NO. 6 , ADITYAPUR', 55], ['JAMSHEDPUR', 74], ['JHARKHAND-831013', 94], ['MOBILE NO.8582055321', 113],
     ['E-Mail : srentp65@gmail.com', 132], ['PAN : AENFS4724A', 152]].forEach(([s, y]) => text(s, cx, y, { align: 'center' }));
    text('GSTIN NO. 20AENFS4724A1ZG', cx, 172, { bold: true, align: 'center' });
    text('STATE NAME & CODE  : JHARKHAND, 20', cx, 191, { align: 'center' });

    /* ----- header: invoice meta ----- */
    const meta = [
      ['INVOICE NO.', d.invNo, 55, true], ['DATE', d.date, 94, false], ['P.O.NO.', d.poNo, 113, true],
      ['DATE', d.poDate, 132, false], ['VEHICLE NO.', d.vehicle.toUpperCase(), 152, false], ['VENDOR CODE', d.vendor, 191, true]
    ];
    const lblW = Math.max(...meta.map(m => tw(m[0], B, true)));
    const vx = 646 + lblW + 16;
    meta.forEach(([l, v, y, b]) => {
      text(l, 646, y, { bold: b });
      if (l !== 'INVOICE NO.') text(':', vx - 10, y, { bold: b });
      const sz = fit(v, W - 6 - vx, B, b);
      text(v, vx, y, { bold: b, size: sz });
    });

    /* ----- bill to / ship to ----- */
    text('BILL TO', 4, yParty + 10, { bold: true });
    text('SHIPPED TO', 515, yParty + 10, { bold: true });
    const row = i => yParty + 10 + PITCH * i;
    [[bill, 4, true], [ship, 515, false]].forEach(([p, x, isBill]) => {
      text(p.name, x, row(1), { bold: true });
      p.addr.forEach((l, i) => text(l, x, row(2 + i), { size: fit(l, 495) }));
      if (isBill) { text(p.state, x, row(rows + 1)); text(p.gstin, x, row(rows + 2)); }
      else text(p.state, x, row(rows + 2));
    });

    /* ----- table header ----- */
    const th = yTH + 12;
    [['SL.NO.', 28], ['DESCRIPTION', 243], ['HSN CODE', 470], ['QTY.', 576], ['UNIT', 668], ['RATE', 744], ['AMOUNT', 853]]
      .forEach(([s, x]) => text(s, x, th, { align: 'center' }));

    /* ----- items ----- */
    let y = yItems + 13;
    blocks.forEach(({ it, desc }, i) => {
      text(String(i + 1), 28, y, { align: 'center' });
      text(it.hsn, 470, y, { align: 'center' });
      text(String(it.qty), 576, y, { align: 'center' });
      text(it.unit, 668, y, { align: 'center' });
      text(fmt(it.rate), 744, y, { align: 'center' });
      text(fmt(it.amount), 853, y, { align: 'center' });
      desc.forEach((l, j) => text(l, 61, y + j * LP));
      y += desc.length * LP;
      if (it.code) { text('ITEM CODE : ' + it.code.toUpperCase(), 61, y); y += LP; }
    });
    if (noteLines.length) { y += LP; noteLines.forEach((l, j) => text(l, 61, y + j * LP)); }

    /* ----- totals ----- */
    text('VALUE', 713, yTot + 13, { align: 'center' });
    text(fmt(d.value), 855, yTot + 13, { align: 'center', bold: true });
    if (d.mode === 'cgst') {
      text('CGST  9%', 713, yTot + 54, { align: 'center' }); text(fmt(d.t1), 855, yTot + 54, { align: 'center' });
      text('SGST  9%', 713, yTot + 74, { align: 'center' }); text(fmt(d.t2), 855, yTot + 74, { align: 'center' });
    } else {
      text('IGST  18%', 713, yTot + 54, { align: 'center' }); text(fmt(d.t1), 855, yTot + 54, { align: 'center' });
    }
    text('TOTAL AMOUNT', 713, yTot + 95, { align: 'center' });
    text(fmt(d.total), 855, yTot + 95, { align: 'center', bold: true });

    const lbl = 'Amount (In Words) -';
    text(lbl, 4, yTot + 95, { bold: true });
    const wx = 4 + tw(lbl, B, true) + 10;
    const wl = wrap(d.words.toUpperCase(), 628 - wx, 12.5);
    wl.slice(0, 4).forEach((l, i) => text(l, wx, yTot + 95 - (Math.min(wl.length, 4) - 1) * 8 + i * 16, { size: 12.5 }));

    /* ----- bank + signatures ----- */
    text("Our's Bank Details", 4, yBank + 14, { bold: true });
    line(4, yBank + 22, 4 + tw("Our's Bank Details", B, true), yBank + 22);
    const bx = 129;
    text("BANK'S NAME :", 4, yBank + 34); text(PDF_BANK.name, bx, yBank + 34);
    text('BRANCH :', 4, yBank + 55);      text(PDF_BANK.branch, bx, yBank + 55);
    text('A/C. NO.', 4, yBank + 76);      text(PDF_BANK.ac, bx, yBank + 76);
    text('IFSC CODE :', 4, yBank + 97);   text(PDF_BANK.ifsc, bx, yBank + 97);
    text('RECEIVER SIGNATURE', 436, yBank + 34, { bold: true });
    text('E. &.O.E', 646, yBank + 14);
    text('FOR S R ENTERPRISES', 646, yBank + 74, { bold: true });
    text('Authorised Signatory', 646, yBank + 137);

    return pdf.save();
  }

  /* ---------- download ---------- */
  function collect() {
    const c = calc(), bill = findCo(S.bill), ship = findCo(S.same ? S.bill : S.ship);
    return {
      invNo: $('#invNo').value.trim(), date: fmtDate($('#invDate').value),
      poNo: $('#poNo').value.trim(), poDate: fmtDate($('#poDate').value),
      vehicle: $('#vehicle').value.trim(), vendor: $('#vendor').value.trim(),
      bill, ship, items: S.items, note: $('#note').value.trim(), mode: S.mode,
      value: c.value, t1: c.t1, t2: c.t2, total: c.total, words: $('#words').value.trim()
    };
  }
  async function exportPdf(btn, makeBytes, name) {
    if (!window.PDFLib) return toast('PDF engine could not load. Check your internet and reload.', true);
    const label = $('span', btn), icon = $('svg', btn);
    btn.disabled = true; label.textContent = 'Creating PDF…'; icon.style.display = 'none';
    const sp = document.createElement('i'); sp.className = 'spin'; btn.prepend(sp);
    try {
      const bytes = await makeBytes();
      const blob = new Blob([bytes], { type: 'application/pdf' });
      if (S.pdfUrl) URL.revokeObjectURL(S.pdfUrl);
      const url = S.pdfUrl = URL.createObjectURL(blob);

      const a = document.createElement('a'); a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); a.remove();             // 1. download

      $('#openPdf').href = url; $('#saveAgain').href = url; $('#saveAgain').download = name;
      $('#doneTitle').textContent = name.startsWith('Test') ? 'Certificate ready' : 'Invoice ready';
      $('#doneText').textContent = `${name} has been downloaded.`;
      openModal($('#doneModal'));
      try { window.open(url, '_blank', 'noopener'); } catch { /* popup blocked – the sheet has an Open button */ } // 2. open
    } catch (err) {
      console.error(err); toast('Something went wrong while creating the PDF.', true);
    } finally {
      sp.remove(); icon.style.display = ''; label.textContent = 'Download PDF'; btn.disabled = false;
    }
  }
  $('#downloadBtn').addEventListener('click', () => {
    if (!validate()) return;
    const d = collect();
    exportPdf($('#downloadBtn'), () => buildPdf(d), `Invoice_${d.invNo.replace(/[^\w.-]+/g, '-')}.pdf`);
  });


  /* ===========================================================
     Test certificate
     =========================================================== */
  // quick-fill chips: saved companies -> "NAME + first address line" (as printed on the sample)
  function renderChips() {
    const box = $('#toChips'); if (!box) return;
    box.innerHTML = S.companies.map(c => `<button type="button" class="chip" data-id="${esc(c.id)}">${esc(c.name)}</button>`).join('');
  }
  $('#toChips').addEventListener('click', e => {
    const b = e.target.closest('.chip'); if (!b) return;
    const c = findCo(b.dataset.id);
    $('#cTo').value = [c.name, c.address.split('\n').filter(Boolean)[0] || ''].filter(Boolean).join('\n');
    clearInvalid($('#cToField'));
  });

  // composition rows
  const compBox = $('#compRows');
  function addCompRow(el = '', pc = '', animate = true) {
    const r = document.createElement('div');
    r.className = 'comp-row'; if (!animate) r.style.animation = 'none';
    r.innerHTML = `<span class="sl"></span>
      <input type="text" class="c-el" placeholder="e.g. C" value="${esc(el)}" aria-label="Element">
      <input type="text" class="c-pc" placeholder="e.g. 0.08 MAX" value="${esc(pc)}" aria-label="Percent">
      <button type="button" class="icon-btn del" aria-label="Remove row">${trashIcon}</button>`;
    compBox.appendChild(r); numberComp();
    return r;
  }
  function numberComp() {
    $$('.comp-row', compBox).forEach((r, i) => { $('.sl', r).textContent = i + 1; });
    $('#compCount').textContent = $$('.comp-row', compBox).length;
  }
  compBox.addEventListener('click', e => {
    const d = e.target.closest('.icon-btn'); if (!d) return;
    const r = d.closest('.comp-row');
    if ($$('.comp-row', compBox).length === 1) { $$('input', r).forEach(i => i.value = ''); return; }
    r.classList.add('out'); setTimeout(() => { r.remove(); numberComp(); }, 300);
  });
  compBox.addEventListener('input', e => e.target.closest('.comp-row').classList.remove('invalid'));
  compBox.addEventListener('keydown', e => {            // Enter in the last percent box adds a new row
    if (e.key === 'Enter' && e.target.classList.contains('c-pc')) {
      e.preventDefault();
      const rows = $$('.comp-row', compBox), r = e.target.closest('.comp-row');
      const nxt = r === rows[rows.length - 1] ? addCompRow() : rows[rows.indexOf(r) + 1];
      $('.c-el', nxt).focus();
    }
  });
  $('#addComp').addEventListener('click', () => { const r = addCompRow(); $('.c-el', r).focus({ preventScroll: false }); clearInvalid($('#compField')); });
  addCompRow('', '', false);
  $('#cDate').value = todayISO();
  $$('#certForm input, #certForm textarea').forEach(i => i.addEventListener('input', () => clearInvalid(i.closest('.field'))));

  function certData() {
    const g = id => $('#' + id).value.trim();
    return {
      ref: g('cRef'), date: ($('#cDate').value || '').split('-').reverse().join('/'),
      to: g('cTo').split('\n').map(l => l.trim()).filter(Boolean),
      material: g('cMat'), chNo: g('cChNo'), chDate: fmtDate($('#cChDate').value),
      poNo: g('cPoNo'), poDate: fmtDate($('#cPoDate').value), drg: g('cDrg'),
      comp: $$('.comp-row', compBox).map(r => [$('.c-el', r).value.trim(), $('.c-pc', r).value.trim()]).filter(c => c[0] || c[1])
    };
  }
  function validateCert() {
    const d = certData();
    const checks = [
      [!d.ref, $('#cRef').closest('.field'), 'Enter the ref. no.'],
      [!$('#cDate').value, $('#cDate').closest('.field'), 'Select the date'],
      [!d.to.length, $('#cToField'), 'Enter who the certificate is addressed to'],
      [!d.material, $('#cMat').closest('.field'), 'Enter the material description'],
      [!d.comp.length, $('#compField'), 'Add at least one composition row']
    ];
    const bad = checks.filter(c => c[0]);
    if (!bad.length) return true;
    bad.forEach(c => markInvalid(c[1]));
    bad[0][1].scrollIntoView({ behavior: 'smooth', block: 'center' });
    toast(bad[0][2], true);
    return false;
  }

  async function buildCertPdf(d) {
    const { PDFDocument, StandardFonts, rgb } = PDFLib;
    const pdf = await PDFDocument.create();
    pdf.setTitle(`Test Certificate ${d.ref}`); pdf.setAuthor('S R Enterprises'); pdf.setCreator('S R Enterprises');
    const PW = 595.28, PH = 841.89, M = 28;
    const page = pdf.addPage([PW, PH]);
    const reg = await pdf.embedFont(StandardFonts.Helvetica);
    const bld = await pdf.embedFont(StandardFonts.HelveticaBold);
    const ink = rgb(0, 0, 0);
    const B = 13.5, RH = 23.3, TOP = 95;                  // units follow the reference sheet (952 wide)
    const tw = (s, size = B, b = false) => (b ? bld : reg).widthOfTextAtSize(clean(s), size);
    function wrap(str, maxW, size = B) {
      const out = []; let line = '';
      clean(str).split(/\s+/).filter(Boolean).forEach(w => {
        const t = line ? line + ' ' + w : w;
        if (tw(t, size) <= maxW || !line) line = t; else { out.push(line); line = w; }
      });
      if (line) out.push(line); return out.length ? out : [''];
    }
    const fit = (s, maxW, size = B, b = false) => { while (size > 8 && tw(s, size, b) > maxW) size -= .5; return size; };

    /* ----- measure ----- */
    const matL = wrap(d.material.toUpperCase(), 806 - 340 - 8);
    const drgL = wrap(d.drg.toUpperCase(), 530 - 166 - 6);
    const hMat = Math.max(RH, matL.length * 19 + 5), hDrg = Math.max(RH, drgL.length * 19 + 5);
    const toTop = 328, toRows = d.to.length;
    const yT = Math.max(416, toTop + 25 + toRows * 26 + 11);        // reference: table starts at 416 for 2 address lines
    const rowsH = [hMat, RH, RH, RH, RH, RH, hDrg];
    const ys = [yT]; rowsH.forEach(h => ys.push(ys[ys.length - 1] + h));
    const yAfter = ys[7];
    const yC = yAfter + 99, hHead = 25, pitch = 24.4;
    const yCEnd = yC + hHead + (d.comp.length + 1) * pitch;
    const yFaith = yCEnd - 10, yFor = yFaith + 73, Hend = yFor + 40;

    const k = Math.min(595.28 / 952, (PH - 2 * M) / (Hend - TOP));
    const ox = (PW - 952 * k) / 2;
    const X = u => ox + u * k, Y = u => PH - M - (u - TOP) * k;
    const line = (x1, y1, x2, y2) => page.drawLine({ start: { x: X(x1), y: Y(y1) }, end: { x: X(x2), y: Y(y2) }, thickness: 1.05 * k, color: ink });
    function text(s, x, yc, o = {}) {
      s = clean(s); if (!s) return;
      const size = o.size || B, f = o.bold ? bld : reg, w = f.widthOfTextAtSize(s, size);
      const xx = o.align === 'center' ? x - w / 2 : o.align === 'right' ? x - w : x;
      page.drawText(s, { x: X(xx), y: Y(yc) - size * k * 0.34, size: size * k, font: f, color: ink });
    }

    /* ----- letterhead ----- */
    const cx = 476;
    text('S R ENTERPRISES', cx, 126, { bold: true, align: 'center', size: 22 });
    text('79/2/3 , ROAD NO. 6 , ADITYAPUR , JAMSHEDPUR , JHARHAND - 831013', cx, 155, { align: 'center', size: 13 });
    text('E-Mail : srentp65@gmail.com', cx, 179, { align: 'center', size: 13 });
    text('TEST CERTIFICATE', cx, 229, { bold: true, align: 'center', size: 20 });
    line(cx - tw('TEST CERTIFICATE', 20, true) / 2, 240, cx + tw('TEST CERTIFICATE', 20, true) / 2, 240);

    /* ----- ref / date / to ----- */
    text('REF.NO. : ' + d.ref, 81, 279);
    text('DATE :', 620, 279); text(d.date, 702, 279);
    text('TO,', 81, toTop, { bold: true, size: 15.5 });
    d.to.forEach((l, i) => text(l.toUpperCase(), 81, toTop + 25 + i * 26, { bold: true, size: fit(l.toUpperCase(), 720, 15.5, true) }));

    /* ----- reference table ----- */
    ys.forEach(y => line(78, y, 806, y));
    line(78, ys[0], 78, ys[7]); line(806, ys[0], 806, ys[7]);
    line(334, ys[0], 334, ys[6]);
    line(533, ys[1], 533, ys[7]);
    line(160, ys[6], 160, ys[7]);
    const cy = i => (ys[i] + ys[i + 1]) / 2;
    text('MATERIAL DESCRIPTION :', 82, matL.length > 1 ? ys[0] + 12 : cy(0));
    matL.forEach((l, i) => text(l, 340, ys[0] + 12 + i * 19));
    text('OUR CHALLAN NO.', 82, cy(2)); text(':', 250, cy(2)); text(d.chNo, 340, cy(2));
    text('DATE : ' + d.chDate, 620, cy(2));
    text('YOUR P.O.NO.', 82, cy(4)); text(':', 250, cy(4)); text(d.poNo, 348, cy(4));
    text('DATE : ' + d.poDate, 620, cy(4));
    text('DRG.NO.', 82, drgL.length > 1 ? ys[6] + 12 : cy(6));
    drgL.forEach((l, i) => text(l, 166, ys[6] + 12 + i * 19 - (drgL.length === 1 ? 0 : 0)));
    if (drgL.length === 1) { /* single line already vertically at +12 -> recentre */ }

    /* ----- salutation ----- */
    text('Dear Sir,', 82, yAfter + 39);
    text('We confirm the material supplied to you containing following chemical composition.', 128, yAfter + 64);

    /* ----- composition table ----- */
    const rowsN = d.comp.length + 1, yBody = yC + hHead;
    for (let i = 0; i <= rowsN; i++) line(78, yBody + i * pitch, 437, yBody + i * pitch);
    line(78, yC, 437, yC);
    [78, 160, 334, 437].forEach(x => line(x, yC, x, yCEnd));
    text('Sl.no.', 119, yC + hHead / 2, { bold: true, align: 'center' });
    text('Malt. Composition', 247, yC + hHead / 2, { bold: true, align: 'center' });
    text('Percent', 385, yC + hHead / 2, { bold: true, align: 'center' });
    d.comp.forEach(([el, pc], i) => {
      const y = yBody + i * pitch + pitch / 2;
      text(String(i + 1), 155, y, { align: 'right' });
      text(el, 247, y, { align: 'center', size: fit(el, 165) });
      text(pc, 385, y, { align: 'center', size: fit(pc, 96) });
    });

    /* ----- sign-off ----- */
    text("Your's faithfully", 538, yFaith);
    text('For S R Enterprises', 538, yFor);
    return pdf.save();
  }
  $('#certDownload').addEventListener('click', () => {
    if (!validateCert()) return;
    const d = certData();
    exportPdf($('#certDownload'), () => buildCertPdf(d), `Test_Certificate_${d.ref.replace(/[^\w.-]+/g, '-')}.pdf`);
  });


  /* ===========================================================
     Calculator
     =========================================================== */
  const C = { expr: '', justEq: false, rate: 18, hist: store.get('sre_calc_hist', []) };
  const OPS = '+−×÷';
  const isOp = ch => OPS.includes(ch);

  // safe parser (no eval). "a + b%" means a + (a × b / 100)
  function evaluate(src) {
    const t = []; let i = 0;
    while (i < src.length) {
      const ch = src[i];
      if (/[0-9.]/.test(ch)) { let n = ''; while (i < src.length && /[0-9.]/.test(src[i])) n += src[i++]; if ((n.match(/\./g) || []).length > 1) throw 0; t.push({ n: parseFloat(n) }); }
      else { t.push(ch); i++; }
    }
    let p = 0;
    const peek = () => t[p];
    function expr() {
      let l = term();
      while (peek() === '+' || peek() === '−') {
        const op = t[p++], r = term();
        const rv = r.pct ? l.v * r.pv / 100 : r.v;
        l = { v: op === '+' ? l.v + rv : l.v - rv };
      }
      return l;
    }
    function term() {
      let l = factor();
      while (peek() === '×' || peek() === '÷') {
        const op = t[p++], r = factor();
        if (op === '÷' && r.v === 0) throw 0;
        l = { v: op === '×' ? l.v * r.v : l.v / r.v };
      }
      return l;
    }
    function factor() {
      if (peek() === '−') { p++; const f = factor(); return { v: -f.v, pct: f.pct, pv: -f.pv }; }
      let a = primary(), pct = false, pv = a;
      while (peek() === '%') { p++; a = a / 100; if (!pct) pv = a * 100; pct = true; }
      return { v: a, pct, pv };
    }
    function primary() {
      const x = t[p++];
      if (x && typeof x === 'object') return x.n;
      if (x === '(') { const v = expr().v; if (t[p++] !== ')') throw 0; return v; }
      throw 0;
    }
    const r = expr(); if (p !== t.length) throw 0;
    return r.v;
  }
  const clean10 = n => parseFloat(Number(n).toPrecision(12));
  const showNum = n => clean10(n).toLocaleString('en-IN', { maximumFractionDigits: 10 });
  function balance(e) { let o = 0; for (const c of e) { if (c === '(') o++; if (c === ')') o--; } return o; }
  function tryEval(e) {
    let x = e.replace(/[+−×÷(.]+$/, ''); const open = balance(x); if (open > 0) x += ')'.repeat(open);
    if (!x) return null;
    try { const v = evaluate(x); return isFinite(v) ? v : null; } catch { return null; }
  }
  const outEl = $('#calcOut'), exprEl = $('#calcExpr');
  function paint(pop) {
    exprEl.innerHTML = C.expr ? esc(C.expr) : '&nbsp;';
    exprEl.scrollLeft = exprEl.scrollWidth;
    outEl.classList.remove('err');
    if (!C.expr) outEl.textContent = '0';
    else if (C.justEq) { /* result already shown */ }
    else { const v = tryEval(C.expr); outEl.textContent = v === null ? (/\d/.test(C.expr) ? outEl.textContent : '0') : showNum(v); }
    if (pop) { outEl.classList.remove('pop'); void outEl.offsetWidth; outEl.classList.add('pop'); }
  }
  function pushHist(label, val) {
    C.hist.unshift({ e: label, r: val }); C.hist = C.hist.slice(0, 12); store.set('sre_calc_hist', C.hist); renderHist();
  }
  function renderHist() {
    $('#histList').innerHTML = C.hist.map((h, i) => `<li><button type="button" data-h="${i}"><span>${esc(h.e)}</span><b>${esc(showNum(h.r))}</b></button></li>`).join('');
    $('#histEmpty').hidden = C.hist.length > 0; $('#clearHist').hidden = !C.hist.length;
  }
  function press(k) {
    const last = C.expr.slice(-1);
    if (k === 'AC') { C.expr = ''; C.justEq = false; return paint(); }
    if (k === 'BS') { if (C.justEq) { C.expr = ''; C.justEq = false; } else C.expr = C.expr.slice(0, -1); return paint(); }
    if (k === '=') {
      if (!C.expr) return;
      const v = tryEval(C.expr);
      if (v === null) { outEl.textContent = 'Error'; outEl.classList.add('err'); return; }
      pushHist(C.expr, v); C.expr = String(clean10(v)); C.justEq = true;
      exprEl.innerHTML = esc(C.hist[0].e) + ' ='; outEl.textContent = showNum(v);
      outEl.classList.remove('err'); outEl.classList.remove('pop'); void outEl.offsetWidth; outEl.classList.add('pop');
      return;
    }
    if (/[0-9.]/.test(k)) {
      if (C.justEq) { C.expr = ''; C.justEq = false; }
      if (k === '.') { const seg = C.expr.split(/[+−×÷()%]/).pop(); if (seg.includes('.')) return; if (!seg) C.expr += '0'; }
      if (last === ')' || last === '%') C.expr += '×';
      C.expr += k;
    } else if (isOp(k)) {
      C.justEq = false;
      if (!C.expr) { if (k === '−') C.expr = '−'; return paint(); }
      if (isOp(last) || last === '(') { if (last === '(' && k !== '−') return; C.expr = last === '(' ? C.expr + k : C.expr.slice(0, -1) + k; }
      else C.expr += k;
    } else if (k === '%') {
      C.justEq = false; if (!/[0-9)%]/.test(last)) return; C.expr += '%';
    } else if (k === '(') {
      if (C.justEq) { C.expr = ''; C.justEq = false; }
      if (/[0-9.)%]/.test(last)) C.expr += '×'; C.expr += '(';
    } else if (k === ')') {
      C.justEq = false; if (balance(C.expr) <= 0 || !/[0-9)%]/.test(last)) return; C.expr += ')';
    }
    paint();
  }
  $('#keys').addEventListener('click', e => { const b = e.target.closest('.k'); if (b) press(b.dataset.k); });
  $('#gstRates').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    C.rate = +b.dataset.r; $$('#gstRates button').forEach(x => x.classList.toggle('on', x === b));
  });
  document.addEventListener('click', e => {
    const g = e.target.closest('[data-gst]'); if (!g) return;
    const v = tryEval(C.expr); if (v === null) return toast('Enter an amount first', true);
    const r = round2(g.dataset.gst === 'add' ? v * (1 + C.rate / 100) : v / (1 + C.rate / 100));
    pushHist(`${showNum(v)} ${g.dataset.gst === 'add' ? '+' : '−'} ${C.rate}% GST`, r);
    C.expr = String(r); C.justEq = true; exprEl.innerHTML = esc(C.hist[0].e); outEl.textContent = showNum(r);
    outEl.classList.remove('pop'); void outEl.offsetWidth; outEl.classList.add('pop');
  });
  $('#histList').addEventListener('click', e => {
    const b = e.target.closest('[data-h]'); if (!b) return;
    const h = C.hist[+b.dataset.h]; C.expr = String(clean10(h.r)); C.justEq = false; paint(true);
  });
  $('#clearHist').addEventListener('click', () => { C.hist = []; store.set('sre_calc_hist', []); renderHist(); });
  document.addEventListener('keydown', e => {
    if (!$('#calculator').classList.contains('active') || e.ctrlKey || e.metaKey || e.altKey) return;
    if ($$('.overlay').some(o => !o.hidden)) return;
    const map = { '*': '×', '/': '÷', '-': '−', Enter: '=', '=': '=', Backspace: 'BS', Escape: 'AC', Delete: 'AC', x: '×', X: '×' };
    const k = map[e.key] || e.key;
    if (/^[0-9.+−×÷%()=]$/.test(k) || k === 'BS' || k === 'AC') {
      e.preventDefault(); press(k);
      const btn = $(`.k[data-k="${k}"]`); if (btn) { btn.classList.add('press'); setTimeout(() => btn.classList.remove('press'), 110); }
    }
  });
  renderHist(); paint();

  /* ---------- init ---------- */
  $('#invDate').value = todayISO();
  renderAllSelects();
  renderItems();
  showView(viewFromHash(), false);

  // test hook (harmless in production)
  window.__SR = { S, evaluate, buildPdf, collect, amountWords, buildCertPdf, certData };
})();
