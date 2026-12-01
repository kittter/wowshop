'use strict';
var $ = function (i) { return document.getElementById(i); };
function trk(n, d, o) { return window.WOW_TRACK ? window.WOW_TRACK.event(n, d, o) : null; }
var lastIC = 0;
var USER = null, SKU = {}, CATS = [], PRODUCTS = [], FILTER = 'all', cart = [], mode = 'login', done = 0;
var STATUS = { new: 'Новий', confirmed: 'Підтверджено', shipped: 'Відправлено', done: 'Виконано', cancelled: 'Скасовано' };
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function money(n) { return Number(n).toLocaleString('uk-UA') + ' ₴'; }
function toast(t) { var x = $('toast'); x.textContent = t; x.classList.add('on'); setTimeout(function () { x.classList.remove('on'); }, 2400); }
function api(method, url, body) {
  return fetch(url, { method: method, headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: body ? JSON.stringify(body) : undefined })
    .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || 'Помилка'); return j; }); });
}
function prod(id) { return PRODUCTS.find(function (p) { return p.id === id; }); }
function safeImg(u) { return typeof u === 'string' && (u.indexOf('https://') === 0 || (u[0] === '/' && u[1] !== '/')) ? u : ''; }
try { cart = JSON.parse(localStorage.getItem('cart') || '[]'); } catch (e) { cart = []; }
function save() { try { localStorage.setItem('cart', JSON.stringify(cart)); } catch (e) {} }
function count() { var n = cart.reduce(function (a, c) { return a + c.q; }, 0); document.querySelectorAll('.cnt').forEach(function (e) { e.textContent = n; e.hidden = !n; }); }
function total() { return cart.reduce(function (a, c) { return a + prod(c.id).p * c.q; }, 0); }
function inCart(id) { return cart.filter(function (c) { return c.id === id; }).reduce(function (a, c) { return a + c.q; }, 0); }

(function () { var s = $('snow'); for (var i = 0; i < 34; i++) { var d = document.createElement('span'), z = 3 + Math.random() * 5; d.style.cssText = 'left:' + (i * 3 + Math.random() * 3) + '%;width:' + z + 'px;height:' + z + 'px;animation-duration:' + (7 + Math.random() * 8) + 's;animation-delay:-' + Math.random() * 12 + 's'; s.appendChild(d); } })();

