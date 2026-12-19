(function () {
  'use strict';
  var body = document.body;
  var SLUG = body.getAttribute('data-slug');
  var KNAME = body.getAttribute('data-name') || '';
  var app = document.getElementById('app');
  var BASE = '/freigabe/index.php?k=' + encodeURIComponent(SLUG);
  var D = null, idx = 0, busy = false;
  var tabs = {}, drafts = {}, termine = {};
  var nameVal = '';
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
  function mediaUrl(f) { return BASE + '&a=medium&f=' + encodeURIComponent(f); }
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
  function load(keep) {
    return api('daten').then(function (j) {
      if (j._status === 401) { D = null; renderLogin(''); return; }
      if (!j.ok) { app.replaceChildren(h('main', { class: 'wrap narrow' }, h('p', { class: 'err', text: j.message || 'Die Seite konnte nicht geladen werden.' }))); return; }
      D = j;
      if (!keep) idx = 0;
      if (idx > D.posts.length) idx = D.posts.length;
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
          D.stand ? h('p', { class: 'stand', text: D.stand }) : null),
        h('div', { class: 'prog', 'aria-label': 'Fortschritt' },
          h('div', { class: 'progbar' }, h('span', { style: 'width:' + pct + '%' })),
          h('p', { text: parts.join(' · ') }))));
  }
  function stepNav() {
    var n = h('nav', { class: 'steps wrap', 'aria-label': 'Beiträge' });
    D.posts.forEach(function (p, i) {
      var s = statusInfo(p);
      n.appendChild(h('button', { class: 'step ' + s.cls + (i === idx ? ' cur' : ''), type: 'button', 'aria-label': (p.label || 'Beitrag') + ': ' + p.titel + ', ' + s.txt,
        'aria-current': i === idx ? 'step' : null, onclick: function () { go(i); }, text: String(i + 1) }));
    });
    n.appendChild(h('button', { class: 'step sum' + (idx === D.posts.length ? ' cur' : ''), type: 'button', 'aria-label': 'Übersicht und Abschluss',
      'aria-current': idx === D.posts.length ? 'step' : null, onclick: function () { go(D.posts.length); }, text: '☰' }));
    return n;
  }
  function bottomBar() {
    var last = D.posts.length;
    return h('div', { class: 'bottombar' }, h('div', { class: 'wrap bbin' },
      h('button', { class: 'btn ghost', type: 'button', disabled: idx === 0, onclick: function () { go(idx - 1); }, 'aria-label': 'Vorheriger Beitrag', text: '← Zurück' }),
      h('span', { class: 'pos', text: idx < last ? 'Beitrag ' + (idx + 1) + ' von ' + last : 'Übersicht' }),
      h('button', { class: 'btn ghost', type: 'button', disabled: idx >= last, onclick: function () { go(idx + 1); }, 'aria-label': 'Nächster Beitrag', text: 'Weiter →' })));
  }
  function render() {
    var main = idx < D.posts.length ? renderPost(D.posts[idx]) : renderSummary();
    app.replaceChildren(header(), stepNav(), main, footer(), bottomBar());
  }
  function go(i) {
    if (i < 0 || i > D.posts.length) return;
    saveDraft();
    idx = i; render(); scrollTop();
  }
  function footer() {
    return h('footer', { class: 'foot wrap' },
      D.fusszeile ? h('p', { text: D.fusszeile }) : null,
      h('p', {}, h('a', { href: '/impressum.html', target: '_blank', rel: 'noopener', text: 'Impressum' }), ' · ',
        h('a', { href: '/datenschutz.html', target: '_blank', rel: 'noopener', text: 'Datenschutz' }), ' · ',
        h('button', { class: 'link', type: 'button', text: 'Abmelden', onclick: function () { api('logout', {}).then(function () { D = null; renderLogin(''); }); } })));
  }

  // ---------- Beitrag ----------
  function saveDraft() {
    if (!D || idx >= D.posts.length) { var g = document.getElementById('gtext'); if (g) drafts.allgemein = g.value; return; }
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
  function mediaBlock(p) {
    var list = p.bilder || [];
    if (!list.length) return h('div');
    var cur = tabs[p.id] || 0; if (cur >= list.length) cur = 0;
    var b = list[cur];
    var box = h('div', { class: 'media' });
    if (list.length > 1) {
      var tb = h('div', { class: 'tabs', role: 'tablist' });
      list.forEach(function (x, i) {
        tb.appendChild(h('button', { class: 'tab' + (i === cur ? ' on' : ''), role: 'tab', 'aria-selected': i === cur ? 'true' : 'false', type: 'button', text: x.label,
          onclick: function () { saveDraft(); tabs[p.id] = i; render(); } }));
      });
      box.appendChild(tb);
    }
    var frame = h('div', { class: 'frame ' + (b.typ === 'video' ? 'vid' : (b.format || 'f45')) });
    if (b.typ === 'video') {
      frame.appendChild(h('video', { src: mediaUrl(b.datei) + '#t=0.1', controls: true, playsinline: true, preload: 'metadata', 'aria-label': p.titel }));
    } else {
      var img = h('img', { src: mediaUrl(b.datei), alt: 'Vorschau ' + b.label + ': ' + p.titel, loading: 'lazy', tabindex: '0', title: 'Zum Vergrößern tippen',
        onclick: function () { lightbox(mediaUrl(b.datei)); }, onkeydown: function (e) { if (e.key === 'Enter') lightbox(mediaUrl(b.datei)); } });
      frame.appendChild(img);
    }
    box.appendChild(frame);
    if (b.typ !== 'video') box.appendChild(h('p', { class: 'small center', text: 'Zum Vergrößern aufs Bild tippen' }));
    return box;
  }
  function terminBlock(p) {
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
    return h('section', { class: 'termin' },
      h('h3', { text: 'Wann geht der Beitrag raus?' }),
      h('p', { class: 'tnow' }, h('span', { class: 'ico', 'aria-hidden': 'true', text: '📅' }), h('strong', { text: line }),
        h('span', { class: 'chip ' + (e.wunsch ? 'chg' : 'open'), text: e.wunsch ? 'Dein Wunsch' : 'Unser Vorschlag' })),
      sub ? h('p', { class: 'small', text: sub }) : null,
      e.wunsch ? h('p', { class: 'small', text: 'Unser Vorschlag war: ' + fmtDate(p.datum) + ', ca. ' + p.uhr + ' Uhr.' }) : (D.termin_hinweis ? h('p', { class: 'small', text: D.termin_hinweis }) : null),
      det);
  }
  function thread(list) {
    if (!list || !list.length) return null;
    var w = h('div', { class: 'thread', 'aria-label': 'Bisherige Nachrichten' });
    list.forEach(function (k) {
      w.appendChild(h('div', { class: 'msg ' + (k.art === 'wir' ? 'wir' : 'du') },
        h('p', { class: 'mmeta', text: (k.art === 'wir' ? 'sichtbar gestalten' : (k.name || 'Du')) + ' · ' + fmtTs(k.ts) }),
        h('p', { class: 'mtext', text: k.text })));
    });
    return w;
  }
  function send(a, payload, okmsg) {
    if (busy) return;
    busy = true; saveDraft();
    var btns = document.querySelectorAll('button'); btns.forEach(function (b) { b.disabled = true; });
    api(a, payload).then(function (j) {
      busy = false;
      if (j._status === 401) { D = null; renderLogin('Bitte melde dich neu an.'); return; }
      if (!j.ok) { toast(j.message || 'Das hat nicht geklappt.', true); render(); return; }
      if (payload.post && payload.text) delete drafts[payload.post];
      toast(okmsg || 'Gesendet, danke!');
      load(true);
    });
  }
  function introBox() {
    var seen = false;
    try { seen = localStorage.getItem('sgf_intro') === '1'; localStorage.setItem('sgf_intro', '1'); } catch (e) {}
    return h('details', { class: 'note intro', open: !seen }, h('summary', { text: 'So geht es' }), h('p', { text: D.intro }));
  }
  function renderPost(p) {
    var s = statusInfo(p);
    var ta = h('textarea', { id: 'ctext', rows: '4', maxlength: '2000', placeholder: 'Was sollen wir ändern? Oder einfach eine Nachricht an uns …', 'aria-label': 'Kommentar oder Änderungswunsch' });
    ta.value = drafts[p.id] || '';
    ta.addEventListener('input', function () { drafts[p.id] = ta.value; });
    var nm = h('input', { type: 'text', id: 'cname', maxlength: '60', placeholder: 'Dein Name (optional)', autocomplete: 'name', value: nameVal, 'aria-label': 'Dein Name, optional' });
    nm.addEventListener('input', function () { nameVal = nm.value; try { localStorage.setItem('sgf_name', nameVal); } catch (e) {} });
    function pl(extra) { var o = { post: p.id, text: ta.value.trim(), name: nm.value.trim() }; for (var k in extra) o[k] = extra[k]; return o; }
    var okBtn = h('button', { class: 'btn ok big', type: 'button', onclick: function () {
      send('aktion', pl({ aktion: 'freigeben' }), 'Freigegeben, danke!'); } }, '✓ Freigeben');
    var backBtn = h('button', { class: 'btn warn big', type: 'button', onclick: function () {
      if (!ta.value.trim() && !confirm('Du hast noch keinen Kommentar geschrieben. Trotzdem zurückstellen?')) { ta.focus(); return; }
      send('aktion', pl({ aktion: 'zurueckstellen' }), 'Zurückgestellt. Wir melden uns.'); } }, 'Zurückstellen');
    var comBtn = h('button', { class: 'btn ghost', type: 'button', text: 'Nur Kommentar senden', onclick: function () {
      if (!ta.value.trim()) { toast('Bitte schreibe zuerst einen Text.', true); ta.focus(); return; }
      send('kommentar', pl({}), 'Kommentar gesendet, danke!'); } });
    var banner = h('div', { class: 'status ' + s.cls, role: 'status' },
      h('strong', { text: s.txt }),
      p.status && p.status_ts ? h('span', { text: ' · ' + fmtTs(p.status_ts) }) : null,
      p.geaendert ? h('span', { text: ' · Der Beitrag wurde seit deiner Entscheidung geändert.' }) : null,
      p.status ? h('button', { class: 'link', type: 'button', text: 'Zurücksetzen', onclick: function () { send('aktion', pl({ aktion: 'zuruecknehmen', text: '' }), 'Wieder offen.'); } }) : null);
    var next = p.status === 'frei' && idx < D.posts.length ? h('button', { class: 'btn primary', type: 'button', text: idx + 1 < D.posts.length ? 'Weiter zum nächsten Beitrag →' : 'Weiter zur Übersicht →', onclick: function () { go(idx + 1); } }) : null;
    return h('main', { class: 'wrap post', id: 'main' },
      (idx === 0 && D.intro) ? introBox() : null,
      p.woche ? h('p', { class: 'woche', text: p.woche }) : null,
      h('p', { class: 'kicker', text: p.label || '' }),
      h('h2', { text: p.titel }),
      h('div', { class: 'cols' },
        h('div', { class: 'colm' }, mediaBlock(p)),
        h('div', { class: 'colt' },
          terminBlock(p),
          h('section', { class: 'textbox' }, h('h3', { text: 'Text zum Beitrag' }), h('p', { class: 'caption', text: p.caption }),
            p.hinweis ? h('p', { class: 'small', text: p.hinweis }) : null),
          h('section', { class: 'decide' }, h('h3', { text: 'Deine Entscheidung' }), banner,
            h('div', { class: 'btnrow' }, okBtn, backBtn),
            h('label', { class: 'lbl', for: 'ctext', text: 'Kommentar oder Änderungswunsch (optional)' }), ta, nm,
            h('div', { class: 'tbtns' }, comBtn), next,
            thread(p.kommentare)))));
  }

  // ---------- Übersicht ----------
  function renderSummary() {
    var z = D.zahlen;
    var rows = h('ul', { class: 'list' });
    D.posts.forEach(function (p, i) {
      var s = statusInfo(p), e = eff(p);
      rows.appendChild(h('li', {}, h('button', { class: 'row', type: 'button', onclick: function () { go(i); } },
        h('span', { class: 'rn', text: String(i + 1) }),
        h('span', { class: 'rt' }, h('strong', { text: (p.label ? p.label + ': ' : '') + p.titel }),
          h('small', { text: fmtDate(e.datum) + ' · ca. ' + e.uhr + ' Uhr' + (e.wunsch ? ' (dein Wunsch)' : '') })),
        h('span', { class: 'chip ' + s.cls, text: s.txt }))));
    });
    var gt = h('textarea', { id: 'gtext', rows: '4', maxlength: '2000', placeholder: 'Etwas, das für alle Beiträge gilt? Hier kannst du es uns schreiben.', 'aria-label': 'Allgemeine Nachricht' });
    gt.value = drafts.allgemein || '';
    gt.addEventListener('input', function () { drafts.allgemein = gt.value; });
    var nm = h('input', { type: 'text', maxlength: '60', placeholder: 'Dein Name (optional)', autocomplete: 'name', value: nameVal, 'aria-label': 'Dein Name, optional' });
    nm.addEventListener('input', function () { nameVal = nm.value; try { localStorage.setItem('sgf_name', nameVal); } catch (e) {} });
    var all = z.frei === z.gesamt && z.gesamt > 0;
    return h('main', { class: 'wrap summary', id: 'main' },
      h('p', { class: 'kicker', text: 'Übersicht' }),
      h('h2', { text: all ? 'Alles freigegeben. Danke!' : 'Das ist der Stand' }),
      h('p', { class: 'lead', text: z.frei + ' von ' + z.gesamt + ' freigegeben' + (z.zurueck ? ', ' + z.zurueck + ' zurückgestellt' : '') + (z.offen ? ', ' + z.offen + ' noch offen' : '') + '.' }),
      rows,
      (D.hinweise && D.hinweise.length) ? h('section', { class: 'note' }, h('h3', { text: 'Gut zu wissen' }), h('ul', {}, D.hinweise.map(function (t) { return h('li', { text: t }); }))) : null,
      h('section', { class: 'decide' }, h('h3', { text: 'Nachricht an uns' }), gt, nm,
        h('div', { class: 'tbtns' }, h('button', { class: 'btn primary', type: 'button', text: 'Nachricht senden', onclick: function () {
          if (!gt.value.trim()) { toast('Bitte schreibe zuerst einen Text.', true); gt.focus(); return; }
          var t = gt.value.trim(); drafts.allgemein = '';
          send('kommentar', { post: 'allgemein', text: t, name: nm.value.trim() }, 'Nachricht gesendet, danke!'); } })),
        thread(D.allgemein)));
  }

  // ---------- Tasten und Wischen ----------
  document.addEventListener('keydown', function (e) {
    if (!D || e.target.matches('input,textarea,select')) return;
    if (e.key === 'ArrowLeft') go(idx - 1); else if (e.key === 'ArrowRight') go(idx + 1);
  });
  var tx = 0, ty = 0;
  document.addEventListener('touchstart', function (e) { var t = e.changedTouches[0]; tx = t.clientX; ty = t.clientY; }, { passive: true });
  document.addEventListener('touchend', function (e) {
    if (!D || e.target.closest('textarea,input,video,details,.lb')) return;
    var t = e.changedTouches[0], dx = t.clientX - tx, dy = t.clientY - ty;
    if (Math.abs(dx) > 90 && Math.abs(dy) < 45) go(dx < 0 ? idx + 1 : idx - 1);
  }, { passive: true });

  load();
})();
