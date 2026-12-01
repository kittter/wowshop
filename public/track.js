'use strict';
/* Піксель Meta (Facebook / Instagram) і TikTok + відправка подій на сервер (Conversions API). Працює лише після згоди на cookies. */
(function () {
  var cfg = null, KEY = 'wow_consent', TT = { Purchase: 'CompletePayment' };
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function eid() { return 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10); }
  function consentOk() { return !!cfg && (!cfg.consent || lsGet(KEY) === '1'); }
  function ready() { return !!cfg && (cfg.metaPixel || cfg.tiktokPixel) && consentOk(); }
  function utm() {
    var keys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid', 'ttclid'], p = new URLSearchParams(location.search), got = {}, any = false;
    keys.forEach(function (k) { var v = p.get(k); if (v && (k.indexOf('utm_') === 0 || consentOk())) { got[k] = v.slice(0, 120); any = true; } });
    if (any) lsSet('wow_utm', JSON.stringify({ t: Date.now(), d: got }));
    try { var s = JSON.parse(lsGet('wow_utm') || 'null'); if (s && Date.now() - s.t < 30 * 864e5) return s.d; } catch (e) {}
    return {};
  }
  function loadMeta(id) {
    if (window.fbq) return;
    (function (f, b, e, v, n, t, s) { if (f.fbq) return; n = f.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); }; if (!f._fbq) f._fbq = n; n.push = n; n.loaded = !0; n.version = '2.0'; n.queue = []; t = b.createElement(e); t.async = !0; t.src = v; s = b.getElementsByTagName(e)[0]; s.parentNode.insertBefore(t, s); })(window, document, 'script', 'https://connect.facebook.net/en_US/fbevents.js');
    window.fbq('init', id);
  }
  function loadTT(code) {
    if (window.ttq) return;
    (function (w, d, t) {
      w.TiktokAnalyticsObject = t; var ttq = w[t] = w[t] || [];
      ttq.methods = ['page', 'track', 'identify', 'instances', 'debug', 'on', 'off', 'once', 'ready', 'alias', 'group', 'enableCookie', 'disableCookie'];
      ttq.setAndDefer = function (t, e) { t[e] = function () { t.push([e].concat(Array.prototype.slice.call(arguments, 0))); }; };
      for (var i = 0; i < ttq.methods.length; i++) ttq.setAndDefer(ttq, ttq.methods[i]);
      ttq.instance = function (t) { for (var e = ttq._i[t] || [], n = 0; n < ttq.methods.length; n++) ttq.setAndDefer(e, ttq.methods[n]); return e; };
      ttq.load = function (e, n) { var i = 'https://analytics.tiktok.com/i18n/pixel/events.js'; ttq._i = ttq._i || {}; ttq._i[e] = []; ttq._i[e]._u = i; ttq._t = ttq._t || {}; ttq._t[e] = +new Date(); ttq._o = ttq._o || {}; ttq._o[e] = n || {}; var o = document.createElement('script'); o.type = 'text/javascript'; o.async = !0; o.src = i + '?sdkid=' + e + '&lib=' + t; var a = document.getElementsByTagName('script')[0]; a.parentNode.insertBefore(o, a); };
      ttq.load(code);
    })(window, document, 'ttq');
  }
  function metaData(d) {
    var o = {}; if (d.value != null) { o.value = d.value; o.currency = d.currency; }
    if (d.items && d.items.length) { o.content_type = 'product'; o.content_ids = d.items.map(function (i) { return String(i.id); }); o.contents = d.items.map(function (i) { return { id: String(i.id), quantity: i.qty || 1 }; }); o.num_items = d.items.reduce(function (a, i) { return a + (i.qty || 1); }, 0); if (d.items.length === 1) o.content_name = d.items[0].name; }
    return o;
  }
  function ttData(d) {
    var o = {}; if (d.value != null) { o.value = d.value; o.currency = d.currency; }
    if (d.items && d.items.length) { o.content_type = 'product'; o.contents = d.items.map(function (i) { return { content_id: String(i.id), content_name: i.name, quantity: i.qty || 1, price: i.price }; }); }
    return o;
  }
  function event(name, d, o) {
    if (!ready()) return null; var id = (o && o.id) || eid(); d = d || {}; if (d.value != null && !d.currency) d.currency = cfg.currency;
    try {
      if (cfg.metaPixel && window.fbq) window.fbq('track', name, metaData(d), { eventID: id });
      if (cfg.tiktokPixel && window.ttq) window.ttq.track(TT[name] || name, ttData(d), { event_id: id });
    } catch (e) {}
    if (!(o && o.noServer)) fetch('/api/track', { method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true, body: JSON.stringify({ event: name, id: id, data: d, url: location.href, utm: utm(), consent: true }) }).catch(function () {});
    return id;
  }
  function start() { if (!ready()) return; if (cfg.metaPixel) loadMeta(cfg.metaPixel); if (cfg.tiktokPixel) loadTT(cfg.tiktokPixel); event('PageView'); }
  function banner(show) { var b = document.getElementById('consent'); if (b) b.hidden = !show; }
  window.WOW_TRACK = { event: event, consentOk: consentOk, utm: utm };
  fetch('/api/track/config').then(function (r) { return r.json(); }).then(function (c) {
    cfg = c; if (!c.metaPixel && !c.tiktokPixel) return; utm();
    if (c.consent && lsGet(KEY) === null) banner(true); else start();
    var y = document.getElementById('cYes'), n = document.getElementById('cNo'), s = document.getElementById('cookieSet');
    if (y) y.onclick = function () { lsSet(KEY, '1'); banner(false); utm(); start(); };
    if (n) n.onclick = function () { var was = lsGet(KEY) === '1'; lsSet(KEY, '0'); banner(false); if (was) location.reload(); };
    if (s) s.onclick = function (e) { e.preventDefault(); banner(true); };
  }).catch(function () {});
})();