function render() {
  var list = PRODUCTS.filter(function (x) { return FILTER === 'all' || x.cat === FILTER; });
  $('grid').innerHTML = list.length ? list.map(function (x) {
    var out = x.stock <= 0, sz = x.sizes.length ? '<select aria-label="Розмір" id="s' + x.id + '">' + x.sizes.map(function (s) { return '<option>' + esc(s) + '</option>'; }).join('') + '</select>' : '';
    var im = safeImg(x.img);
    return '<article class="card" data-cat="' + esc(x.cat) + '" data-tone="' + tone(x.cat) + '"><div class="tile" data-open="' + x.id + '">' + (x.tag ? '<span class="badge">' + esc(x.tag) + '</span>' : '') + (im ? '<img src="' + esc(im) + '" alt="' + esc(x.n) + '">' : '<span class="em">' + esc(x.e || '🎁') + '</span>') + (SKU[x.id] ? '<span class="sku">арт. ' + esc(SKU[x.id]) + '</span>' : '') + '</div><div class="body"><h3><a href="#p' + x.id + '" data-open="' + x.id + '">' + esc(x.n) + '</a></h3><p>' + esc(x.d) + '</p><div class="price">' + money(x.p) + (x.old ? '<s>' + money(x.old) + '</s>' : '') + '</div>' +
      (out ? '<div class="left">Немає в наявності</div>' : x.stock <= 5 ? '<div class="left">Залишилось ' + x.stock + ' шт.</div>' : '') +
      '<div class="row">' + sz + '<button class="btn" data-add="' + x.id + '"' + (out ? ' disabled' : '') + '><svg class="ic"><use href="/icons.svg#i-cart"/></svg>До кошика</button></div></div></article>';
  }).join('') : '<p class="sub">Товари скоро з’являться.</p>';
}
function tone(slug) { var i = CATS.findIndex(function (c) { return c.slug === slug; }); return i < 0 ? 0 : i % 6; }
function tabs() {
  var has = {}; PRODUCTS.forEach(function (p) { has[p.cat] = 1; });
  var list = CATS.filter(function (c) { return has[c.slug]; });
  if (FILTER !== 'all' && !list.some(function (c) { return c.slug === FILTER; })) FILTER = 'all';
  $('tabs').innerHTML = '<button class="tab" data-f="all" aria-pressed="' + (FILTER === 'all') + '"><svg class="ic"><use href="/icons.svg#i-grid"/></svg>Усі</button>' +
    list.map(function (c) { return '<button class="tab" data-f="' + esc(c.slug) + '" aria-pressed="' + (FILTER === c.slug) + '"><svg class="ic"><use href="/icons.svg#i-' + esc(c.icon) + '"/></svg>' + esc(c.name) + '</button>'; }).join('');
}
function setFilter(f) { FILTER = f; tabs(); render(); }
$('tabs').addEventListener('click', function (e) { var b = e.target.closest('.tab'); if (b) setFilter(b.dataset.f); });
document.querySelectorAll('[data-filter]').forEach(function (a) { a.addEventListener('click', function () { setFilter(a.dataset.filter); }); });
function addItem(id, size) {
  var p = prod(id); if (!p) return false;
  if (inCart(id) + 1 > p.stock) { toast('Більше немає в наявності'); return false; }
  var f = cart.find(function (c) { return c.id === id && c.s === size; });
  if (f) f.q++; else cart.push({ id: id, s: size, q: 1 });
  save(); count(); toast('Додано до кошика'); trk('AddToCart', { value: p.p, items: [{ id: p.id, name: p.n, qty: 1, price: p.p }] }); return true;
}
$('grid').addEventListener('click', function (e) {
  var o = e.target.closest('[data-open]');
  if (o) { e.preventDefault(); return openProduct(+o.dataset.open); }
  var b = e.target.closest('[data-add]'); if (!b) return;
  addItem(+b.dataset.add, $('s' + b.dataset.add) ? $('s' + b.dataset.add).value : '');
});

