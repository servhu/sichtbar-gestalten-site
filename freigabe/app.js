(function () {
  'use strict';
  var body = document.body;
  var SLUG = body.getAttribute('data-slug');
  var KNAME = body.getAttribute('data-name') || '';
  var app = document.getElementById('app');
  var BASE = '/freigabe/index.php?k=' + encodeURIComponent(SLUG);
  var D = null, idx = -1, busy = false, geladenAm = Date.now(), sig = '', neuBanner = null;
  var tabs = {}, drafts = {}, termine = {};
  var nameVal = '';
  var prot = null; // Protokoll (wird beim Öffnen geladen)
  try { nameVal = localStorage.getItem('sgf_name') || ''; } catch (e) {}

  // ---------- Hilfsfunktionen ----------
  function api(a, payload) {
    var post = payload !== undefined;
    var opt = { method: post ? 'POST' : 'GET', credentials: 'same-origin', headers: { 'X-Requested-With': 'sgf' } };
    if (post) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(payload); }
    return fetch(BASE + '&a=' + a, opt).then(function (r) {
      return r.json().catch(function () { return { ok: false, message: 'Unerwartete Antwort vom Server.' }; })
        .then(function (j) { j._status = r.status; return j; });
    }, function () { return { ok: false, message: 'Keine Verbindung. Bitte versuche es gleich noch einmal.', _status: 0 }; });
  }
  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      if (!Object.prototype.hasOwnProperty.call(attrs, k)) continue;
      var v = attrs[k];
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { add(el, x); }); return; }
    el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  function mediaUrl(f, v) { return BASE + '&a=medium&f=' + encodeURIComponent(f) + (v ? '&v=' + v : ''); }
  function isoDate(iso) { var p = iso.split('-'); return new Date(+p[0], +p[1] - 1, +p[2], 12, 0, 0); }
  function fmtDate(iso) {
    return isoDate(iso).toLocaleDateString('de-DE', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
  }
  function fmtTs(ts) {
    var d = new Date(ts * 1000);
    return d.toLocaleDateString('de-DE', { weekday: 'long', day: '2-digit', month: '2-digit' }) + ', ' +
      d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' Uhr';
  }
  function plusMinutes(hhmm, m) {
    var p = hhmm.split(':'), t = (+p[0]) * 60 + (+p[1]) + m;
    t = ((t % 1440) + 1440) % 1440;
    return ('0' + Math.floor(t / 60)).slice(-2) + ':' + ('0' + (t % 60)).slice(-2);
  }
  function todayIso() {
    var d = new Date();
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }
  var toastTimer = null;
  function toast(msg, bad) {
    var t = document.getElementById('toast');
    if (!t) { t = h('div', { id: 'toast', role: 'status', 'aria-live': 'polite' }); document.body.appendChild(t); }
    t.className = 'toast show' + (bad ? ' bad' : '');
    t.textContent = msg;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = 'toast'; }, bad ? 6000 : 3500);
  }
  function statusInfo(p) {
    if (p.status === 'frei') return { cls: 'ok', txt: 'Freigegeben' };
    if (p.status === 'zurueck') return { cls: 'warn', txt: 'Zurückgestellt' };
    if (p.geaendert) return { cls: 'chg', txt: 'Geändert – bitte neu prüfen' };
    return { cls: 'open', txt: 'Noch offen' };
  }
  function eff(p) {
    var w = p.wunsch;
    return { datum: w ? w.datum : p.datum, uhr: w ? w.uhr : p.uhr, wunsch: !!w };
  }
  function scrollTop() { window.scrollTo(0, 0); }

  // Wortweiser Vergleich: Liste aus ['=', text], ['-', gelöscht], ['+', neu]
  function wdTokens(t) { return String(t || '').split(/(\s+)/).filter(function (x) { return x !== ''; }); }
  function wordDiff(a, b) {
    var x = wdTokens(a), y = wdTokens(b), n = x.length, m = y.length;
    if (n * m > 4000000) return [['-', String(a || '')], ['+', String(b || '')]];
    var w = m + 1, L = new Uint16Array((n + 1) * w), i, j;
    for (i = n - 1; i >= 0; i--) for (j = m - 1; j >= 0; j--)
      L[i * w + j] = x[i] === y[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
    var ops = [], same = '', del = '', ins = '';
    function flushChange() { if (del) ops.push(['-', del]); if (ins) ops.push(['+', ins]); del = ''; ins = ''; }
    function flushSame() { if (same) ops.push(['=', same]); same = ''; }
    i = 0; j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && x[i] === y[j]) { flushChange(); same += x[i]; i++; j++; }
      else if (j >= m || (i < n && L[(i + 1) * w + j] >= L[i * w + j + 1])) { flushSame(); del += x[i]; i++; }
      else { flushSame(); ins += y[j]; j++; }
    }
    flushChange(); flushSame();
    return ops;
  }
  // Gespeicherte Markierung [-gelöscht-]{+neu+} wieder in eine Liste verwandeln
  function parseMarks(str) {
    var ops = [], re = /\[-([\s\S]*?)-\]|\{\+([\s\S]*?)\+\}/g, last = 0, m;
    str = String(str || '');
    while ((m = re.exec(str))) {
      if (m.index > last) ops.push(['=', str.slice(last, m.index)]);
      ops.push(m[1] !== undefined ? ['-', m[1]] : ['+', m[2]]);
      last = m.index + m[0].length;
    }
    if (last < str.length) ops.push(['=', str.slice(last)]);
    return ops;
  }
  function diffView(ops) {
    var box = h('p', { class: 'diffbox' });
    ops.forEach(function (o) {
      if (o[0] === '=') box.appendChild(document.createTextNode(o[1]));
      else box.appendChild(h(o[0] === '-' ? 'del' : 'ins', { class: o[0] === '-' ? 'dl' : 'in', text: o[1] }));
    });
    return box;
  }

  // ---------- Anmeldung ----------
  function renderLogin(msg) {
    var pw = h('input', { type: 'password', id: 'pw', autocomplete: 'current-password', required: true, 'aria-describedby': 'pwerr', placeholder: 'Passwort' });
    var err = h('p', { class: 'err', id: 'pwerr', role: 'alert', text: msg || '' });
    var btn = h('button', { class: 'btn primary big', type: 'submit', text: 'Öffnen' });
    var form = h('form', { class: 'loginform', method: 'post', action: '#', onsubmit: function (e) {
      e.preventDefault();
      if (!pw.value) { err.textContent = 'Bitte gib das Passwort ein.'; return; }
      btn.disabled = true; err.textContent = '';
      api('login', { passwort: pw.value }).then(function (j) {
        if (j.ok) { load(); } else { btn.disabled = false; err.textContent = j.message || 'Das hat nicht geklappt.'; pw.select(); }
      });
    } },
      h('input', { type: 'text', name: 'username', value: SLUG, autocomplete: 'username', hidden: true, tabindex: '-1', 'aria-hidden': 'true' }),
      h('label', { for: 'pw', text: 'Passwort' }), pw, btn, err);
    app.replaceChildren(
      h('div', { class: 'hero' }, h('div', { class: 'bar' }),
        h('p', { class: 'kicker', text: 'Freigabe' }), h('h1', { text: KNAME }),
        h('p', { class: 'sub', text: 'Hier siehst du die geplanten Beiträge und kannst sie freigeben.' })),
      h('main', { class: 'wrap narrow' }, form,
        h('p', { class: 'small', text: 'Geschützte Seite von sichtbar gestalten. Das Passwort hast du von uns bekommen.' })));
    setTimeout(function () { pw.focus(); }, 50);
  }

  // ---------- Daten laden ----------
  function load(keep, danach) {
    return api('daten').then(function (j) {
      if (j._status === 401) { D = null; renderLogin(''); return; }
      if (!j.ok) { app.replaceChildren(h('main', { class: 'wrap narrow' }, h('p', { class: 'err', text: j.message || 'Die Seite konnte nicht geladen werden.' }))); return; }
      D = j; geladenAm = Date.now(); sig = signatur(j); hideNeu();
      if (!keep) idx = -1;
      if (idx > D.posts.length) idx = D.posts.length;
      if (keep === 'ein') { render(); return; }
      if (danach) { idx = danach(); scrollTop(); }
      render();
    });
  }

  // ---------- Hauptansicht ----------
  function header() {
    var z = D.zahlen, pct = z.gesamt ? Math.round(z.frei / z.gesamt * 100) : 0;
    var parts = [z.frei + ' von ' + z.gesamt + ' freigegeben'];
    if (z.zurueck) parts.push(z.zurueck + ' zurückgestellt');
    return h('header', { class: 'top' }, h('div', { class: 'bar' }),
      h('div', { class: 'wrap topin' },
        D.logo ? h('img', { class: 'logo', src: mediaUrl(D.logo), alt: D.kunde.name }) : h('strong', { class: 'logotxt', text: D.kunde.name }),
        h('div', { class: 'toptext' },
          h('h1', { text: 'Geplante Beiträge' }),
          D.stand ? h('p', { class: 'stand', text: D.stand }) : null,
          h('button', { class: 'refbtn', type: 'button', 'aria-label': 'Seite aktualisieren', onclick: function () { aktualisieren(true); }, text: '↻ Aktualisieren' })),
        h('div', { class: 'prog', 'aria-label': 'Fortschritt' },
          h('div', { class: 'progbar' }, h('span', { style: 'width:' + pct + '%' })),
          h('p', { text: parts.join(' · ') }))));
  }
  function stepNav() {
    var n = h('nav', { class: 'steps wrap', 'aria-label': 'Beiträge' });
    n.appendChild(h('button', { class: 'step home' + (idx === -1 ? ' cur' : ''), type: 'button', 'aria-label': 'Startseite', 'aria-current': idx === -1 ? 'step' : null, onclick: function () { go(-1); }, text: '⌂' }));
    n.appendChild(h('button', { class: 'step cal' + (idx === -3 ? ' cur' : ''), type: 'button', 'aria-label': 'Kalender', 'aria-current': idx === -3 ? 'step' : null, onclick: function () { go(-3); }, text: '▦' }));
    function stepBtn(i) {
      var p = D.posts[i], s = statusInfo(p);
      return h('button', { class: 'step ' + s.cls + (i === idx ? ' cur' : ''), type: 'button', 'aria-label': (p.label || 'Beitrag') + ': ' + p.titel + ', ' + s.txt,
        'aria-current': i === idx ? 'step' : null, onclick: function () { go(i); }, text: String(i + 1) });
    }
    seqOffen().forEach(function (i) { n.appendChild(stepBtn(i)); });
    n.appendChild(h('button', { class: 'step sum' + (idx === D.posts.length ? ' cur' : ''), type: 'button', 'aria-label': 'Übersicht und Abschluss',
      'aria-current': idx === D.posts.length ? 'step' : null, onclick: function () { go(D.posts.length); }, text: '☰' }));
    var fr = seqFrei();
    if (fr.length) {
      var g = h('div', { class: 'stepfrei', role: 'group', 'aria-label': 'Schon freigegeben' }, h('span', { class: 'sflbl', 'aria-hidden': 'true', text: '✓' }));
      fr.forEach(function (i) { g.appendChild(stepBtn(i)); });
      n.appendChild(g);
    }
    return n;
  }
  // Offene und freigegebene Beiträge laufen getrennt: Weiter/Zurück bleibt in der eigenen Gruppe.
  function isFrei(p) { return p.status === 'frei'; }
  function seqOffen() { var r = []; D.posts.forEach(function (p, i) { if (!isFrei(p)) r.push(i); }); return r; }
  function seqFrei() { var r = []; D.posts.forEach(function (p, i) { if (isFrei(p)) r.push(i); }); return r; }
  function nachbar(dir) {
    var last = D.posts.length;
    if (idx === -2 || idx === -4) return dir < 0 ? -1 : null;
    if (idx < 0) { var o = seqOffen(); return dir > 0 ? (o.length ? o[0] : last) : null; }
    if (idx >= last) { var o2 = seqOffen(); return dir < 0 ? (o2.length ? o2[o2.length - 1] : -1) : null; }
    var seq = isFrei(D.posts[idx]) ? seqFrei() : seqOffen(), k = seq.indexOf(idx);
    if (dir > 0) return k + 1 < seq.length ? seq[k + 1] : last;
    return k > 0 ? seq[k - 1] : -1;
  }
  function naechsterOffener(von) {
    var o = seqOffen();
    for (var k = 0; k < o.length; k++) if (o[k] > von) return o[k];
    return o.length ? o[0] : D.posts.length;
  }
  function blaettern(dir) { var n = nachbar(dir); if (n !== null) go(n); }
  function posText() {
    var last = D.posts.length;
    if (idx === -2) return 'Neue Inhalte';
    if (idx === -3) return 'Kalender';
    if (idx === -4) return 'Protokoll';
    if (idx < 0) return 'Start';
    if (idx >= last) return 'Übersicht';
    var frei = isFrei(D.posts[idx]), seq = frei ? seqFrei() : seqOffen();
    return (frei ? 'Freigegeben ' : 'Offen ') + (seq.indexOf(idx) + 1) + ' von ' + seq.length;
  }
  function bottomBar() {
    return h('div', { class: 'bottombar' }, h('div', { class: 'wrap bbin' },
      h('button', { class: 'btn ghost', type: 'button', disabled: nachbar(-1) === null, onclick: function () { blaettern(-1); }, 'aria-label': 'Zurück', text: '← Zurück' }),
      h('span', { class: 'pos', text: posText() }),
      h('button', { class: 'btn ghost', type: 'button', disabled: nachbar(1) === null, onclick: function () { blaettern(1); }, 'aria-label': 'Weiter', text: 'Weiter →' })));
  }
  function render() {
    var main = idx === -2 ? renderEinreichen() : idx === -3 ? renderKalender() : idx === -4 ? renderProtokoll() : (idx < 0 ? renderStart() : (idx < D.posts.length ? renderPost(D.posts[idx]) : renderSummary()));
    var cp = idx >= 0 && idx < D.posts.length ? D.posts[idx] : null;
    document.body.classList.toggle('ist-frei', !!(cp && cp.status === 'frei' && !cp.geaendert));
    app.replaceChildren(header(), stepNav(), main, footer(), bottomBar());
  }
  function go(i) {
    if (i < -4 || i > D.posts.length) return;
    saveDraft();
    idx = i; render(); scrollTop();
  }
  function footer() {
    return h('footer', { class: 'foot wrap' },
      D.fusszeile ? h('p', { text: D.fusszeile }) : null,
      h('p', {}, h('button', { class: 'link', type: 'button', text: 'Protokoll', onclick: openProtokoll }), ' · ',
        h('a', { href: '/impressum.html', target: '_blank', rel: 'noopener', text: 'Impressum' }), ' · ',
        h('a', { href: '/datenschutz.html', target: '_blank', rel: 'noopener', text: 'Datenschutz' }), ' · ',
        h('button', { class: 'link', type: 'button', text: 'Abmelden', onclick: function () { api('logout', {}).then(function () { D = null; renderLogin(''); }); } })));
  }

  // ---------- Beitrag ----------
  function saveDraft() {
    if (!D || idx < 0) return;
    if (idx >= D.posts.length) { var g = document.getElementById('gtext'); if (g) drafts.allgemein = g.value; return; }
    var t = document.getElementById('ctext');
    if (t) drafts[D.posts[idx].id] = t.value;
  }
  function lightbox(src, isVideo) {
    var ov = h('div', { class: 'lb', role: 'dialog', 'aria-label': 'Großansicht', tabindex: '-1' },
      h('button', { class: 'lbx', type: 'button', 'aria-label': 'Schließen', text: '✕' }), h('img', { src: src, alt: 'Großansicht' }));
    function close() { ov.remove(); document.removeEventListener('keydown', onkey); }
    function onkey(e) { if (e.key === 'Escape') close(); }
    ov.addEventListener('click', close); document.addEventListener('keydown', onkey);
    document.body.appendChild(ov);
  }
  var IGI = {
    heart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16.8 3.9c-2 0-3.6 1.1-4.8 2.9-1.2-1.8-2.8-2.9-4.8-2.9C4.4 3.9 2.3 6.1 2.3 9c0 5.2 7.9 10.6 9.7 11.7 1.8-1.1 9.7-6.5 9.7-11.7 0-2.9-2.1-5.1-4.9-5.1z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
    comment: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.7 16.7A9.6 9.6 0 1 0 17 20.4L22 22z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
    share: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22 3 9.2 10.1M22 3l-7 18-5.8-10.9L2 3.1z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
    save: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 21 12 14.4 4 21V3h16z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
    more: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>'
  };
  function icon(n, cls) { var sp = h('span', { class: cls || 'igic' }); sp.innerHTML = IGI[n]; return sp; }
  function prof(p) { var pr = (p && p.profil) || D.profil || {}; return { name: pr.name || '', bild: pr.bild || '' }; }
  function avatar(small, p) {
    var pr = prof(p);
    return h('span', { class: 'igav' + (small ? ' sm' : '') }, pr.bild ? h('img', { src: mediaUrl(pr.bild), alt: '' }) : null);
  }
  // Text wie bei Instagram: #Hashtags und @Namen blau, E-Mail-Adressen nicht
  function igText(el, txt) {
    var re = /(^|[\s(])([#@][\wÄÖÜäöüß.]*[\wÄÖÜäöüß])/g, last = 0, m;
    while ((m = re.exec(txt))) {
      var st = m.index + m[1].length;
      add(el, txt.slice(last, st));
      add(el, h('span', { class: 'igtag', text: m[2] }));
      last = st + m[2].length;
    }
    add(el, txt.slice(last));
  }
  var openCap = {};
  var editCap = {}; // Beitrag-ID -> Text im Bearbeitungsfeld
  function igCaption(p) {
    var pr = prof(p), full = p.caption || '', lim = 110;
    var firstBreak = full.indexOf('\n');
    var cut = full.length > lim || firstBreak > -1;
    var isOpen = openCap[p.id] || !cut;
    var shown = full;
    if (!isOpen) shown = (firstBreak > -1 && firstBreak <= lim) ? full.slice(0, firstBreak) : full.slice(0, lim).replace(/\s+\S*$/, '');
    var cap = h('p', { class: 'igcap' }, h('strong', { class: 'igname', text: pr.name }), ' ');
    igText(cap, shown);
    if (!isOpen) {
      add(cap, ' … ');
      add(cap, h('button', { class: 'igmore', type: 'button', text: 'mehr', onclick: function () { saveDraft(); openCap[p.id] = true; render(); } }));
    }
    return cap;
  }
  function igDate(p) {
    var d = isoDate(eff(p).datum);
    return d.toLocaleDateString('de-DE', { day: 'numeric', month: 'long' });
  }
  function textBlock(p) {
    var sec = h('section', { class: 'textbox fulltext' }, h('h3', { text: 'Der komplette Text zum Beitrag' }));
    var kannEdit = !isFrei(p);
    if (kannEdit && editCap[p.id] !== undefined) {
      var ta = h('textarea', { class: 'captionedit', rows: '12', maxlength: '2200', 'aria-label': 'Text des Beitrags bearbeiten' });
      ta.value = editCap[p.id];
      ta.addEventListener('input', function () { editCap[p.id] = ta.value; });
      sec.appendChild(h('p', { class: 'small', text: 'Ändere den Text direkt hier. Eine neue Zeile bleibt eine neue Zeile. Danach auf „Text speichern“ tippen und den Beitrag freigeben.' }));
      sec.appendChild(ta);
      sec.appendChild(h('div', { class: 'tbtns' },
        h('button', { class: 'btn ok', type: 'button', text: 'Text speichern', onclick: function () {
          if (!ta.value.trim()) { toast('Der Text darf nicht leer sein.', true); return; }
          send('text', { post: p.id, caption: ta.value }, 'Text gespeichert. Du kannst den Beitrag jetzt freigeben.'); } }),
        h('button', { class: 'btn ghost', type: 'button', text: 'Abbrechen', onclick: function () { delete editCap[p.id]; render(); } })));
      if (!nameVal) sec.appendChild(whoPicker(false));
      return sec;
    }
    var full = h('p', { class: 'caption' }); igText(full, p.caption || '');
    sec.appendChild(h('p', { class: 'small', text: 'Bei Instagram ist er zuerst gekürzt und klappt mit „mehr“ auf. Bitte lies hier einmal alles.' }));
    sec.appendChild(full);
    if (p.text_geaendert) {
      sec.appendChild(h('p', { class: 'small textchg', text: '✎ Text geändert' + (p.text_von ? ' von ' + p.text_von : '') + (p.text_ts ? ' · ' + fmtTs(p.text_ts) : '') + '. Diese Fassung wird gepostet.' }));
      var dv = h('details', { class: 'tdiff' }, h('summary', { text: 'Änderungen am Text anzeigen' }),
        h('p', { class: 'small difflegend' }, h('del', { class: 'dl', text: 'Rot durchgestrichen' }), ' = entfernt, ', h('ins', { class: 'in', text: 'grün' }), ' = neu, im Vergleich zu unserem Originaltext.'),
        diffView(wordDiff(p.caption_orig || '', p.caption || '')));
      sec.appendChild(dv);
    }
    if (kannEdit) {
      sec.appendChild(h('div', { class: 'tbtns' },
        h('button', { class: 'btn ghost', type: 'button', text: '✎ Text bearbeiten', onclick: function () { saveDraft(); editCap[p.id] = p.caption || ''; render(); } }),
        p.text_geaendert ? h('button', { class: 'link', type: 'button', text: 'Auf unseren Originaltext zurücksetzen', onclick: function () {
          if (confirm('Deine Änderungen am Text verwerfen und unseren Originaltext wiederherstellen?')) send('text', { post: p.id, caption: p.caption_orig }, 'Originaltext wiederhergestellt.'); } }) : null));
    }
    return sec;
  }
  function mediaBlock(p) {
    var list = p.bilder || [];
    if (!list.length) return h('div');
    var cur = tabs[p.id] || 0; if (cur >= list.length) cur = 0;
    var b = list[cur], pr = prof(p);
    var box = h('div', { class: 'media' });
    if (list.length > 1) {
      var tb = h('div', { class: 'tabs', role: 'tablist' });
      list.forEach(function (x, i) {
        tb.appendChild(h('button', { class: 'tab' + (i === cur ? ' on' : ''), role: 'tab', 'aria-selected': i === cur ? 'true' : 'false', type: 'button', text: x.label,
          onclick: function () { saveDraft(); tabs[p.id] = i; render(); } }));
      });
      box.appendChild(tb);
    }
    var visual;
    if (b.typ === 'video') {
      visual = h('video', { src: mediaUrl(b.datei, b.v) + '#t=0.1', controls: true, playsinline: true, preload: 'metadata', 'aria-label': p.titel });
    } else {
      visual = h('img', { src: mediaUrl(b.datei, b.v), alt: 'Vorschau ' + b.label + ': ' + p.titel, loading: 'lazy', tabindex: '0', title: 'Zum Vergrößern tippen',
        onclick: function () { lightbox(mediaUrl(b.datei, b.v)); }, onkeydown: function (e) { if (e.key === 'Enter') lightbox(mediaUrl(b.datei, b.v)); } });
    }
    if (b.format === 'f916' && b.typ !== 'video') {
      // Story wie bei Instagram
      box.appendChild(h('div', { class: 'igstory' }, visual,
        h('div', { class: 'igsttop' }, h('div', { class: 'igprog' }, h('span')),
          h('div', { class: 'igsthead' }, avatar(true, p), h('strong', { text: pr.name }), h('span', { class: 'igago', text: 'Vorschau' })))));
      box.appendChild(h('p', { class: 'small center', text: 'So erscheint die Story · zum Vergrößern aufs Bild tippen' }));
      return box;
    }
    var card = h('article', { class: 'igpost', 'aria-label': 'Vorschau wie bei Instagram' },
      h('header', { class: 'ighead' }, avatar(false, p), h('strong', { class: 'igname', text: pr.name }), icon('more', 'igic igdots')),
      h('div', { class: 'igmedia ' + (b.typ === 'video' ? 'vid' : (b.format || 'f45')) }, visual),
      h('div', { class: 'igact' }, icon('heart'), icon('comment'), icon('share'), h('span', { class: 'igsp' }), icon('save')),
      igCaption(p),
      h('p', { class: 'igdate', text: igDate(p) }));
    box.appendChild(card);
    box.appendChild(h('p', { class: 'small center', text: b.typ === 'video' ? 'So erscheint der Beitrag bei Instagram' : 'So erscheint der Beitrag bei Instagram · Bild antippen zum Vergrößern' }));
    box.appendChild(textBlock(p));
    if (p.hinweis) box.appendChild(h('p', { class: 'small note', text: p.hinweis }));
    extraBlocks(p).forEach(function (x) { box.appendChild(x); });
    return box;
  }
  // Zusätze je Beitrag: Text für den WhatsApp-Kanal (nur lesen) und Hinweise/Quellen
  function extraBlocks(p) {
    var out = [];
    if (p.wa) out.push(h('section', { class: 'textbox fulltext' }, h('h3', { text: 'Text für den WhatsApp-Kanal' }), h('p', { class: 'caption', text: p.wa })));
    if (p.notizen && p.notizen.length) out.push(h('details', { class: 'note notizen' }, h('summary', { text: p.notizen_titel || 'Hinweise und Quellen' }),
      h('ul', {}, p.notizen.map(function (t) { return h('li', { text: t }); }))));
    return out;
  }
  function kundenInfo() {
    var k = D.kundeninfo;
    if (!k || !k.punkte || !k.punkte.length) return null;
    return h('section', { class: 'kinfo' }, h('h3', { text: k.titel || 'Von dir bereitgestellte Informationen:' }),
      h('ul', {}, k.punkte.map(function (t) { return h('li', { text: t }); })));
  }
  function terminBlock(p, nurLesen) {
    var bz = p.bestzeit || {};
    var e = eff(p), off = p.story_uhr ? (parseInt(p.story_uhr.slice(0, 2), 10) * 60 + parseInt(p.story_uhr.slice(3), 10)) - (parseInt(p.uhr.slice(0, 2), 10) * 60 + parseInt(p.uhr.slice(3), 10)) : 0;
    var line = fmtDate(e.datum) + ' · ca. ' + e.uhr + ' Uhr';
    var sub = p.story_uhr ? 'Die Story folgt ca. um ' + plusMinutes(e.uhr, off) + ' Uhr.' : '';
    var dIn = h('input', { type: 'date', id: 'tdate', min: todayIso(), value: (termine[p.id] && termine[p.id].d) || e.datum, required: true });
    var tIn = h('input', { type: 'time', id: 'ttime', value: (termine[p.id] && termine[p.id].t) || e.uhr, required: true });
    function keep() { termine[p.id] = { d: dIn.value, t: tIn.value }; }
    dIn.addEventListener('input', keep); tIn.addEventListener('input', keep);
    var det = h('details', { class: 'tdet' }, h('summary', { text: 'Anderen Tag oder andere Uhrzeit wählen' }),
      h('div', { class: 'trow' }, h('label', {}, 'Datum', dIn), h('label', {}, 'Uhrzeit', tIn)),
      h('div', { class: 'tbtns' },
        h('button', { class: 'btn ghost', type: 'button', text: 'Termin speichern', onclick: function () {
          if (!dIn.value || !tIn.value) { toast('Bitte Datum und Uhrzeit wählen.', true); return; }
          send('aktion', { post: p.id, aktion: 'termin', datum: dIn.value, uhr: tIn.value }, 'Termin gespeichert.'); } }),
        e.wunsch ? h('button', { class: 'link', type: 'button', text: 'Zurück zu unserem Vorschlag', onclick: function () {
          delete termine[p.id]; send('aktion', { post: p.id, aktion: 'termin', datum: '', uhr: '' }, 'Wieder unser Vorschlag.'); } }) : null),
      h('p', { class: 'small', text: 'Wenn du den Termin änderst, speichern wir ihn für diesen Beitrag. Danach gibst du den Beitrag mit dem neuen Termin frei.' }));
    if (e.wunsch) det.open = true;
    if (nurLesen) return h('section', { class: 'termin' },
      h('h3', { text: 'Wann geht der Beitrag raus?' }),
      h('p', { class: 'tnow' }, h('span', { class: 'ico', 'aria-hidden': 'true', text: '📅' }), h('strong', { text: line }),
        h('span', { class: 'chip ok', text: 'Freigegeben' })),
      sub ? h('p', { class: 'small', text: sub }) : null);
    return h('section', { class: 'termin' },
      h('h3', { text: 'Wann geht der Beitrag raus?' }),
      h('p', { class: 'tnow' }, h('span', { class: 'ico', 'aria-hidden': 'true', text: '📅' }), h('strong', { text: line }),
        h('span', { class: 'chip ' + (e.wunsch ? 'chg' : (bz.top ? 'best' : 'open')), text: e.wunsch ? 'Dein Wunsch' : (bz.top ? 'Bester Zeitpunkt' : 'Unser Vorschlag') })),
      sub ? h('p', { class: 'small', text: sub }) : null,
      bz.text ? h('div', { class: 'bestz' }, h('p', {}, h('span', { 'aria-hidden': 'true', text: '📊 ' }), h('strong', { text: 'Ermittelt aus euren Instagram-Daten: ' }), bz.text),
        (!e.wunsch && bz.alt && bz.alt.length) ? h('div', { class: 'bzrow' }, bz.alt.map(function (u) {
          return h('button', { class: 'btn ghost sm', type: 'button', text: u + ' Uhr wählen', onclick: function () {
            send('aktion', { post: p.id, aktion: 'termin', datum: p.datum, uhr: u }, 'Termin gespeichert: ' + u + ' Uhr.'); } }); })) : null) : null,
      p.termin_vorbei ? h('p', { class: 'err', role: 'status', text: 'Dieser Termin ist schon vorbei. Bitte wähle unten einen neuen Tag und eine neue Uhrzeit.' }) : null,
      e.wunsch ? h('p', { class: 'small', text: 'Unser Vorschlag war: ' + fmtDate(p.datum) + ', ca. ' + p.uhr + ' Uhr.' }) : (D.termin_hinweis ? h('p', { class: 'small', text: D.termin_hinweis }) : null),
      det);
  }
  var AKT = { freigeben: 'bei der Freigabe', zurueckstellen: 'beim Zurückstellen' };
  function thread(list) {
    if (!list || !list.length) return null;
    var w = h('div', { class: 'thread', 'aria-label': 'Bisherige Nachrichten' });
    list.forEach(function (k) {
      w.appendChild(h('div', { class: 'msg ' + (k.art === 'wir' ? 'wir' : 'du') },
        h('p', { class: 'mmeta', text: (k.art === 'wir' ? 'sichtbar gestalten' : (k.name || D.kunde.name || 'Kunde')) + (AKT[k.aktion] ? ' · ' + AKT[k.aktion] : '') + ' · ' + fmtTs(k.ts) }),
        h('p', { class: 'mtext', text: k.text })));
    });
    return w;
  }
  function setName(v) { nameVal = v; try { localStorage.setItem('sgf_name', v); } catch (e) {} }
  function whoPicker(big) {
    var list = D.personen || [], other = nameVal && list.indexOf(nameVal) < 0;
    var inp = h('input', { type: 'text', maxlength: '60', placeholder: 'Anderer Name', autocomplete: 'name', value: other ? nameVal : '', 'aria-label': 'Anderer Name' });
    inp.addEventListener('input', function () { setName(inp.value.trim()); document.querySelectorAll('.who .chipbtn').forEach(function (b) { b.classList.remove('on'); b.setAttribute('aria-pressed', 'false'); }); });
    return h('div', { class: 'who' + (big ? ' big' : ''), id: big ? 'who-start' : null },
      h('p', { class: 'wholbl', text: nameVal ? 'Du schreibst als:' : 'Wer bist du? Bitte einmal auswählen:' }),
      h('div', { class: 'whorow' }, list.map(function (n) {
        return h('button', { class: 'chipbtn' + (nameVal === n ? ' on' : ''), type: 'button', 'aria-pressed': nameVal === n ? 'true' : 'false', text: n, onclick: function () { saveDraft(); setName(n); render(); } });
      }), inp));
  }
  function send(a, payload, okmsg, danach) {
    if (busy) return;
    if (!payload.name) payload.name = nameVal;
    if (!payload.name) {
      toast('Bitte wähle zuerst aus, wer du bist.', true);
      var w = document.querySelector('.decide .who, .summary .who, .who'); if (w) { w.scrollIntoView({ behavior: 'smooth', block: 'center' }); w.classList.add('pulse'); setTimeout(function () { w.classList.remove('pulse'); }, 1600); }
      return;
    }
    busy = true; saveDraft();
    var btns = document.querySelectorAll('button'); btns.forEach(function (b) { b.disabled = true; });
    api(a, payload).then(function (j) {
      busy = false;
      if (j._status === 401) { D = null; renderLogin('Bitte melde dich neu an.'); return; }
      if (!j.ok) { toast(j.message || 'Das hat nicht geklappt.', true); render(); return; }
      if (payload.post && payload.text) delete drafts[payload.post];
      if (payload.post && payload.caption !== undefined) delete editCap[payload.post];
      toast(okmsg || 'Gesendet, danke!');
      load(true, danach);
    });
  }
  function introBox() {
    var seen = false;
    try { seen = localStorage.getItem('sgf_intro') === '1'; localStorage.setItem('sgf_intro', '1'); } catch (e) {}
    return h('details', { class: 'note intro', open: !seen }, h('summary', { text: 'So geht es' }), h('p', { text: D.intro }));
  }
  function postRow(p, i) {
    var s = statusInfo(p), e = eff(p);
    return h('li', {}, h('button', { class: 'row', type: 'button', onclick: function () { go(i); } },
      h('span', { class: 'rn', text: String(i + 1) }),
      h('span', { class: 'rt' }, h('strong', { text: (p.label ? p.label + ': ' : '') + p.titel }),
        h('small', { text: fmtDate(e.datum) + ' · ca. ' + e.uhr + ' Uhr' + (e.wunsch ? ' (dein Wunsch)' : '') })),
      h('span', { class: 'chip ' + s.cls, text: s.txt })));
  }
  function postLists() {
    var offen = h('ul', { class: 'list' }), frei = h('ul', { class: 'list' }), nO = 0, nF = 0;
    D.posts.forEach(function (p, i) { if (p.status === 'frei') { frei.appendChild(postRow(p, i)); nF++; } else { offen.appendChild(postRow(p, i)); nO++; } });
    return h('div', { class: 'plists' },
      nO ? h('section', { class: 'pl-offen' }, h('h3', { text: 'Bitte noch freigeben (' + nO + ')' }), offen)
         : null,
      nF ? h('details', { class: 'pl-frei' }, h('summary', { text: 'Schon freigegeben (' + nF + ') – zum Ansehen aufklappen' }), frei) : null);
  }
  function einBtn() {
    return h('button', { class: 'btn einreichen', type: 'button', onclick: function () { go(-2); } },
      h('span', { class: 'einplus', 'aria-hidden': 'true', text: '+' }),
      h('span', {}, h('strong', { text: 'Neue Inhalte einreichen' }), h('small', { text: 'Text, Fotos und Videos für neue Beiträge schicken' })));
  }
  var ein = { text: '', files: [] };
  function mb(b) { return (b / 1048576).toLocaleString('de-DE', { maximumFractionDigits: 1 }) + ' MB'; }
  var EIN_OK = /\.(jpe?g|png|webp|heic|heif|mp4|mov|m4v)$/i, EIN_MAX = 500 * 1048576, TEIL = 4 * 1048576;
  function hexId() { var a = new Uint8Array(8); crypto.getRandomValues(a); return Array.prototype.map.call(a, function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); }
  function sendeTeil(u, n, ext, file, teil, von) {
    var blob = file.slice(teil * TEIL, Math.min(file.size, (teil + 1) * TEIL));
    var url = BASE + '&a=einreichen_teil&u=' + u + '&n=' + n + '&ext=' + ext + '&teil=' + teil + '&von=' + von + '&gr=' + file.size;
    return fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'X-Requested-With': 'sgf', 'Content-Type': 'application/octet-stream' }, body: blob })
      .then(function (r) { return r.json().catch(function () { return { ok: false, message: 'Unerwartete Antwort vom Server.' }; }).then(function (j) { j._status = r.status; return j; }); },
        function () { return { ok: false, message: 'Keine Verbindung.', _status: 0 }; });
  }
  function renderEinreichen() {
    var ta = h('textarea', { id: 'etext', rows: '5', maxlength: '4000', placeholder: 'Was ist auf den Fotos oder Videos zu sehen? Wann und wo war das? Gibt es etwas, das wir unbedingt erwähnen sollen?', 'aria-label': 'Text zu den neuen Inhalten' });
    ta.value = ein.text; ta.addEventListener('input', function () { ein.text = ta.value; });
    var inp = h('input', { type: 'file', id: 'efiles', multiple: true, accept: 'image/*,video/*,.heic,.heif,.mov', class: 'vh' });
    var liste = h('ul', { class: 'eliste' });
    function zeigeListe() {
      liste.replaceChildren();
      ein.files.forEach(function (f, i) {
        liste.appendChild(h('li', {}, h('span', { class: 'ename', text: (/^video/.test(f.type) || /\.(mp4|mov|m4v)$/i.test(f.name) ? '🎬 ' : '🖼️ ') + f.name }), h('small', { text: mb(f.size) }),
          h('button', { class: 'link', type: 'button', 'aria-label': f.name + ' entfernen', text: 'Entfernen', onclick: function () { ein.files.splice(i, 1); zeigeListe(); } })));
      });
    }
    inp.addEventListener('change', function () {
      var bad = [];
      Array.prototype.forEach.call(inp.files, function (f) {
        if (!EIN_OK.test(f.name)) bad.push(f.name + ' (Dateityp)');
        else if (f.size > EIN_MAX) bad.push(f.name + ' (über 500 MB)');
        else if (ein.files.length < 30) ein.files.push(f);
      });
      inp.value = '';
      if (bad.length) toast('Nicht möglich: ' + bad.join(', '), true);
      zeigeListe();
    });
    zeigeListe();
    var bar = h('div', { class: 'eprog', hidden: true }, h('div', { class: 'progbar' }, h('span', { style: 'width:0%' })), h('p', { class: 'small', text: '' }));
    var sendBtn = h('button', { class: 'btn ok big', type: 'button', text: 'Absenden', onclick: function () {
      if (busy) return;
      if (!nameVal) { toast('Bitte wähle zuerst aus, wer du bist.', true); var w = document.querySelector('.who'); if (w) { w.scrollIntoView({ behavior: 'smooth', block: 'center' }); w.classList.add('pulse'); setTimeout(function () { w.classList.remove('pulse'); }, 1600); } return; }
      if (!ein.text.trim() && !ein.files.length) { toast('Bitte schreibe einen Text oder wähle Fotos oder Videos aus.', true); return; }
      busy = true; sendBtn.disabled = true; bar.hidden = false;
      var u = hexId(), files = ein.files.slice(), gesamt = files.reduce(function (a, f) { return a + f.size; }, 0) || 1, fertig = 0;
      var span = bar.querySelector('span'), txt = bar.querySelector('p');
      function fehler(m) { busy = false; sendBtn.disabled = false; bar.hidden = true; toast(m || 'Das Hochladen hat nicht geklappt. Bitte versuche es noch einmal.', true); }
      function datei(n) {
        if (n >= files.length) return abschluss();
        var f = files[n], ext = f.name.split('.').pop().toLowerCase(), von = Math.max(1, Math.ceil(f.size / TEIL));
        function teil(t, versuch) {
          txt.textContent = 'Datei ' + (n + 1) + ' von ' + files.length + ' wird hochgeladen … ' + Math.round(fertig / gesamt * 100) + ' %';
          return sendeTeil(u, n, ext, f, t, von).then(function (j) {
            if (j._status === 401) { D = null; busy = false; renderLogin('Bitte melde dich neu an.'); return; }
            if (!j.ok) { if (j._status === 0 && versuch < 3) return new Promise(function (r) { setTimeout(r, 2000); }).then(function () { return teil(t, versuch + 1); }); return fehler(j.message); }
            fertig += Math.min(TEIL, f.size - t * TEIL); span.style.width = Math.round(fertig / gesamt * 100) + '%';
            if (t + 1 < von) return teil(t + 1, 0);
            return datei(n + 1);
          });
        }
        return teil(0, 0);
      }
      function abschluss() {
        txt.textContent = 'Fast fertig …';
        api('einreichen', { u: u, text: ein.text.trim(), name: nameVal, dateien: files.map(function (f, n) { return { n: n, ext: f.name.split('.').pop().toLowerCase(), name: f.name }; }) }).then(function (j) {
          busy = false;
          if (!j.ok) return fehler(j.message);
          ein = { text: '', files: [] };
          toast('Danke! Wir haben eure Inhalte bekommen.');
          load('ein');
        });
      }
      datei(0);
    } });
    var vorher = (D.einreichungen || []).slice().reverse();
    return h('main', { class: 'wrap einreichen-seite', id: 'main' },
      h('p', { class: 'kicker', text: 'Neue Inhalte' }),
      h('h2', { text: 'Neue Inhalte einreichen' }),
      h('p', { class: 'lead', text: 'Habt ihr neue Fotos, Videos oder Ideen für Beiträge? Schickt sie uns hier. Wir machen daraus Beiträge und legen sie euch danach wieder hier zur Freigabe hin.' }),
      h('section', { class: 'decide' },
        h('label', { class: 'lbl', for: 'etext', text: 'Euer Text (Stichworte reichen)' }), ta,
        h('label', { class: 'btn ghost efile', for: 'efiles' }, h('span', { 'aria-hidden': 'true', text: '📎 ' }), 'Fotos oder Videos auswählen'), inp,
        h('p', { class: 'small', text: 'Bis zu 30 Dateien, je höchstens 500 MB. Fotos als JPG, PNG oder HEIC, Videos als MP4 oder MOV. Lange Videos dauern etwas, bitte die Seite so lange offen lassen.' }),
        liste, whoPicker(false), bar, sendBtn),
      vorher.length ? h('section', { class: 'note' }, h('h3', { text: 'Schon von euch geschickt' }),
        h('ul', { class: 'evorher' }, vorher.map(function (e) {
          return h('li', {}, h('strong', { text: fmtTs(e.ts) + (e.name ? ' · ' + e.name : '') }), h('span', { text: ' · ' + e.anzahl + (e.anzahl === 1 ? ' Datei' : ' Dateien') }),
            e.text ? h('p', { text: e.text }) : null);
        }))) : null);
  }
  // Schon veröffentlichte Beiträge (Kalendertermin vorbei), vom Server automatisch aussortiert
  function archivBox() {
    var A = D.archiv || [];
    if (!A.length) return null;
    var stTxt = { frei: 'freigegeben', zurueck: 'zurückgestellt' };
    return h('details', { class: 'note archiv' }, h('summary', { text: 'Schon veröffentlicht (' + A.length + ')' }),
      h('p', { class: 'small', text: 'Diese Beiträge sind schon draußen. Sie werden automatisch hier einsortiert, sobald der letzte Termin vorbei ist.' }),
      h('ul', {}, A.map(function (a) {
        var t = a.ende.split(' ');
        return h('li', {}, h('strong', { text: fmtDate(t[0]) + ' · ' + t[1] + ' Uhr' }), ' · ' + (a.label ? a.label + ': ' : '') + a.titel,
          a.status === 'frei' ? null : h('small', { class: 'archst', text: ' (' + (stTxt[a.status] || 'ohne Tipp im Portal') + ')' }));
      })));
  }
  function keineOffen() { return D.posts.length > 0 && seqOffen().length === 0; }
  function allesFreiBox() {
    if (!keineOffen()) return null;
    return h('section', { class: 'allesfrei', role: 'status' },
      h('p', { class: 'afh' }, h('span', { 'aria-hidden': 'true', text: '✓ ' }), 'Aktuell sind keine Freigaben nötig.'),
      h('p', { text: 'Alle ' + D.posts.length + ' Beiträge sind freigegeben und eingeplant. Vielen Dank! Sobald es neue Beiträge gibt, melden wir uns bei euch.' }));
  }
  function firstOpen() { return naechsterOffener(-1); }
  function renderStart() {
    var S = D.start || {}, z = D.zahlen, pr = prof();
    var ig = h('button', { class: 'kanal ig', type: 'button', onclick: function () { go(-3); }, 'aria-label': 'Instagram: Kalender und Beiträge ansehen' },
      h('span', { class: 'klogo iglogo', 'aria-hidden': 'true' }),
      h('span', { class: 'ktext' }, h('strong', { text: S.kanal_titel || 'Instagram' }), h('span', { class: 'khandle', text: S.handle !== undefined ? S.handle : (pr.name ? '@' + pr.name : '') }),
        h('span', { class: 'kstand', text: keineOffen() ? 'Aktuell keine Freigaben nötig · ' + z.frei + ' Beiträge freigegeben' : z.gesamt + ' Beiträge zur Freigabe · ' + z.frei + ' freigegeben' + (z.zurueck ? ' · ' + z.zurueck + ' zurückgestellt' : '') })),
      h('span', { class: 'kgo', text: 'Kalender ansehen →' }));
    var st = S.statistik;
    var stat = (st && st.werte && st.werte.length) ? h('section', { class: 'kstat', 'aria-label': 'Kurz-Statistik Instagram' },
      h('h3', { text: st.titel || 'Kurz-Statistik' }),
      h('div', { class: 'kgrid' }, st.werte.map(function (w) {
        return h('div', { class: 'kval' }, h('strong', { text: w.zahl }), h('span', { text: w.label }), w.zusatz ? h('small', { text: w.zusatz }) : null);
      })),
      st.stand ? h('p', { class: 'small', text: st.stand }) : null) : null;
    var fb = h('div', { class: 'kanal fb aus', 'aria-disabled': 'true' },
      h('span', { class: 'klogo fblogo', 'aria-hidden': 'true', text: 'f' }),
      h('span', { class: 'ktext' }, h('strong', { text: 'Facebook' }),
        h('span', { class: 'kstand', text: S.facebook || 'Die Instagram-Beiträge werden genauso auch auf der Facebook-Seite gepostet.' })));
    return h('main', { class: 'wrap start', id: 'main' },
      allesFreiBox(),
      keineOffen() ? einBtn() : null,
      h(keineOffen() ? 'details' : 'section', { class: 'note intro' }, h(keineOffen() ? 'summary' : 'h2', { text: 'So funktioniert die Freigabe' }), h('p', { text: D.intro }),
        (S.schritte && S.schritte.length) ? h('ol', { class: 'schritte' }, S.schritte.map(function (t) { return h('li', { text: t }); })) : null),
      whoPicker(true),
      kundenInfo(),
      h('h2', { class: 'kanaele', text: 'Deine Kanäle' }),
      ig, postLists(), archivBox(), keineOffen() ? null : einBtn(), stat, fb);
  }

  // ---------- Instagram-Kalender: nur definitiv freigegebene Beiträge ----------
  var calM = null, calSel = null;
  function kalEintraege() {
    var out = [], kal = D.kalender || [], hat = {};
    kal.forEach(function (e) {
      var pi = -1; D.posts.forEach(function (p, i) { if (p.id === e.post) pi = i; });
      if (pi < 0 || !isFrei(D.posts[pi])) return;
      if (e.typ !== 'Story') hat[e.post] = true;
      out.push({ datum: e.datum, uhr: e.uhr, typ: e.typ, post: D.posts[pi], pi: pi, plan: true });
    });
    D.posts.forEach(function (p, i) {
      if (!isFrei(p) || hat[p.id]) return;
      var e = eff(p); out.push({ datum: e.datum, uhr: e.uhr, typ: 'Beitrag', post: p, pi: i, plan: false });
    });
    out.sort(function (a, b) { return (a.datum + a.uhr) < (b.datum + b.uhr) ? -1 : 1; });
    return out;
  }
  function kalWer(p) {
    return 'Freigegeben' + (p.status_ts ? ' am ' + fmtTs(p.status_ts) : '') + (p.status_name ? ' von ' + p.status_name : '');
  }
  function renderKalender() {
    var E = kalEintraege(), pr = prof();
    var heute = todayIso();
    if (!calM) {
      var first = null; E.forEach(function (e) { if (!first && e.datum >= heute) first = e.datum; });
      var b = (first || (E[0] && E[0].datum) || heute).split('-'); calM = { y: +b[0], m: +b[1] - 1 };
    }
    var y = calM.y, m = calM.m, pre = '' + y + '-' + ('0' + (m + 1)).slice(-2) + '-';
    var byDay = {}; E.forEach(function (e) { if (e.datum.indexOf(pre) === 0) (byDay[e.datum] = byDay[e.datum] || []).push(e); });
    var first0 = new Date(y, m, 1, 12), lead = (first0.getDay() + 6) % 7, nd = new Date(y, m + 1, 0).getDate();
    var grid = h('div', { class: 'calgrid', role: 'grid' });
    ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].forEach(function (w) { grid.appendChild(h('div', { class: 'calwd', text: w })); });
    for (var k = 0; k < lead; k++) grid.appendChild(h('div', { class: 'calday leer' }));
    for (var d = 1; d <= nd; d++) (function (d) {
      var iso = pre + ('0' + d).slice(-2), L = byDay[iso] || [];
      var nb = L.filter(function (e) { return e.typ !== 'Story'; }).length, ns = L.length - nb;
      var cell = h('button', { class: 'calday' + (L.length ? ' has' : '') + (iso === heute ? ' heute' : '') + (calSel === iso ? ' sel' : ''), type: 'button',
        'aria-label': fmtDate(iso) + (L.length ? ': ' + nb + ' Beiträge, ' + ns + ' Storys' : ''), onclick: function () { calSel = calSel === iso ? null : iso; render(); } },
        h('span', { class: 'cdn', text: String(d) }),
        nb ? h('span', { class: 'cb', text: '▣ ' + nb }) : null, ns ? h('span', { class: 'cs', text: '● ' + ns }) : null);
      grid.appendChild(cell);
    })(d);
    var mname = new Date(y, m, 1, 12).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
    var nav = h('div', { class: 'calnav' },
      h('button', { class: 'btn ghost sm', type: 'button', 'aria-label': 'Vorheriger Monat', text: '←', onclick: function () { calM = { y: m ? y : y - 1, m: m ? m - 1 : 11 }; calSel = null; render(); } }),
      h('strong', { class: 'calmon', text: mname }),
      h('button', { class: 'btn ghost sm', type: 'button', 'aria-label': 'Nächster Monat', text: '→', onclick: function () { calM = { y: m < 11 ? y : y + 1, m: m < 11 ? m + 1 : 0 }; calSel = null; render(); } }));
    var liste = E.filter(function (e) { return calSel ? e.datum === calSel : e.datum.indexOf(pre) === 0; });
    var agenda = h('ul', { class: 'agenda' });
    var lastD = '';
    liste.forEach(function (e) {
      if (e.datum !== lastD) { lastD = e.datum; agenda.appendChild(h('li', { class: 'agd', text: fmtDate(e.datum) })); }
      var p = e.post;
      var tk = e.typ === 'Story' ? 'story' : e.typ === 'Reel' ? 'reel' : 'beitrag';
      agenda.appendChild(h('li', {}, h('button', { class: 'agrow t-' + tk, type: 'button', onclick: function () { go(e.pi); } },
        h('span', { class: 'agt', text: e.uhr }),
        h('span', { class: 'agx' },
          h('span', { class: 'agchip', text: (tk === 'story' ? '● Story' : tk === 'reel' ? '▣ Reel' : '▣ Beitrag') }),
          h('strong', { text: (p.label ? p.label + ': ' : '') + p.titel }),
          h('small', { text: '✓ ' + kalWer(p) + (e.plan ? ' · eingeplant' : ' · Termin noch nicht eingeplant') })))));
    });
    if (!liste.length) agenda.appendChild(h('li', { class: 'agleer', text: calSel ? 'An diesem Tag steht nichts an.' : 'In diesem Monat sind noch keine freigegebenen Beiträge eingetragen.' }));
    var z = D.zahlen;
    return h('main', { class: 'wrap kalender', id: 'main' },
      h('p', { class: 'kicker', text: 'Instagram' + (pr.name ? ' · @' + pr.name : '') }),
      h('h2', { text: 'Kalender der freigegebenen Beiträge' }),
      h('p', { class: 'lead', text: 'Hier stehen nur Beiträge und Storys, die ihr freigegeben habt. Jeder Eintrag zeigt, wann und von wem die Freigabe kam.' }),
      z.offen ? h('button', { class: 'btn primary', type: 'button', text: z.offen + (z.offen === 1 ? ' Beitrag wartet' : ' Beiträge warten') + ' noch auf Freigabe →', onclick: function () { go(firstOpen()); } }) : h('p', { class: 'kfrei', text: '✓ Alle Beiträge sind freigegeben.' }),
      nav, grid,
      h('p', { class: 'small calleg' }, h('span', { class: 'lg-b', text: '▣ Beitrag' }), ' ', h('span', { class: 'lg-s', text: '● Story' }), ' · Tippe auf einen Tag, um nur diesen Tag zu sehen.'),
      h('h3', { text: calSel ? fmtDate(calSel) : 'Alle Einträge im ' + mname }), agenda);
  }
  function renderFrei(p) {
    var widerruf = h('button', { class: 'btn warn big', type: 'button', text: 'Freigabe widerrufen', onclick: function () {
      send('aktion', { post: p.id, aktion: 'zuruecknehmen', text: '', name: nameVal }, 'Freigabe widerrufen. Der Beitrag ist wieder offen.'); } });
    return h('main', { class: 'wrap post', id: 'main' },
      p.woche ? h('p', { class: 'woche', text: p.woche }) : null,
      h('p', { class: 'kicker', text: p.label || '' }),
      h('h2', { text: p.titel }),
      h('div', { class: 'cols' },
        h('div', { class: 'colm' }, mediaBlock(p)),
        h('div', { class: 'colt' },
          terminBlock(p, true),
          h('section', { class: 'decide frei' }, h('h3', { text: 'Schon freigegeben' }),
            h('div', { class: 'status ok', role: 'status' }, h('strong', { text: '✓ Freigegeben' }),
              p.status_name ? h('span', { text: ' von ' + p.status_name }) : null,
              p.status_ts ? h('span', { text: ' · ' + fmtTs(p.status_ts) }) : null),
            h('p', { class: 'small', text: 'Dieser Beitrag ist fertig und eingeplant. Möchtest du doch noch etwas ändern? Dann widerrufe die Freigabe. Der Beitrag kommt wieder zu den offenen Beiträgen.' }),
            nameVal ? null : whoPicker(false),
            h('div', { class: 'btnrow one' }, widerruf),
            thread(p.kommentare)))));
  }
  function renderPost(p) {
    if (isFrei(p)) return renderFrei(p);
    var s = statusInfo(p);
    var ta = h('textarea', { id: 'ctext', rows: '4', maxlength: '2000', placeholder: 'Was sollen wir ändern? Oder einfach eine Nachricht an uns …', 'aria-label': 'Kommentar oder Änderungswunsch' });
    ta.value = drafts[p.id] || '';
    ta.addEventListener('input', function () { drafts[p.id] = ta.value; });
    var nm = whoPicker(false);
    function pl(extra) { var o = { post: p.id, text: ta.value.trim(), name: nameVal }; for (var k in extra) o[k] = extra[k]; return o; }
    var okBtn = h('button', { class: 'btn ok big', type: 'button', onclick: function () {
      if (editCap[p.id] !== undefined && editCap[p.id] !== (p.caption || '')) { toast('Du hast den Text geändert. Bitte tippe zuerst auf „Text speichern“.', true); return; }
      var hier = idx;
      send('aktion', pl({ aktion: 'freigeben' }), 'Freigegeben, danke!', function () { return naechsterOffener(hier); }); } }, '✓ Freigeben');
    var backBtn = h('button', { class: 'btn warn big', type: 'button', onclick: function () {
      if (!ta.value.trim()) {
        ta.classList.add('need'); ta.focus(); ta.scrollIntoView({ behavior: 'smooth', block: 'center' });
        toast('Bitte schreibe kurz, was wir ändern sollen. Dann tippe noch einmal auf „Zurückstellen“.', true); return;
      }
      send('aktion', pl({ aktion: 'zurueckstellen' }), 'Zurückgestellt. Wir melden uns.'); } }, 'Zurückstellen');
    ta.addEventListener('input', function () { ta.classList.remove('need'); });
    var gruende = h('div', { class: 'grundrow', role: 'group', 'aria-label': 'Schnellauswahl für den Grund' }, h('span', { class: 'small', text: 'Grund wählen:' }),
      ['Anderer Termin', 'Text ändern', 'Bild oder Video ändern', 'Etwas anderes'].map(function (g) {
        return h('button', { class: 'btn ghost sm', type: 'button', text: g, onclick: function () {
          ta.value = ta.value.trim() ? g + ': ' + ta.value.trim() : g + ': '; drafts[p.id] = ta.value; ta.classList.remove('need'); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); } });
      }));
    var comBtn = h('button', { class: 'btn ghost', type: 'button', text: 'Nur Kommentar senden', onclick: function () {
      if (!ta.value.trim()) { toast('Bitte schreibe zuerst einen Text.', true); ta.focus(); return; }
      send('kommentar', pl({}), 'Kommentar gesendet, danke!'); } });
    var banner = h('div', { class: 'status ' + s.cls, role: 'status' },
      h('strong', { text: s.txt }),
      p.status && p.status_name ? h('span', { text: ' von ' + p.status_name }) : null,
      p.status && p.status_ts ? h('span', { text: ' · ' + fmtTs(p.status_ts) }) : null,
      p.geaendert ? h('span', { text: ' · Der Beitrag wurde seit deiner Entscheidung geändert.' }) : null,
      p.status ? h('button', { class: 'link', type: 'button', text: 'Zurücksetzen', onclick: function () { send('aktion', pl({ aktion: 'zuruecknehmen', text: '' }), 'Wieder offen.'); } }) : null);
    return h('main', { class: 'wrap post', id: 'main' },
      p.woche ? h('p', { class: 'woche', text: p.woche }) : null,
      h('p', { class: 'kicker', text: p.label || '' }),
      h('h2', { text: p.titel }),
      h('div', { class: 'cols' },
        h('div', { class: 'colm' }, mediaBlock(p)),
        h('div', { class: 'colt' },
          terminBlock(p),
          h('section', { class: 'decide' }, h('h3', { text: 'Deine Entscheidung' }), banner,
            h('div', { class: 'btnrow' }, okBtn, backBtn),
            h('p', { class: 'small', text: 'Beim Zurückstellen brauchen wir kurz den Grund, damit wir es gleich richtig machen können.' }),
            h('label', { class: 'lbl', for: 'ctext', text: 'Kommentar oder Änderungswunsch (beim Zurückstellen bitte ausfüllen)' }), gruende, ta, nm,
            h('div', { class: 'tbtns' }, comBtn),
            thread(p.kommentare)))));
  }

  // ---------- Protokoll: wer hat wann was freigegeben, geändert oder geschrieben ----------
  function openProtokoll() {
    saveDraft();
    api('protokoll').then(function (j) {
      if (j._status === 401) { D = null; renderLogin('Bitte melde dich neu an.'); return; }
      if (!j.ok) { toast(j.message || 'Das Protokoll konnte nicht geladen werden.', true); return; }
      prot = j.eintraege || []; idx = -4; render(); scrollTop();
    });
  }
  var PWAS = { freigabe: 'hat freigegeben', zurueck: 'hat zurückgestellt', zuruecknahme: 'hat die Freigabe widerrufen (wieder offen)', termin: 'hat den Termin geändert',
    text: 'hat den Text geändert', kommentar: 'hat kommentiert', antwort: 'hat geantwortet', einreichung: 'hat neue Inhalte eingereicht' };
  var PICON = { freigabe: '✓', zurueck: '↩', zuruecknahme: '↺', termin: '📅', text: '✎', kommentar: '💬', antwort: '💬', einreichung: '+' };
  function protDetail(r) {
    var out = [];
    if (r.typ === 'freigabe' && r.termin_datum) {
      out.push(h('p', { class: 'pdet', text: 'Freigegeben wurde: Termin ' + fmtDate(r.termin_datum) + ', ca. ' + r.termin_uhr + ' Uhr (' + (r.termin_art === 'wunsch' ? 'Wunsch des Kunden' : 'unser Vorschlag') + '), Text: ' + (r.textfassung === 'geaendert' ? 'vom Kunden geänderte Fassung' : 'unser Originaltext') + '.' }));
    }
    if (r.typ === 'termin') out.push(h('p', { class: 'pdet', text: r.datum ? 'Neuer Termin: ' + fmtDate(r.datum) + ', ca. ' + r.uhr + ' Uhr' : 'Wieder unser Terminvorschlag.' }));
    if (r.typ === 'text') out.push(r.diff ? h('div', { class: 'pdet' }, diffView(parseMarks(r.diff))) : h('p', { class: 'pdet', text: 'Der Text ist wieder unser Originaltext.' }));
    if (r.typ === 'einreichung' && r.anzahl) out.push(h('p', { class: 'pdet', text: r.anzahl + (r.anzahl === 1 ? ' Datei' : ' Dateien') }));
    if (r.text) out.push(h('p', { class: 'pdet', text: (r.typ === 'zurueck' ? 'Grund: ' : '') + r.text }));
    return out;
  }
  function renderProtokoll() {
    var list = prot || [], lastDay = '', ul = h('ul', { class: 'prot' });
    list.forEach(function (r) {
      var d = new Date(r.ts * 1000), day = d.toLocaleDateString('de-DE', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
      if (day !== lastDay) { lastDay = day; ul.appendChild(h('li', { class: 'pday', text: day })); }
      var wer = r.typ === 'antwort' ? 'sichtbar gestalten' : (r.name || 'Jemand');
      ul.appendChild(h('li', { class: 'pitem t-' + r.typ },
        h('span', { class: 'pic', 'aria-hidden': 'true', text: PICON[r.typ] || '•' }),
        h('div', { class: 'pbody' },
          h('p', { class: 'phead' }, h('strong', { text: wer }), ' ' + (PWAS[r.typ] || r.typ), r.titel ? [' · ', h('em', { text: r.titel })] : null),
          h('p', { class: 'ptime', text: d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' Uhr' }),
          protDetail(r))));
    });
    if (!list.length) ul.appendChild(h('li', { class: 'agleer', text: 'Noch nichts passiert. Sobald ihr Beiträge freigebt oder kommentiert, steht es hier.' }));
    return h('main', { class: 'wrap protokoll', id: 'main' },
      h('p', { class: 'kicker', text: 'Protokoll' }),
      h('h2', { text: 'Was bisher passiert ist' }),
      h('p', { class: 'lead', text: 'Hier steht, wer wann etwas freigegeben, zurückgestellt, geändert oder geschrieben hat. Das Neueste steht oben.' }),
      h('div', { class: 'tbtns noprint' },
        h('button', { class: 'btn ghost', type: 'button', text: '🖨 Drucken oder als PDF speichern', onclick: function () { window.print(); } }),
        h('button', { class: 'btn ghost', type: 'button', text: '← Zur Übersicht', onclick: function () { go(D.posts.length); } })),
      ul);
  }

  // ---------- Übersicht ----------
  function renderSummary() {
    var z = D.zahlen;
    var rows = postLists();
    var gt = h('textarea', { id: 'gtext', rows: '4', maxlength: '2000', placeholder: 'Etwas, das für alle Beiträge gilt? Hier kannst du es uns schreiben.', 'aria-label': 'Allgemeine Nachricht' });
    gt.value = drafts.allgemein || '';
    gt.addEventListener('input', function () { drafts.allgemein = gt.value; });
    var nm = whoPicker(false);
    var all = z.frei === z.gesamt && z.gesamt > 0;
    return h('main', { class: 'wrap summary', id: 'main' },
      h('p', { class: 'kicker', text: 'Übersicht' }),
      h('h2', { text: all ? 'Aktuell sind keine Freigaben nötig' : 'Das ist der Stand' }),
      allesFreiBox(),
      einBtn(),
      h('p', { class: 'small' }, h('button', { class: 'link', type: 'button', text: '📋 Protokoll ansehen: wer hat wann was freigegeben?', onclick: openProtokoll })),
      h('p', { class: 'lead', text: z.frei + ' von ' + z.gesamt + ' freigegeben' + (z.zurueck ? ', ' + z.zurueck + ' zurückgestellt' : '') + (z.offen ? ', ' + z.offen + ' noch offen' : '') + '.' }),
      rows,
      archivBox(),
      kundenInfo(),
      (D.hinweise && D.hinweise.length) ? h('section', { class: 'note' }, h('h3', { text: 'Gut zu wissen' }), h('ul', {}, D.hinweise.map(function (t) { return h('li', { text: t }); }))) : null,
      h('section', { class: 'decide' }, h('h3', { text: 'Nachricht an uns' }), gt, nm,
        h('div', { class: 'tbtns' }, h('button', { class: 'btn primary', type: 'button', text: 'Nachricht senden', onclick: function () {
          if (!gt.value.trim()) { toast('Bitte schreibe zuerst einen Text.', true); gt.focus(); return; }
          var t = gt.value.trim(); drafts.allgemein = '';
          send('kommentar', { post: 'allgemein', text: t, name: nameVal }, 'Nachricht gesendet, danke!'); } })),
        thread(D.allgemein)));
  }

  // ---------- Von selbst aktuell bleiben ----------
  // Fingerabdruck der Daten ohne die Stand-Zeile (die ändert sich bei jedem Abruf).
  function signatur(j) {
    var c = {}; for (var k in j) if (Object.prototype.hasOwnProperty.call(j, k) && k !== 'stand' && k !== '_status') c[k] = j[k];
    try { return JSON.stringify(c); } catch (e) { return String(Date.now()); }
  }
  function hideNeu() { if (neuBanner) { neuBanner.remove(); neuBanner = null; } }
  function zeigeNeu() {
    if (neuBanner) return;
    neuBanner = h('button', { class: 'neubanner', type: 'button', 'aria-live': 'polite', onclick: function () { aktualisieren(true); } },
      h('strong', { text: 'Neu' }), document.createTextNode(' · Tippen zum Laden'));
    document.body.appendChild(neuBanner);
  }
  // Lädt die Daten neu und bleibt beim aktuellen Beitrag. manuell = true: auch beim Tippen, mit Rückmeldung.
  function aktualisieren(manuell) {
    if (!D || busy) return Promise.resolve();
    var ae = document.activeElement;
    if (!manuell && ae && ae.matches && ae.matches('input,textarea,select')) return Promise.resolve();
    saveDraft();
    var oldLen = D.posts.length, curId = (idx >= 0 && idx < oldLen) ? D.posts[idx].id : null, curIdx = idx;
    var btn = document.querySelector('.refbtn'); if (manuell && btn) { btn.disabled = true; btn.textContent = '↻ Lädt …'; }
    return load(true).then(function () {
      if (!D) return;
      if (curId) {
        var ni = -1; D.posts.forEach(function (p, i) { if (p.id === curId) ni = i; });
        idx = ni; // ni < 0: Beitrag inzwischen im Archiv, dann zurück zur Startseite
      } else idx = curIdx >= oldLen ? D.posts.length : curIdx;
      render();
      if (manuell) toast('Aktualisiert.');
    });
  }
  // Still nachsehen, ob es etwas Neues gibt; nur Hinweis zeigen, nichts verschieben.
  var pruefLauf = false;
  function nachsehen() {
    if (document.visibilityState !== 'visible' || !D || busy || pruefLauf || neuBanner) return;
    pruefLauf = true;
    api('daten').then(function (j) {
      pruefLauf = false;
      if (!j || !j.ok || j._status !== 200 || !D) return;
      if (signatur(j) !== sig) zeigeNeu();
    }, function () { pruefLauf = false; });
  }
  setInterval(nachsehen, 60000);
  // Kommt man nach einer Weile zur offenen Seite zurück, werden die Daten still neu geladen (außer beim Tippen).
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible' || !D || busy) return;
    if (Date.now() - geladenAm < 120000) { nachsehen(); return; }
    aktualisieren(false);
  });

  // ---------- Tasten und Wischen ----------
  document.addEventListener('keydown', function (e) {
    if (!D || e.target.matches('input,textarea,select')) return;
    if (e.key === 'ArrowLeft') blaettern(-1); else if (e.key === 'ArrowRight') blaettern(1);
  });
  var tx = 0, ty = 0;
  document.addEventListener('touchstart', function (e) { var t = e.changedTouches[0]; tx = t.clientX; ty = t.clientY; }, { passive: true });
  document.addEventListener('touchend', function (e) {
    if (!D || e.target.closest('textarea,input,video,details,.lb')) return;
    var t = e.changedTouches[0], dx = t.clientX - tx, dy = t.clientY - ty;
    if (Math.abs(dx) > 90 && Math.abs(dy) < 45) blaettern(dx < 0 ? 1 : -1);
  }, { passive: true });

  load();
})();
