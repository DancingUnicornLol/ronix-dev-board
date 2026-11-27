/* Ronix Dev Board. Plain JS, no build step. */
(() => {
  'use strict';

  const CFG = Object.assign({ syncUrl: '', pollMs: 2500, liveMs: 30000, proxy: 'roproxy.com' }, window.RONIX_BOARD || {});
  const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);
  if (LOCAL) {
    const p = new URLSearchParams(location.search).get('sync');
    if (p !== null) CFG.syncUrl = p;
  }
  const SYNC = String(CFG.syncUrl || '').replace(/\/+$/, '');

  /* ---------- storage that never throws ---------- */
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } }
  };

  const STATUS = [
    { id: 'todo', label: 'Not started' },
    { id: 'wip', label: 'Working' },
    { id: 'test', label: 'Testing' },
    { id: 'done', label: 'Finished' }
  ];
  const FILTERS = [
    { id: 'all', label: 'All' }, { id: 'todo', label: 'Not started' }, { id: 'wip', label: 'Working' },
    { id: 'test', label: 'Testing' }, { id: 'done', label: 'Finished' }
  ];

  let DATA = null;
  const byId = new Map();
  const state = new Map(Object.entries(SYNC ? {} : store.get('rdb.local', {})));
  const pending = new Map();
  let rev = 0;
  let log = SYNC ? [] : store.get('rdb.locallog', []);
  let me = store.get('rdb.me', '');
  let code = store.get('rdb.code', '');
  const live = {};
  let hist = {};
  let liveSource = 'saved snapshot';
  const ui = { filter: store.get('rdb.filter', 'all'), q: '' };
  const open = new Set(store.get('rdb.open', []));
  const cards = new Map();
  let syncMode = SYNC ? 'connecting' : 'local';

  /* ---------- helpers ---------- */
  const $ = (id) => document.getElementById(id);
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) for (const k in attrs) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
    return el;
  }
  function svg(markup, cls) {
    const t = document.createElement('template');
    t.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"${cls ? ` class="${cls}"` : ''}>${markup}</svg>`;
    return t.content.firstChild;
  }
  const ICON = {
    play: '<path d="M7 4.5v15l13-7.5z"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    chev: '<path d="m6 9 6 6 6-6"/>'
  };
  function fmt(n) {
    if (n == null || isNaN(n)) return '0';
    if (n >= 1e9) return (n / 1e9).toFixed(n >= 1e10 ? 0 : 1).replace(/\.0$/, '') + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e5 ? 0 : 1).replace(/\.0$/, '') + 'K';
    return String(n);
  }
  const full = (n) => Number(n || 0).toLocaleString('en-US');
  function ago(ts) {
    if (!ts) return '';
    const s = Math.max(0, (Date.now() - ts) / 1000);
    if (s < 45) return 'just now';
    if (s < 3600) return Math.round(s / 60) + 'm ago';
    if (s < 86400) return Math.round(s / 3600) + 'h ago';
    return Math.round(s / 86400) + 'd ago';
  }
  const daysSince = (d) => (Date.now() - new Date(d + 'T00:00:00Z').getTime()) / 86400000;
  const niceDate = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const initial = (s) => (String(s || '?').trim()[0] || '?').toUpperCase();

  let toastT = 0;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg; t.hidden = false;
    t.style.animation = 'none'; void t.offsetWidth; t.style.animation = '';
    clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 2800);
  }

  /* ---------- shared state ---------- */
  const K = (uid, part) => `${uid}:${part}`;
  const getE = (k) => pending.get(k) || state.get(k);
  const getV = (k) => { const e = getE(k); return e ? e.v : undefined; };

  function saveLocal() {
    if (SYNC) return;
    store.set('rdb.local', Object.fromEntries(state));
    store.set('rdb.locallog', log.slice(0, 60));
  }

  function setV(k, v) {
    const uid = Number(k.split(':')[0]);
    const entry = { v: String(v), by: me || 'Someone', at: Date.now() };
    if (SYNC) {
      pending.set(k, entry);
      push(k, entry);
    } else {
      state.set(k, entry);
      log.unshift(Object.assign({ k }, entry));
      saveLocal();
      renderActivity();
    }
    updateCard(uid);
    renderStats();
  }

  async function push(k, entry) {
    try {
      const r = await fetch(SYNC + '/set', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Team-Code': code },
        body: JSON.stringify({ k, v: entry.v, by: entry.by })
      });
      if (r.status === 401) {
        pending.delete(k); code = ''; store.set('rdb.code', '');
        setSync('ro'); updateCard(Number(k.split(':')[0])); renderStats();
        toast('That team code was not accepted. Enter it again to tick.');
        return;
      }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      const p = pending.get(k);
      if (p && p.at === entry.at) pending.delete(k);
      if (j.item) state.set(k, { v: j.item.v, by: j.item.by, at: j.item.at });
      if (j.rev && j.rev > rev + 1) poll(); else if (j.rev) rev = Math.max(rev, j.rev);
      setSync('live');
    } catch (e) {
      setSync('off');
    }
  }

  async function poll() {
    if (!SYNC || document.hidden) return;
    try {
      const r = await fetch(`${SYNC}/state?since=${rev}`, { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      const touched = new Set();
      for (const it of j.items || []) {
        state.set(it.k, { v: it.v, by: it.by, at: it.at });
        touched.add(Number(String(it.k).split(':')[0]));
      }
      if (Array.isArray(j.log)) { log = j.log; renderActivity(); }
      rev = Math.max(rev, j.rev || 0);
      touched.forEach(updateCard);
      if (touched.size) renderStats();
      setSync(code ? 'live' : 'ro');
      for (const [k, e] of pending) push(k, e);
    } catch (e) {
      setSync('off');
    }
  }

  function setSync(mode) {
    syncMode = mode;
    const p = $('syncPill');
    p.className = 'pill sync ' + ({ live: 'live', local: 'local', off: 'off', ro: 'ro', connecting: '' }[mode] || '');
    p.querySelector('.lbl').textContent = {
      live: 'Live', local: 'This device only', off: 'Reconnecting', ro: 'Tap to unlock', connecting: 'Connecting'
    }[mode] || mode;
  }

  /* ---------- name and team code ---------- */
  function modal(title, bodyEls, actions) {
    $('mTitle').textContent = title;
    $('mBody').replaceChildren(...bodyEls);
    $('mActions').replaceChildren(...actions);
    $('modal').hidden = false;
    const first = $('modal').querySelector('input, button');
    if (first) setTimeout(() => first.focus(), 60);
  }
  const closeModal = () => { $('modal').hidden = true; };

  function askName(then) {
    const inp = h('input', { type: 'text', maxlength: '24', placeholder: 'Your name', value: me || '' });
    const done = () => {
      const n = inp.value.trim().slice(0, 24);
      if (!n) { inp.focus(); return; }
      me = n; store.set('rdb.me', me); renderWho(); closeModal();
      if (then) then();
    };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(); });
    modal('What is your name?', [
      h('p', { text: 'It shows next to everything you tick, so Draig knows who did what.' }),
      h('div', { class: 'choice' },
        h('button', { class: 'btn', type: 'button', onclick: () => { inp.value = 'Draig'; done(); } }, 'Draig'),
        h('button', { class: 'btn', type: 'button', onclick: () => { inp.value = 'Developer'; done(); } }, 'Developer')),
      inp
    ], [
      h('button', { class: 'btn', type: 'button', onclick: closeModal }, 'Cancel'),
      h('button', { class: 'btn gold', type: 'button', onclick: done }, 'Save')
    ]);
  }

  function askCode(then) {
    const inp = h('input', { type: 'password', maxlength: '80', placeholder: 'Team code', autocomplete: 'off' });
    const err = h('div', { class: 'err' });
    const done = async () => {
      const c = inp.value.trim();
      if (!c) { inp.focus(); return; }
      err.textContent = 'Checking...';
      try {
        const r = await fetch(SYNC + '/auth', { method: 'POST', headers: { 'X-Team-Code': c } });
        if (r.status === 401) { err.textContent = 'That code is not right.'; return; }
        if (!r.ok) throw new Error();
        code = c; store.set('rdb.code', c); closeModal(); setSync('live'); toast('Unlocked. Your ticks now show for everyone.');
        if (then) then();
      } catch (e) { err.textContent = 'Could not reach the board server. Try again.'; }
    };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(); });
    modal('Enter the team code', [
      h('p', { text: 'Draig gave you this code. You only type it once on this device.' }),
      inp, err
    ], [
      h('button', { class: 'btn', type: 'button', onclick: closeModal }, 'Cancel'),
      h('button', { class: 'btn gold', type: 'button', onclick: done }, 'Unlock')
    ]);
  }

  function canEdit(then) {
    if (!me) { askName(() => canEdit(then)); return false; }
    if (SYNC && !code) { askCode(then); return false; }
    return true;
  }
  const renderWho = () => { $('whoPill').querySelector('.lbl').textContent = me || 'Your name'; };

  /* ---------- progress ---------- */
  function gameProgress(g) {
    let done = 0, total = 0;
    for (const gr of g.groups) for (const it of gr.items) { total++; if (getV(K(g.universeId, 'f:' + it.id)) === '1') done++; }
    return { done, total, pct: total ? Math.round(done / total * 100) : 0 };
  }
  const statusOf = (g) => getV(K(g.universeId, 'status')) || 'todo';
  const playersOf = (g) => (live[g.universeId] && live[g.universeId].playing != null) ? live[g.universeId].playing : g.playing;
  const visitsOf = (g) => (live[g.universeId] && live[g.universeId].visits != null) ? live[g.universeId].visits : g.visits;

  function renderStats() {
    if (!DATA) return;
    let fd = 0, ft = 0, fin = 0;
    for (const g of DATA.games) {
      const p = gameProgress(g); fd += p.done; ft += p.total;
      if (statusOf(g) === 'done') fin++;
    }
    $('sGames').textContent = DATA.games.length;
    $('sFeat').textContent = `${fd}/${ft}`;
    $('sShip').textContent = `${fin}/${DATA.games.length}`;
    const pct = ft ? Math.round(fd / ft * 100) : 0;
    $('sBar').style.width = pct + '%';
    $('sPct').textContent = pct + '% of all features done';
    const counts = { all: DATA.games.length, todo: 0, wip: 0, test: 0, done: 0 };
    for (const g of DATA.games) counts[statusOf(g)]++;
    $('filter').querySelectorAll('[data-count]').forEach((s) => { s.textContent = counts[s.dataset.count]; });
  }

  /* ---------- segmented controls ---------- */
  function seg(el, items, current, onPick, counts) {
    el.replaceChildren();
    const thumb = h('span', { class: 'thumb' });
    el.append(...items.map((it) => h('button', {
      type: 'button', 'data-s': it.id, 'aria-pressed': String(it.id === current), onclick: () => onPick(it.id)
    }, it.label, counts ? h('span', { class: 'count', 'data-count': it.id }) : null)), thumb);
    el.dataset.s = current;
    requestAnimationFrame(() => moveThumb(el));
  }
  function moveThumb(el) {
    const b = el.querySelector('button[aria-pressed="true"]');
    const t = el.querySelector('.thumb');
    if (!b || !t || !b.offsetWidth) return;
    t.style.width = b.offsetWidth + 'px';
    t.style.transform = `translateX(${b.offsetLeft}px)`;
  }
  function setSeg(el, id) {
    el.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.s === id)));
    el.dataset.s = id;
    moveThumb(el);
  }

  /* ---------- sparkline ---------- */
  function spark(uid) {
    const pts = (hist[uid] || []).slice(-96);
    if (pts.length < 3) return null;
    const w = 84, hgt = 22;
    const vals = pts.map((p) => p[1]);
    const mn = Math.min(...vals), mx = Math.max(...vals), rg = mx - mn || 1;
    const d = pts.map((p, i) => (i ? 'L' : 'M') + (i / (pts.length - 1) * w).toFixed(1) + ' ' + (hgt - 2 - (p[1] - mn) / rg * (hgt - 4)).toFixed(1)).join(' ');
    const t = document.createElement('template');
    t.innerHTML = `<svg class="spark" viewBox="0 0 ${w} ${hgt}" aria-label="Players over the last two days"><path class="a" d="${d} L${w} ${hgt} L0 ${hgt} Z"/><path class="l" d="${d}"/></svg>`;
    return t.content.firstChild;
  }

  /* ---------- copy ---------- */
  function copy(text, btn) {
    const lbl = btn.querySelector('span');
    const ok = () => { const old = lbl.textContent; btn.classList.add('ok'); lbl.textContent = 'Copied'; setTimeout(() => { btn.classList.remove('ok'); lbl.textContent = old; }, 1400); };
    const fallback = () => {
      const ta = h('textarea', { style: 'position:fixed;opacity:0' }); ta.value = text; document.body.append(ta); ta.select();
      try { document.execCommand('copy'); ok(); } catch (e) { toast(text); }
      ta.remove();
    };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok, fallback);
    else fallback();
  }

  /* ---------- cards ---------- */
  function buildCard(g, rank) {
    const uid = g.universeId;
    const refs = { checks: new Map(), whos: new Map(), groupCounts: [] };
    const total = g.groups.reduce((n, gr) => n + gr.items.length, 0);

    refs.thumb = h('img', { class: 'thumb', src: g.thumb || g.icon || 'logo.png', alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
    refs.thumb.addEventListener('error', () => { refs.thumb.src = (g.thumb && refs.thumb.src !== g.thumb) ? g.thumb : 'logo.png'; });
    refs.icon = h('img', { class: 'icon', src: g.icon || 'logo.png', alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
    refs.icon.addEventListener('error', () => { refs.icon.src = 'logo.png'; });
    refs.liveChip = h('span', { class: 'chip live', title: 'Players right now' }, h('span', { class: 'dot' }), h('span', { class: 'n' }));

    const media = h('div', { class: 'media' },
      refs.thumb,
      h('div', { class: 'chips-top' },
        h('div', { class: 'chips-l' },
          h('span', { class: 'chip ' + (rank <= 3 ? 'p1' : 'p3'), text: '#' + rank }),
          daysSince(g.created) <= 45 ? h('span', { class: 'chip new', text: 'New game' }) : null,
          g.unverified ? h('span', { class: 'chip warn', text: 'Check in game first' }) : null),
        refs.liveChip),
      h('div', { class: 'title-row' }, refs.icon,
        h('div', null, h('h2', { text: g.name }), h('p', { text: `by ${g.creator}` })))
    );

    refs.visits = h('b');
    refs.sparkSlot = h('span', { class: 'm' });
    const meta = h('div', { class: 'meta' },
      h('span', { class: 'm' }, 'Released ', h('b', { text: niceDate(g.created) })),
      h('span', { class: 'm' }, 'Visits ', refs.visits),
      refs.sparkSlot
    );

    refs.bar = h('span', { class: 'fill' });
    refs.progTxt = h('span');
    refs.progLast = h('span');
    refs.status = h('div', { class: 'seg status', role: 'group', 'aria-label': 'Status' });
    seg(refs.status, STATUS, statusOf(g), (s) => { if (canEdit(() => setV(K(uid, 'status'), s))) setV(K(uid, 'status'), s); });

    const copyP = h('button', { class: 'btn', type: 'button', title: 'Copy the place id', onclick: () => copy(String(g.placeId), copyP) }, svg(ICON.copy), h('span', { text: 'Copy place id' }));
    const actions = h('div', { class: 'actions' },
      h('a', { class: 'btn gold', href: `https://www.roblox.com/games/${g.placeId}`, target: '_blank', rel: 'noopener noreferrer' }, svg(ICON.play), 'Open game'),
      copyP);

    // what to build
    const groups = g.groups.map((gr) => {
      const cnt = h('span');
      refs.groupCounts.push({ el: cnt, gr });
      const items = gr.items.map((it) => {
        const k = K(uid, 'f:' + it.id);
        const cb = h('input', { type: 'checkbox', 'aria-label': it.text });
        cb.addEventListener('change', () => {
          const want = cb.checked;
          const act = () => {
            setV(k, want ? '1' : '0');
            if (want && statusOf(g) === 'todo') setV(K(uid, 'status'), 'wip');
          };
          if (canEdit(act)) act(); else cb.checked = !want;
        });
        const who = h('span', { class: 'who' });
        refs.checks.set(k, cb); refs.whos.set(k, who);
        return h('label', { class: 'item' }, cb,
          h('span', { class: 'box' }, svg(ICON.check)),
          h('span', { class: 't' },
            h('span', { class: 'ft' }, it.text, it.proven ? null : h('span', { class: 'tag', text: 'Check in game' })),
            h('span', { class: 'how', text: it.how }),
            who));
      });
      return h('div', { class: 'group' }, h('h3', null, gr.name, cnt), ...items);
    });

    const tipLines = g.tips.slice();
    if (g.scripts) tipLines.push(`Every feature here is already done by at least one of the ${g.scripts} public scripts for this game, so it is possible.`);
    const about = h('div', { class: 'about', text: g.description || 'No description on Roblox.' });
    const aboutBtn = h('button', { class: 'about-btn', type: 'button', onclick: () => {
      const o = about.classList.toggle('open');
      aboutBtn.textContent = o ? 'Hide the Roblox description' : 'Read the Roblox description';
    } }, 'Read the Roblox description');

    refs.note = h('textarea', { placeholder: 'Remote names, problems, what to test next...', maxlength: '2000', id: 'n' + uid });
    let noteT = 0;
    refs.note.addEventListener('input', () => {
      clearTimeout(noteT);
      noteT = setTimeout(() => { if (canEdit(() => setV(K(uid, 'note'), refs.note.value))) setV(K(uid, 'note'), refs.note.value); }, 900);
    });
    refs.last = h('div', { class: 'last' });
    const copyU = h('button', { class: 'btn small', type: 'button', onclick: () => copy(String(uid), copyU) }, svg(ICON.copy), h('span', { text: 'Universe id ' + uid }));

    refs.details = h('div', { class: 'details' },
      h('div', { class: 'callout' }, h('b', { text: 'Good to know' }), h('ul', { class: 'tips' }, ...tipLines.map((t) => h('li', { text: t })))),
      ...groups,
      h('div', { class: 'field' }, h('label', { for: 'n' + uid, text: 'Notes for Draig' }), refs.note),
      about, aboutBtn,
      h('div', { class: 'foot-row' }, refs.last, copyU)
    );
    const isOpen = open.has(uid);
    refs.details.hidden = !isOpen;
    refs.moreLbl = h('span');
    refs.more = h('button', { class: 'toggle-more', type: 'button', 'aria-expanded': String(isOpen), onclick: () => {
      const now = refs.details.hidden;
      refs.details.hidden = !now;
      refs.more.setAttribute('aria-expanded', String(now));
      setMoreLabel();
      if (now) open.add(uid); else open.delete(uid);
      store.set('rdb.open', [...open]);
    } }, refs.moreLbl, svg(ICON.chev, 'chev'));
    const setMoreLabel = () => { refs.moreLbl.textContent = refs.details.hidden ? `What to build (${total})` : 'Hide the list'; };
    setMoreLabel();

    const root = h('article', { class: 'card glass', 'data-uid': uid },
      media,
      h('div', { class: 'body' },
        meta,
        h('div', { class: 'prog-r' }, h('div', { class: 'prog-txt' }, refs.progTxt, refs.progLast), h('div', { class: 'bar' }, refs.bar)),
        refs.status, actions, refs.more, refs.details));

    if (window.matchMedia && window.matchMedia('(hover: hover)').matches) {
      root.addEventListener('pointermove', (e) => {
        const r = root.getBoundingClientRect();
        root.style.setProperty('--mx', ((e.clientX - r.left) / r.width * 100).toFixed(1) + '%');
        root.style.setProperty('--my', ((e.clientY - r.top) / r.height * 100).toFixed(1) + '%');
      });
    }
    refs.root = root;
    refs.search = (g.name + ' ' + g.creator + ' ' + g.groups.map((gr) => gr.items.map((i) => i.text).join(' ')).join(' ')).toLowerCase();
    cards.set(uid, refs);
    return root;
  }

  function updateCard(uid) {
    const g = byId.get(uid), r = cards.get(uid);
    if (!g || !r) return;
    const p = gameProgress(g);
    r.bar.style.width = p.pct + '%';
    r.progTxt.replaceChildren(h('b', { text: `${p.done} of ${p.total}` }), ' features done');
    const st = statusOf(g);
    setSeg(r.status, st);
    r.root.classList.toggle('done-glow', st === 'done');
    for (const [k, cb] of r.checks) {
      const e = getE(k);
      cb.checked = !!e && e.v === '1';
      r.whos.get(k).textContent = e && e.v === '1' ? `Ticked by ${e.by}, ${ago(e.at)}` : '';
    }
    for (const { el, gr } of r.groupCounts) {
      let d = 0; for (const it of gr.items) if (getV(K(uid, 'f:' + it.id)) === '1') d++;
      el.textContent = `${d}/${gr.items.length}`;
    }
    const note = getV(K(uid, 'note')) || '';
    if (document.activeElement !== r.note && r.note.value !== note) r.note.value = note;
    let latest = null;
    for (const gr of g.groups) for (const it of gr.items) { const e = getE(K(uid, 'f:' + it.id)); if (e && (!latest || e.at > latest.at)) latest = e; }
    for (const part of ['status', 'note']) { const e = getE(K(uid, part)); if (e && (!latest || e.at > latest.at)) latest = e; }
    r.last.textContent = latest ? `Last change by ${latest.by}, ${ago(latest.at)}` : 'Nothing done yet';
    r.progLast.textContent = latest ? ago(latest.at) : '';
    updateLive(uid);
  }

  function updateLive(uid) {
    const g = byId.get(uid), r = cards.get(uid);
    if (!g || !r) return;
    const pl = playersOf(g);
    r.liveChip.querySelector('.n').textContent = fmt(pl) + ' playing';
    r.liveChip.title = full(pl) + ' players right now';
    r.visits.textContent = fmt(visitsOf(g));
    const sp = spark(uid);
    r.sparkSlot.hidden = !sp;
    if (sp) r.sparkSlot.replaceChildren('Players, 2 days ', sp);
  }

  /* ---------- list view ---------- */
  function applyView() {
    const q = ui.q.trim().toLowerCase();
    let shown = 0;
    for (const g of DATA.games) {
      const r = cards.get(g.universeId);
      const vis = (ui.filter === 'all' || statusOf(g) === ui.filter) && (!q || r.search.includes(q));
      r.root.hidden = !vis;
      if (vis) shown++;
    }
    $('empty').hidden = shown > 0;
    store.set('rdb.filter', ui.filter);
    requestAnimationFrame(() => { for (const r of cards.values()) if (!r.root.hidden) moveThumb(r.status); });
  }

  /* ---------- recent changes ---------- */
  function describe(e) {
    const [uidS, ...rest] = String(e.k).split(':');
    const g = byId.get(Number(uidS));
    const part = rest.join(':');
    const game = g ? g.name : 'a game';
    if (part === 'status') {
      const s = STATUS.find((x) => x.id === e.v);
      return [' set ', h('b', { text: game }), ' to ', h('b', { text: s ? s.label : e.v })];
    }
    if (part === 'note') return [' wrote a note on ', h('b', { text: game })];
    if (part.startsWith('f:') && g) {
      const id = part.slice(2);
      let txt = id;
      for (const gr of g.groups) for (const it of gr.items) if (it.id === id) txt = it.text;
      return [e.v === '1' ? ' ticked ' : ' unticked ', h('b', { text: txt }), ' on ', h('b', { text: game })];
    }
    return [' changed ', h('b', { text: game })];
  }

  function renderActivity() {
    const ol = $('actList');
    const items = (log || []).slice(0, 30);
    $('actCount').textContent = items.length ? `${items.length}` : '';
    if (!items.length) { ol.replaceChildren(h('li', { class: 'act-empty', text: 'Nothing yet. Ticks show up here the moment they happen.' })); return; }
    ol.replaceChildren(...items.map((e) => h('li', null,
      h('span', { class: 'av', text: initial(e.by) }),
      h('span', null, h('b', { text: e.by || 'Someone' }), ...describe(e)),
      h('time', { text: ago(e.at) }))));
  }

  /* ---------- live Roblox data ---------- */
  async function loadSnapshot() {
    try {
      const r = await fetch('live.json', { cache: 'no-store' });
      if (r.ok) {
        const j = await r.json();
        for (const [uid, v] of Object.entries(j.games || {})) live[uid] = v;
        if (j.at) liveSource = 'snapshot from ' + ago(j.at * 1000);
      }
    } catch (e) { /* optional */ }
    try {
      const r = await fetch('history.json', { cache: 'no-store' });
      if (r.ok) hist = await r.json();
    } catch (e) { /* optional */ }
  }

  async function loadLive() {
    if (!DATA || document.hidden) return;
    const ids = DATA.games.map((g) => g.universeId).join(',');
    try {
      const r = await fetch(`https://games.${CFG.proxy}/v1/games?universeIds=${ids}`, { cache: 'no-store' });
      if (!r.ok) throw new Error();
      const j = await r.json();
      for (const g of j.data || []) live[g.id] = { playing: g.playing, visits: g.visits };
      $('footLive').textContent = 'Player counts from the Roblox API, updated ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch (e) {
      $('footLive').textContent = 'Roblox API not reachable, showing the ' + liveSource;
    }
    for (const g of DATA.games) updateLive(g.universeId);
  }

  async function loadImages() {
    const ids = DATA.games.map((g) => g.universeId).join(',');
    const base = `https://thumbnails.${CFG.proxy}/v1/games`;
    try {
      const [ic, th] = await Promise.all([
        fetch(`${base}/icons?universeIds=${ids}&returnPolicy=PlaceHolder&size=150x150&format=Png&isCircular=false`).then((r) => r.json()),
        fetch(`${base}/multiget/thumbnails?universeIds=${ids}&countPerUniverse=1&defaults=true&size=768x432&format=Png&isCircular=false`).then((r) => r.json())
      ]);
      for (const x of ic.data || []) { const r = cards.get(x.targetId); if (r && x.imageUrl && x.state === 'Completed') r.icon.src = x.imageUrl; }
      for (const x of th.data || []) {
        const r = cards.get(x.universeId); const t = (x.thumbnails || [])[0];
        if (r && t && t.imageUrl && t.state === 'Completed') r.thumb.src = t.imageUrl;
      }
    } catch (e) { /* saved images stay */ }
  }

  /* ---------- boot ---------- */
  function injectDefs() {
    const t = document.createElement('template');
    t.innerHTML = '<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>' +
      '<linearGradient id="sg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7df0c2"/><stop offset="1" stop-color="#7df0c2" stop-opacity="0"/></linearGradient>' +
      '</defs></svg>';
    document.body.prepend(t.content.firstChild);
  }

  async function boot() {
    injectDefs();
    renderWho();
    setSync(syncMode);
    $('whoPill').addEventListener('click', () => askName());
    $('syncPill').addEventListener('click', () => {
      if (!SYNC) toast('The board server is not connected yet, so ticks are saved on this device only.');
      else if (!code) askCode();
      else toast(syncMode === 'live' ? 'Live. Everyone sees your ticks within a few seconds.' : 'Trying to reach the board server...');
    });
    const how = $('howto');
    how.hidden = !!store.get('rdb.howSeen', false);
    $('howOk').addEventListener('click', () => { how.hidden = true; store.set('rdb.howSeen', true); });
    $('helpPill').addEventListener('click', () => { how.hidden = false; how.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
    $('modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('modal').hidden) closeModal(); });

    const r = await fetch('games.json', { cache: 'no-store' });
    DATA = await r.json();
    for (const g of DATA.games) byId.set(g.universeId, g);
    if (DATA.generated) $('genDate').textContent = 'list from ' + niceDate(DATA.generated);

    await loadSnapshot();
    // most played first, ranked once on load so cards do not jump around while someone works
    DATA.games.sort((a, b) => playersOf(b) - playersOf(a));

    seg($('filter'), FILTERS, ui.filter, (id) => { ui.filter = id; setSeg($('filter'), id); applyView(); }, true);
    let qT = 0;
    $('q').addEventListener('input', (e) => { clearTimeout(qT); qT = setTimeout(() => { ui.q = e.target.value; applyView(); }, 120); });
    $('actToggle').addEventListener('click', () => {
      const ol = $('actList'); const openNow = ol.hidden;
      ol.hidden = !openNow; $('actToggle').setAttribute('aria-expanded', String(openNow));
    });
    window.addEventListener('resize', () => document.querySelectorAll('.seg').forEach(moveThumb));

    const host = $('list');
    DATA.games.forEach((g, i) => host.append(buildCard(g, i + 1)));
    for (const g of DATA.games) updateCard(g.universeId);
    applyView();
    renderStats();
    renderActivity();

    loadLive();
    loadImages();
    setInterval(loadLive, Math.max(10000, CFG.liveMs));
    setInterval(() => { for (const g of DATA.games) updateCard(g.universeId); renderActivity(); }, 60000);

    if (SYNC) {
      poll();
      setInterval(poll, Math.max(1000, CFG.pollMs));
      document.addEventListener('visibilitychange', () => { if (!document.hidden) { poll(); loadLive(); } });
    } else {
      setSync('local');
      window.addEventListener('storage', (e) => {
        if (e.key !== 'rdb.local') return;
        state.clear();
        for (const [k, v] of Object.entries(store.get('rdb.local', {}))) state.set(k, v);
        log = store.get('rdb.locallog', []);
        for (const g of DATA.games) updateCard(g.universeId);
        renderStats(); renderActivity();
      });
    }
  }

  boot().catch((e) => {
    console.error(e);
    $('list').replaceChildren(h('p', { class: 'empty glass', text: 'The board could not load. Refresh the page.' }));
  });
})();