/* картка товару (вікно з повним описом) */
function openProduct(id) {
  var x = prod(id); if (!x) return; var im = safeImg(x.img), out = x.stock <= 0;
  var sz = x.sizes.length ? '<label>Розмір<select id="pd-size">' + x.sizes.map(function (s) { return '<option>' + esc(s) + '</option>'; }).join('') + '</select></label>' : '';
  $('prodBody').innerHTML = '<div class="pd-in"><button class="btn alt sm pd-x" data-pclose aria-label="Закрити"><svg class="ic"><use href="/icons.svg#i-x"/></svg></button><div class="pd-grid">' +
    '<div class="card pd-card" data-cat="' + esc(x.cat) + '" data-tone="' + tone(x.cat) + '"><div class="tile' + (im ? ' has-img' : '') + '">' + (x.tag ? '<span class="badge">' + esc(x.tag) + '</span>' : '') + (im ? '<img src="' + esc(im) + '" alt="' + esc(x.n) + '">' : '<span class="em">' + esc(x.e || '🎁') + '</span>') + '</div></div>' +
    '<div class="pd-info"><h2>' + esc(x.n) + '</h2>' + (SKU[x.id] ? '<div class="pd-sku">Артикул: <b>' + esc(SKU[x.id]) + '</b> · видно лише співробітникам</div>' : '') +
    '<div class="price">' + money(x.p) + (x.old ? '<s>' + money(x.old) + '</s>' : '') + '</div>' +
    '<div class="' + (out || x.stock <= 5 ? 'left' : 'ok') + '">' + (out ? 'Немає в наявності' : x.stock <= 5 ? 'Залишилось ' + x.stock + ' шт.' : 'В наявності') + '</div>' +
    (x.d ? '<div class="pd-desc">' + esc(x.d) + '</div>' : '') + sz +
    '<button class="btn red" data-addm="' + x.id + '"' + (out ? ' disabled' : '') + '><svg class="ic"><use href="/icons.svg#i-cart"/></svg>До кошика</button></div></div></div>';
  if (!$('prodDlg').open) $('prodDlg').showModal();
  $('prodDlg').setAttribute('tabindex', '-1'); $('prodDlg').focus();
  trk('ViewContent', { value: x.p, items: [{ id: x.id, name: x.n, qty: 1, price: x.p }] });
  $('prodDlg').scrollTop = 0;
  try { history.replaceState(null, '', '#p' + id); } catch (e) {}
}
$('prodDlg').addEventListener('click', function (e) {
  if (e.target === $('prodDlg') || e.target.closest('[data-pclose]')) return $('prodDlg').close();
  var b = e.target.closest('[data-addm]'); if (b) addItem(+b.dataset.addm, $('pd-size') ? $('pd-size').value : '');
});
$('prodDlg').addEventListener('close', function () { try { if (/^#p\d+$/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search); } catch (e) {} });
function openFromHash() { var m = /^#p(\d+)$/.exec(location.hash); if (m) openProduct(+m[1]); }

/* кошик і оформлення */
function openCart() { done = 0; draw(); if (cart.length && Date.now() - lastIC > 120000) { lastIC = Date.now(); trk('InitiateCheckout', { value: total(), items: cart.map(function (c) { var x = prod(c.id); return { id: x.id, name: x.n, qty: c.q, price: x.p }; }) }); } $('drawer').classList.add('on'); $('veil').classList.add('on'); $('drawer').setAttribute('aria-hidden', 'false'); }
function closeCart() { $('drawer').classList.remove('on'); $('veil').classList.remove('on'); $('drawer').setAttribute('aria-hidden', 'true'); }
$('closeCart').onclick = closeCart; $('veil').onclick = closeCart;
document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeCart(); });
function draw() {
  var el = $('dbody');
  if (done) { el.innerHTML = '<h3>Замовлення №' + done + ' прийнято 🎉</h3><p class="sub">Ми зв’яжемося з вами для підтвердження. Статус замовлення можна дивитися в розділі «Мої замовлення».</p><button class="btn" id="okBtn">Добре</button>'; $('okBtn').onclick = closeCart; return; }
  cart = cart.filter(function (c) { return prod(c.id); });
  if (!cart.length) { el.innerHTML = '<div class="empty"><svg class="ic"><use href="/icons.svg#i-cart"/></svg><br>У кошику поки порожньо.<br>Оберіть щось із каталогу.</div>'; return; }
  var h = cart.map(function (c, i) { var x = prod(c.id); var ci = safeImg(x.img); return '<div class="item"><div class="em">' + (ci ? '<img src="' + esc(ci) + '" alt="">' : esc(x.e || '🎁')) + '</div><div><b>' + esc(x.n) + '</b><small>' + (c.s ? 'Розмір: ' + esc(c.s) + ' · ' : '') + money(x.p) + '</small></div><div class="qty"><button data-m="' + i + '" aria-label="Менше">−</button>' + c.q + '<button data-p="' + i + '" aria-label="Більше">+</button></div></div>'; }).join('');
  h += '<div class="sum t"><span>Разом</span><span>' + money(total()) + '</span></div>';
  if (!USER) h += '<p class="sub" style="margin-top:16px">Щоб оформити замовлення, увійдіть або зареєструйтесь.</p><button class="btn red" id="needLogin">Увійти</button>';
  else h += '<form id="f" novalidate><label>Прізвище та ім’я<input name="name" autocomplete="name" value="' + esc(USER.name) + '"></label><label>Телефон<input name="phone" type="tel" inputmode="tel" autocomplete="tel" value="' + esc(USER.phone) + '" placeholder="+380…"></label><label>Місто<input name="city" autocomplete="address-level2"></label><label>Доставка<select name="ship"><option>Нова пошта — відділення</option><option>Нова пошта — кур’єр</option><option>Укрпошта</option><option>Самовивіз</option></select></label><label>Відділення або адреса<input name="addr"></label><label>Оплата<select name="pay"><option>При отриманні</option><option>Переказ на картку</option></select></label><label>Коментар<textarea name="note" rows="2"></textarea></label><div class="err" id="err"></div><button class="btn red" type="submit">Оформити замовлення</button></form>';
  el.innerHTML = h;
  if ($('needLogin')) $('needLogin').onclick = function () { closeCart(); openAuth(); };
  if ($('f')) $('f').onsubmit = submitOrder;
}
$('dbody').addEventListener('click', function (e) {
  var m = e.target.dataset.m, p = e.target.dataset.p;
  if (m !== undefined) { cart[m].q--; if (cart[m].q < 1) cart.splice(m, 1); }
  else if (p !== undefined) { if (inCart(cart[p].id) + 1 > prod(cart[p].id).stock) return toast('Більше немає в наявності'); cart[p].q++; } else return;
  save(); count(); draw();
});
function submitOrder(ev) {
  ev.preventDefault();
  var d = new FormData($('f')), o = { items: cart.map(function (c) { return { id: c.id, s: c.s, q: c.q }; }) };
  d.forEach(function (v, k) { o[k] = v; });
  var btn = ev.submitter; btn.disabled = true;
  var snap = { value: total(), items: cart.map(function (c) { var x = prod(c.id); return { id: x.id, name: x.n, qty: c.q, price: x.p }; }) };
  o.trk = { consent: !!(window.WOW_TRACK && window.WOW_TRACK.consentOk()), utm: window.WOW_TRACK ? window.WOW_TRACK.utm() : {}, url: location.href };
  api('POST', '/api/orders', o).then(function (r) { snap.orderId = r.id; trk('Purchase', snap, { id: r.eventId, noServer: true }); cart = []; save(); count(); done = r.id; draw(); loadProducts(); })
    .catch(function (e) { $('err').textContent = e.message; btn.disabled = false; loadProducts(); });
}

/* вхід і реєстрація */
function setMode(m) {
  mode = m; document.querySelectorAll('#authDlg .tab').forEach(function (t) { t.setAttribute('aria-pressed', t.dataset.m === m); });
  var r = m === 'register'; $('nameRow').hidden = !r; $('phoneRow').hidden = !r; $('pwNote').hidden = !r; $('authSubmit').textContent = r ? 'Зареєструватися' : 'Увійти'; $('authErr').textContent = '';
}
var scripts = {};
function loadScript(src) { return scripts[src] || (scripts[src] = new Promise(function (ok, no) { var s = document.createElement('script'); s.src = src; s.async = true; s.onload = ok; s.onerror = no; document.head.appendChild(s); })); }
var SOC = null;
function socLogin(url, body) {
  api('POST', url, body).then(function (r) { USER = r.user; $('authDlg').close(); ui(); toast('Ласкаво просимо, ' + USER.name + '!'); })
    .catch(function (e) { $('authErr').textContent = e.message; loadSocial(); });
}
function loadSocial() {
  return api('GET', '/api/auth/config').then(function (c) {
    SOC = c; $('socialBox').hidden = !(c.google || c.apple); $('gBtn').textContent = ''; $('aBtn').hidden = !c.apple;
    if (c.google) loadScript('https://accounts.google.com/gsi/client').then(function () {
      google.accounts.id.initialize({ client_id: c.google, nonce: c.nonce, callback: function (r) { socLogin('/api/auth/google', { credential: r.credential, nonce: c.nonce }); } });
      google.accounts.id.renderButton($('gBtn'), { theme: 'outline', size: 'large', text: 'continue_with', shape: 'pill', width: 280 });
    }).catch(function () {});
    if (c.apple) loadScript('https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/uk_UA/appleid.auth.js').then(function () {
      AppleID.auth.init({ clientId: c.apple.clientId, scope: 'name email', redirectURI: c.apple.redirectUri, state: 'wow', nonce: c.nonce, usePopup: true });
    }).catch(function () {});
  }).catch(function () {});
}
$('aBtn').onclick = function () {
  if (!window.AppleID || !SOC) return;
  AppleID.auth.signIn().then(function (r) { var n = r.user && r.user.name ? [r.user.name.lastName, r.user.name.firstName].join(' ').trim() : ''; socLogin('/api/auth/apple', { id_token: r.authorization.id_token, nonce: SOC.nonce, name: n }); }).catch(function () {});
};
function openAuth() { setMode('login'); $('authDlg').showModal(); loadSocial(); }
document.querySelectorAll('#authDlg .tab').forEach(function (t) { t.onclick = function () { setMode(t.dataset.m); }; });
$('authCancel').onclick = function () { $('authDlg').close(); };
function authClick() { if (USER) { api('POST', '/api/logout').then(function () { USER = null; ui(); toast('Ви вийшли'); }); } else openAuth(); }
$('authForm').onsubmit = function (ev) {
  ev.preventDefault(); var d = {}; new FormData($('authForm')).forEach(function (v, k) { d[k] = v; });
  api('POST', mode === 'register' ? '/api/register' : '/api/login', d).then(function (r) { USER = r.user; $('authDlg').close(); $('authForm').reset(); if (mode === 'register') trk('CompleteRegistration', {}); ui(); toast('Ласкаво просимо, ' + USER.name + '!'); })
    .catch(function (e) { $('authErr').textContent = e.message; });
};
function loadSkus() {
  SKU = {};
  if (USER && (USER.role === 'admin' || USER.role === 'moderator')) api('GET', '/api/admin/products').then(function (r) { r.products.forEach(function (p) { SKU[p.id] = p.sku; }); render(); }).catch(function () {});
  else render();
}
function ui() {
  document.querySelectorAll('[data-act=auth] .lbl,[data-act=auth] .lbl2').forEach(function (e) { e.textContent = USER ? 'Вийти' : 'Увійти'; });
  document.querySelectorAll('[data-act=orders]').forEach(function (e) { e.hidden = !USER; });
  loadSkus();
  $('adminLink').hidden = !(USER && (USER.role === 'admin' || USER.role === 'moderator'));
}
function showOrders() {
  api('GET', '/api/my-orders').then(function (r) {
    $('ordersBody').innerHTML = r.orders.length ? r.orders.map(function (o) {
      return '<div class="ord"><b>Замовлення №' + o.id + '</b> <span class="st ' + esc(o.status) + '">' + esc(STATUS[o.status] || o.status) + '</span><br><small>' + new Date(o.created).toLocaleString('uk-UA') + '</small>' +
        o.items.map(function (i) { return '<div>' + esc(i.name) + (i.size ? ' (' + esc(i.size) + ')' : '') + ' × ' + i.qty + '</div>'; }).join('') + (o.ttn ? '<div>ТТН Нової пошти: <b>' + esc(o.ttn) + '</b></div>' : '') + '<b>' + money(o.total) + '</b></div>';
    }).join('') : '<p class="sub">Замовлень поки немає.</p>';
    $('ordersDlg').showModal();
  }).catch(function (e) { toast(e.message); });
}
$('ordersClose').onclick = function () { $('ordersDlg').close(); };

function loadProducts() { return api('GET', '/api/products').then(function (r) { PRODUCTS = r.products; CATS = r.categories || []; tabs(); render(); }).catch(function () { $('grid').innerHTML = '<p class="sub">Не вдалося завантажити каталог. Оновіть сторінку.</p>'; }); }
loadProducts().then(function () { count(); openFromHash(); });
api('GET', '/api/me').then(function (r) { USER = r.user; ui(); }).catch(function () {});

document.querySelectorAll('[data-act]').forEach(function (b) {
  b.addEventListener('click', function () { var a = b.dataset.act; if (a === 'cart') openCart(); else if (a === 'orders') showOrders(); else if (a === 'auth') authClick(); });
});
