'use strict';
var $ = function (i) { return document.getElementById(i); };
var TICKET = '', USER = null, TAB = 'products', P = [], LOW = 5, editId = null, CATS = [], SEL = {}, editCat = null, ICONL = { gift: 'Подарунок', therm: 'Термометр', tree: 'Ялинка', snow: 'Сніжинка', box: 'Коробка', spark: 'Іскри', heart: 'Серце', star: 'Зірка', home: 'Дім', shirt: 'Одяг' }, ST = { new: 'Новий', confirmed: 'Підтверджено', shipped: 'Відправлено', done: 'Виконано', cancelled: 'Скасовано' };
var ROLES = { customer: 'Покупець', moderator: 'Модератор', admin: 'Адміністратор' };
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function money(n) { return Number(n || 0).toLocaleString('uk-UA') + ' ₴'; }
function dt(t) { return new Date(t).toLocaleString('uk-UA', { dateStyle: 'short', timeStyle: 'short' }); }
function toast(t) { var x = $('toast'); x.textContent = t; x.classList.add('on'); setTimeout(function () { x.classList.remove('on'); }, 2400); }
function api(method, url, body) {
  return fetch(url, { method: method, headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: body ? JSON.stringify(body) : undefined })
    .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || 'Помилка'); return j; }); });
}
var isAdmin = function () { return USER && USER.role === 'admin'; };

function start() {
  api('GET', '/api/me').then(function (r) {
    USER = r.user;
    if (USER && (USER.role === 'admin' || USER.role === 'moderator')) {
      $('loginBox').hidden = true; $('app').hidden = false; $('logout').hidden = false;
      $('who').textContent = USER.name + ' · ' + ROLES[USER.role];
      var tabs = [['stats', 'Огляд', 1], ['products', 'Товари'], ['cats', 'Категорії'], ['sup', 'Постачальник', 1], ['track', 'Реклама', 1], ['sec', 'Безпека'], ['site', 'Тексти сайту'], ['orders', 'Замовлення'], ['stock', 'Склад'], ['users', 'Користувачі', 1]];
      $('tabs').innerHTML = tabs.filter(function (t) { return !t[2] || isAdmin(); }).map(function (t) { return '<button class="tab" data-t="' + t[0] + '" aria-pressed="' + (t[0] === TAB) + '">' + t[1] + '</button>'; }).join('');
      if (!isAdmin() && (TAB === 'stats' || TAB === 'users')) TAB = 'products';
      show(isAdmin() ? 'stats' : 'products'); if (!USER.totp_on) toast('Увімкніть двофакторний захист: вкладка «Безпека»');
    } else {
      $('loginBox').hidden = false; $('app').hidden = true;
      if (USER) $('lerr').textContent = 'У вашого акаунта немає доступу до адмінки.';
    }
  });
}
$('loginForm').onsubmit = function (e) {
  e.preventDefault(); var d = {}; new FormData($('loginForm')).forEach(function (v, k) { d[k] = v; });
  api('POST', '/api/login', d).then(function (r) { if (r.need2fa) { TICKET = r.ticket; $('loginForm').hidden = true; $('tfaForm').hidden = false; $('tfaForm').code.focus(); } else start(); }).catch(function (er) { $('lerr').textContent = er.message; });
};
$('tfaForm').onsubmit = function (e) {
  e.preventDefault(); api('POST', '/api/login/2fa', { ticket: TICKET, code: $('tfaForm').code.value }).then(start).catch(function (er) { $('terr').textContent = er.message; if (/завершено/.test(er.message)) { $('tfaForm').hidden = true; $('loginForm').hidden = false; } });
};
$('logout').onclick = function () { api('POST', '/api/logout').then(function () { location.reload(); }); };
$('tabs').onclick = function (e) { var t = e.target.dataset.t; if (t) show(t); };
function show(t) {
  TAB = t; editId = null; editCat = null;
  document.querySelectorAll('#tabs .tab').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.t === t); });
  ({ track: vTrack, sec: vSec, sup: vSup, site: vSite, stats: vStats, products: vProducts, cats: vCats, orders: vOrders, stock: vStock, users: vUsers })[t]().catch(function (e) { $('view').innerHTML = '<p class="err">' + esc(e.message) + '</p>'; });
}

/* ---- огляд ---- */
function vStats() {
  return api('GET', '/api/admin/stats').then(function (s) {
    var max = Math.max.apply(null, s.days.map(function (d) { return d.rev; }).concat(1));
    $('view').innerHTML = '<div class="kpis"><div class="kpi"><b>' + s.orders + '</b><span>Замовлень (без скасованих)</span></div><div class="kpi"><b>' + money(s.revenue) + '</b><span>Виторг</span></div><div class="kpi"><b>' + money(s.avg) + '</b><span>Середній чек</span></div><div class="kpi"><b>' + money(s.profit) + '</b><span>Прибуток по товарах постачальника (орієнтовно)</span></div><div class="kpi"><b>' + s.customers + '</b><span>Покупців</span></div><div class="kpi"><b>' + money(s.stockValue) + '</b><span>Товару на складі (за ціною продажу)</span></div></div>' +
      '<div class="panel"><h3>Виторг за 14 днів</h3><div class="bars">' + s.days.map(function (d) { return '<div class="bar" style="height:' + Math.round(d.rev / max * 100) + '%" title="' + esc(d.d) + ': ' + money(d.rev) + ', замовлень: ' + d.n + '">' + (d.rev ? '<span>' + d.n + '</span>' : '') + '</div>'; }).join('') + '</div><div class="xl">' + s.days.map(function (d) { return '<span>' + esc(d.d.slice(8)) + '</span>'; }).join('') + '</div><p class="note">Цифра над стовпчиком — кількість замовлень за день.</p></div>' +
      '<div class="cols"><div class="panel"><h3>Топ товарів</h3><table><tr><th>Товар</th><th>Шт.</th><th>Виторг</th></tr>' + (s.top.map(function (t) { return '<tr><td>' + esc(t.name) + '</td><td>' + t.qty + '</td><td>' + money(t.rev) + '</td></tr>'; }).join('') || '<tr><td colspan="3">Поки немає продажів</td></tr>') + '</table>' +
      '<h3 style="margin-top:18px">За категоріями</h3><table>' + (s.byCat.map(function (c) { return '<tr><td>' + esc(c.name || c.cat) + '</td><td>' + c.qty + ' шт.</td><td>' + money(c.rev) + '</td></tr>'; }).join('') || '<tr><td>Поки немає продажів</td></tr>') + '</table></div>' +
      '<div class="panel"><h3>Закінчується на складі</h3><table><tr><th>Арт.</th><th>Товар</th><th>Зал.</th></tr>' + (s.low.map(function (l) { return '<tr><td>' + esc(l.sku) + '</td><td>' + esc(l.name) + '</td><td class="low">' + l.stock + '</td></tr>'; }).join('') || '<tr><td colspan="3">Усе гаразд</td></tr>') + '</table>' +
      '<h3 style="margin-top:18px">Замовлення за статусами</h3><table>' + s.byStatus.map(function (b) { return '<tr><td>' + esc(ST[b.status] || b.status) + '</td><td>' + b.n + '</td></tr>'; }).join('') + '</table></div></div>';
  });
}

/* ---- товари ---- */
function vProducts() {
  return api('GET', '/api/admin/products').then(function (r) { P = r.products; LOW = r.low; CATS = r.categories; drawProducts(''); });
}
function drawProducts(q) {
  var x = editId ? P.find(function (p) { return p.id === editId; }) : {}, v = function (k) { return esc(x[k] == null ? '' : x[k]); };
  var rows = P.filter(function (p) { return !q || (p.n + ' ' + p.sku).toLowerCase().indexOf(q.toLowerCase()) > -1; }).map(function (p) {
    return '<tr>' + (isAdmin() ? '<td><input type="checkbox" data-sel="' + p.id + '"' + (SEL[p.id] ? ' checked' : '') + ' aria-label="Обрати"></td>' : '') + '<td>' + (p.img ? '<img class="th" src="' + esc(p.img) + '" alt="">' : esc(p.e)) + '</td><td><b>' + esc(p.sku) + '</b></td><td>' + esc(p.n) + (p.hidden ? ' <span class="note">(схований)</span>' : '') + '</td><td>' + money(p.p) + '</td><td class="' + (p.stock <= LOW ? 'low' : '') + '">' + p.stock + '</td><td style="white-space:nowrap"><button class="btn alt sm" data-st="' + p.id + '" data-d="-1">−1</button> <button class="btn alt sm" data-st="' + p.id + '" data-d="1">+1</button> <button class="btn alt sm" data-st="' + p.id + '" data-d="ask">Прихід</button> <button class="btn alt sm" data-ed="' + p.id + '">Змінити</button>' + (isAdmin() ? ' <button class="btn alt sm" data-del="' + p.id + '" style="color:var(--accent)">Видалити</button>' : '') + '</td></tr>';
  }).join('');
  $('view').innerHTML = '<div class="cols"><div class="panel"><div class="row" style="margin-bottom:10px"><h3 style="margin-right:auto">Товари (' + P.length + ')</h3>' + (isAdmin() ? '<button class="btn red sm" id="bulkDel" hidden></button>' : '') + '<input id="srch" placeholder="Пошук за назвою або артикулом" value="' + esc(q) + '" style="max-width:260px"></div><table><tr>' + (isAdmin() ? '<th><input type="checkbox" data-selall aria-label="Обрати всі"></th>' : '') + '<th></th><th>Артикул</th><th>Назва</th><th>Ціна</th><th>Залишок</th><th></th></tr>' + rows + '</table></div>' +
    '<div class="panel"><h3>' + (editId ? 'Редагувати товар' : 'Новий товар') + '</h3><form id="pf" novalidate>' +
    '<label>Назва <span class="note">до 300 символів</span><input name="n" maxlength="300" value="' + v('n') + '"></label>' +
    '<div class="f2"><label>Артикул<input name="sku" value="' + v('sku') + '"></label><label>Категорія<select name="cat">' + CATS.map(function (c) { return '<option value="' + esc(c.slug) + '"' + (x.cat === c.slug ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') + '</select></label></div>' +
    '<div class="f2"><label>Ціна, ₴<input name="p" type="number" min="0" value="' + v('p') + '"></label><label>Стара ціна<input name="old" type="number" min="0" value="' + v('old') + '"></label></div>' +
    '<div class="f2"><label>Залишок, шт.<input name="stock" type="number" min="0" value="' + (editId ? v('stock') : '0') + '"></label><label>Значок (емодзі)<input name="e" value="' + v('e') + '" placeholder="🎁"></label></div>' +
    '<label>Опис <span class="note">до 5000 символів; нові рядки зберігаються</span><textarea name="d" rows="7" maxlength="5000">' + v('d') + '</textarea></label>' +
    '<div class="f2"><label>Мітка (Хіт, −20%…)<input name="tag" value="' + v('tag') + '"></label><label>Розміри через кому<input name="sizes" value="' + esc((x.sizes || []).join(', ')) + '" placeholder="S, M, L"></label></div>' +
    '<label>Посилання на фото (https://…) <span class="note">необов’язково</span><input name="img" value="' + v('img') + '"></label><div id="imgPrev"></div>' +
    '<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="hidden"' + (x.hidden ? ' checked' : '') + '> Сховати з сайту</label>' +
    '<div class="err" id="perr"></div><div class="row"><button class="btn red" type="submit">' + (editId ? 'Зберегти' : 'Додати товар') + '</button>' + (editId ? '<button class="btn alt" type="button" id="pcancel">Скасувати</button>' : '') + (editId && isAdmin() ? '<button class="btn alt" type="button" data-del="' + editId + '" style="color:var(--accent)">Видалити товар</button>' : '') + '</div></form></div></div>';
  $('srch').oninput = function () { var p = this.selectionStart; drawProducts(this.value); $('srch').focus(); $('srch').setSelectionRange(p, p); };
  $('pf').onsubmit = saveProduct; updBulk();
  $('pf').querySelector('[name=img]').addEventListener('input', prevImg); prevImg(); if ($('pcancel')) $('pcancel').onclick = function () { editId = null; drawProducts(q); };
}
function prevImg() {
  var i = document.querySelector('#pf [name=img]'), d = $('imgPrev'); if (!i || !d) return; var u = i.value.trim(); d.textContent = '';
  if (/^(https:\/\/|\/(?!\/))/.test(u)) { var im = document.createElement('img'); im.src = u; im.alt = ''; im.className = 'thp'; im.onerror = function () { d.textContent = 'Не вдалося завантажити зображення за цим посиланням'; d.className = 'err'; }; d.className = ''; d.appendChild(im); }
}
function updBulk() {
  var b = $('bulkDel'); if (!b) return; var n = Object.keys(SEL).length; b.hidden = !n; b.textContent = 'Видалити вибрані (' + n + ')';
  var a = document.querySelector('[data-selall]'), boxes = document.querySelectorAll('[data-sel]');
  if (a) a.checked = boxes.length > 0 && Array.prototype.every.call(boxes, function (x) { return x.checked; });
}
function saveProduct(ev) {
  ev.preventDefault(); var d = {}; new FormData($('pf')).forEach(function (v, k) { d[k] = v; }); d.hidden = !!d.hidden; d.sizes = String(d.sizes || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
  api(editId ? 'PUT' : 'POST', '/api/admin/products' + (editId ? '/' + editId : ''), d).then(function () { toast('Збережено'); editId = null; vProducts(); }).catch(function (e) { $('perr').textContent = e.message; });
}
$('view').addEventListener('click', function (e) {
  var t = e.target, ds = t.dataset;
  if (t.id === 'bulkDel') { var ids = Object.keys(SEL).map(Number); if (ids.length && confirm('Видалити товарів: ' + ids.length + '? Це неможливо скасувати. Історія замовлень збережеться.')) api('POST', '/api/admin/products/bulk-delete', { ids: ids }).then(function (r) { SEL = {}; toast('Видалено: ' + r.deleted); vProducts(); }).catch(function (er) { toast(er.message); }); }
  else if (ds.ce) { editCat = +ds.ce; vCats(); window.scrollTo(0, 0); }
  else if (ds.cd) { var cc = CATS.find(function (x) { return x.id === +ds.cd; }); if (confirm(cc.n ? 'Видалити категорію «' + cc.name + '» разом із товарами (' + cc.n + ' шт.)? Це неможливо скасувати. Історія замовлень збережеться.' : 'Видалити категорію «' + cc.name + '»?')) api('DELETE', '/api/admin/categories/' + ds.cd, { withProducts: true }).then(function () { toast('Видалено'); vCats(); }).catch(function (er) { toast(er.message); }); }
  else if (ds.ed) { editId = +ds.ed; drawProducts($('srch') ? $('srch').value : ''); window.scrollTo(0, 0); }
  else if (ds.del) { var p = P.find(function (x) { return x.id === +ds.del; }); if (confirm('Видалити «' + p.n + '»? Історія замовлень збережеться.')) api('DELETE', '/api/admin/products/' + ds.del, {}).then(function () { toast('Видалено'); editId = null; delete SEL[ds.del]; vProducts(); }).catch(function (er) { toast(er.message); }); }
  else if (ds.sup) {
    var box = t.closest('.supb'), oid = box.dataset.oid; if (ds.sup === 'cancel' && !confirm('Скасувати замовлення в постачальника?')) return;
    t.disabled = true; api('POST', '/api/admin/orders/' + oid + '/supplier', { action: ds.sup }).then(function () { toast(ds.sup === 'check' ? 'Перевірка пройшла: постачальник прийняв би це замовлення' : ds.sup === 'send' ? 'Відправлено постачальнику' : ds.sup === 'cancel' ? 'Скасовано в постачальника' : 'Статус оновлено'); vOrders(document.querySelector('[data-flt]') ? document.querySelector('[data-flt]').value : ''); }).catch(function (er) { toast(er.message); vOrders(document.querySelector('[data-flt]') ? document.querySelector('[data-flt]').value : ''); });
  }
  else if (ds.st) {
    var d = ds.d === 'ask' ? parseInt(prompt('Скільки штук надійшло на склад?', '10'), 10) : +ds.d;
    if (!d) return;
    api('POST', '/api/admin/products/' + ds.st + '/stock', { delta: d, reason: d > 0 ? 'прихід' : 'списання' }).then(function () { vProducts(); }).catch(function (er) { toast(er.message); });
  }
});
$('view').addEventListener('change', function (e) {
  var ds = e.target.dataset;
  if (ds.sel) { if (e.target.checked) SEL[ds.sel] = 1; else delete SEL[ds.sel]; updBulk(); }
  if (ds.selall !== undefined) { document.querySelectorAll('[data-sel]').forEach(function (b) { b.checked = e.target.checked; if (b.checked) SEL[b.dataset.sel] = 1; else delete SEL[b.dataset.sel]; }); updBulk(); }
  if (ds.ord) api('PUT', '/api/admin/orders/' + ds.ord, { status: e.target.value }).then(function () { toast('Статус оновлено'); }).catch(function (er) { toast(er.message); vOrders(); });
  if (ds.usr) api('PUT', '/api/admin/users/' + ds.usr, { role: e.target.value }).then(function () { toast('Роль змінено'); }).catch(function (er) { toast(er.message); vUsers(); });
  if (ds.flt !== undefined) vOrders(e.target.value);
});

/* ---- замовлення ---- */
function vOrders(flt) {
  return api('GET', '/api/admin/orders').then(function (r) {
    var list = r.orders.filter(function (o) { return !flt || o.status === flt; });
    $('view').innerHTML = '<div class="panel"><div class="row" style="margin-bottom:8px"><h3 style="margin-right:auto">Замовлення (' + list.length + ')</h3><select data-flt style="max-width:200px"><option value="">Усі статуси</option>' + Object.keys(ST).map(function (k) { return '<option value="' + k + '"' + (flt === k ? ' selected' : '') + '>' + ST[k] + '</option>'; }).join('') + '</select></div>' +
      (list.map(function (o) {
        return '<div class="ord"><div class="row" style="justify-content:space-between;flex-wrap:wrap"><b>Замовлення №' + o.id + '</b><small>' + dt(o.created) + '</small><select data-ord="' + o.id + '" style="max-width:170px">' + Object.keys(ST).map(function (k) { return '<option value="' + k + '"' + (o.status === k ? ' selected' : '') + '>' + ST[k] + '</option>'; }).join('') + '</select></div>' +
          '<div>' + o.items.map(function (i) { return esc(i.name) + (i.size ? ' (' + esc(i.size) + ')' : '') + ' × ' + i.qty + (i.sku ? ' <small>арт. ' + esc(i.sku) + '</small>' : ''); }).join('<br>') + '</div><b>' + money(o.total) + '</b><br>' +
          '<small>' + esc(o.name) + ', ' + esc(o.phone) + (o.email ? ', ' + esc(o.email) : '') + '<br>' + esc(o.city) + ' · ' + esc(o.ship) + ' ' + esc(o.addr) + ' · оплата: ' + esc(o.pay) + (o.note ? '<br>Коментар: ' + esc(o.note) : '') + '</small>' + supBlock(o) + '</div>';
      }).join('') || '<p class="note">Замовлень немає.</p>') + '</div>';
  });
}

/* ---- склад ---- */
function vStock() {
  return api('GET', '/api/admin/stock-log').then(function (r) {
    $('view').innerHTML = '<div class="panel"><h3>Рух товару (останні 100)</h3><table><tr><th>Дата</th><th>Арт.</th><th>Товар</th><th>Зміна</th><th>Причина</th><th>Хто</th></tr>' + r.log.map(function (l) {
      return '<tr><td>' + dt(l.created) + '</td><td>' + esc(l.sku || '—') + '</td><td>' + esc(l.name || 'видалено') + '</td><td class="' + (l.delta < 0 ? 'low' : '') + '">' + (l.delta > 0 ? '+' : '') + l.delta + '</td><td>' + esc(l.reason) + '</td><td>' + esc(l.who || '—') + '</td></tr>';
    }).join('') + '</table></div>';
  });
}

/* ---- користувачі ---- */
function vUsers() {
  return api('GET', '/api/admin/users').then(function (r) {
    $('view').innerHTML = '<div class="panel"><h3>Користувачі (' + r.users.length + ')</h3><p class="note">Модератор: товари, склад і замовлення. Адміністратор: усе, включно зі статистикою, видаленням товарів і ролями.</p><table><tr><th>Ім’я</th><th>Email</th><th>Телефон</th><th>Замовлень</th><th>Реєстрація</th><th>Роль</th></tr>' + r.users.map(function (u) {
      return '<tr><td>' + esc(u.name) + '</td><td>' + esc(u.email) + '</td><td>' + esc(u.phone) + '</td><td>' + u.orders + '</td><td>' + dt(u.created) + '</td><td>' + (u.id === USER.id ? ROLES[u.role] + ' (ви)' : '<select data-usr="' + u.id + '">' + Object.keys(ROLES).map(function (k) { return '<option value="' + k + '"' + (u.role === k ? ' selected' : '') + '>' + ROLES[k] + '</option>'; }).join('') + '</select>') + '</td></tr>';
    }).join('') + '</table></div>';
  });
}
/* ---- категорії ---- */
function vCats() {
  return api('GET', '/api/admin/categories').then(function (r) {
    CATS = r.categories; var x = editCat ? CATS.find(function (c) { return c.id === editCat; }) : {};
    var rows = CATS.map(function (c) { return '<tr><td><svg class="ic"><use href="/icons.svg#i-' + esc(c.icon) + '"/></svg></td><td><b>' + esc(c.name) + '</b></td><td>' + c.n + ' шт.</td><td>' + c.sort + '</td><td style="white-space:nowrap"><button class="btn alt sm" data-ce="' + c.id + '">Змінити</button>' + (isAdmin() ? ' <button class="btn alt sm" data-cd="' + c.id + '" style="color:var(--accent)">Видалити</button>' : '') + '</td></tr>'; }).join('');
    $('view').innerHTML = '<div class="cols"><div class="panel"><h3>Категорії (' + CATS.length + ')</h3><table><tr><th></th><th>Назва</th><th>Товарів</th><th>Порядок</th><th></th></tr>' + rows + '</table><p class="note">На сайті показуються категорії, у яких є видимі товари. Якщо видалити категорію з товарами, вони видаляться разом із нею.</p></div>' +
      '<div class="panel"><h3>' + (editCat ? 'Редагувати категорію' : 'Нова категорія') + '</h3><form id="cf" novalidate><label>Назва<input name="name" value="' + esc(x.name || '') + '" placeholder="Наприклад: Подарунки"></label>' +
      '<label>Іконка<select name="icon">' + Object.keys(ICONL).map(function (k) { return '<option value="' + k + '"' + ((x.icon || 'box') === k ? ' selected' : '') + '>' + ICONL[k] + '</option>'; }).join('') + '</select></label>' +
      '<label>Порядок на сайті <span class="note">менше — лівіше; порожньо — в кінець</span><input name="sort" type="number" min="0" value="' + (editCat ? esc(x.sort) : '') + '"></label><div class="err" id="cerr"></div>' +
      '<div class="row"><button class="btn red" type="submit">' + (editCat ? 'Зберегти' : 'Додати категорію') + '</button>' + (editCat ? '<button class="btn alt" type="button" id="ccancel">Скасувати</button>' : '') + '</div></form></div></div>';
    $('cf').onsubmit = function (ev) {
      ev.preventDefault(); var d = {}; new FormData($('cf')).forEach(function (v, k) { d[k] = v; });
      api(editCat ? 'PUT' : 'POST', '/api/admin/categories' + (editCat ? '/' + editCat : ''), d).then(function () { toast('Збережено'); editCat = null; vCats(); }).catch(function (e) { $('cerr').textContent = e.message; });
    };
    if ($('ccancel')) $('ccancel').onclick = function () { editCat = null; vCats(); };
  });
}
/* ---- тексти сайту ---- */
function vSite() {
  return api('GET', '/api/admin/site').then(function (r) {
    var groups = [], by = {};
    r.fields.forEach(function (f) { if (!by[f.group]) { by[f.group] = []; groups.push(f.group); } by[f.group].push(f); });
    function fld(f) {
      return '<label class="' + (f.multi ? 'gf-wide' : '') + '">' + esc(f.label) + (f.multi ? '<textarea name="' + f.key + '" rows="3" data-def="' + esc(f.def) + '">' + esc(f.value) + '</textarea>' : '<input name="' + f.key + '" value="' + esc(f.value) + '" data-def="' + esc(f.def) + '">') + '</label>';
    }
    $('view').innerHTML = '<form id="sf" novalidate><div class="panel"><div class="row" style="justify-content:space-between;flex-wrap:wrap"><div><h3>Тексти головної сторінки</h3><p class="note">Змініть потрібні поля й натисніть «Зберегти». Порожнє поле повертає стандартний текст. Зміни з’являються на сайті одразу.</p></div><div class="row"><a class="btn alt" href="/" target="_blank" rel="noopener">Відкрити сайт</a><button class="btn alt" type="button" id="sreset">Стандартні тексти</button><button class="btn red" type="submit">Зберегти</button></div></div></div>' +
      groups.map(function (g) { return '<div class="panel"><h3>' + esc(g) + '</h3><div class="grid-f">' + by[g].map(fld).join('') + '</div></div>'; }).join('') + '</form>';
    $('sreset').onclick = function () { document.querySelectorAll('#sf [data-def]').forEach(function (e) { e.value = e.dataset.def; }); toast('Стандартні тексти підставлено — натисніть «Зберегти»'); };
    $('sf').onsubmit = function (ev) {
      ev.preventDefault(); var v = {}; new FormData($('sf')).forEach(function (val, k) { v[k] = val; });
      api('PUT', '/api/admin/site', { values: v }).then(function () { toast('Збережено. Тексти на сайті оновлено'); }).catch(function (e) { toast(e.message); });
    };
  });
}
/* ---- постачальник ---- */

var SUPST = { new: 'Нове', confirmed: 'Підтверджено', shipped: 'Відправлено', received: 'Отримано', refused: 'Відмова', returned: 'Повернено', cancelled: 'Скасовано' };
function supBlock(o) {
  if (!o.sup_id && !o.items.some(function (i) { return i.supplier_id; })) return '';
  var b = '<div class="supb" data-oid="' + o.id + '" style="margin-top:8px"><small>Постачальник: ' + (o.sup_id ? '<b>' + esc(SUPST[o.sup_status] || o.sup_status || '—') + '</b>' + (o.sup_ttn ? ' · ТТН <b>' + esc(o.sup_ttn) + '</b>' + (o.sup_ttn_status ? ' (' + esc(o.sup_ttn_status) + ')' : '') : '') : 'не відправлено') + '</small>' + (o.sup_err ? '<div class="err">' + esc(o.sup_err) + '</div>' : '') + '<div class="row" style="flex-wrap:wrap;margin-top:6px">';
  if (!o.sup_id && o.status !== 'cancelled') b += '<button class="btn alt sm" data-sup="check">Перевірити</button><button class="btn sm" data-sup="send">Відправити постачальнику</button>';
  if (o.sup_id) b += '<button class="btn alt sm" data-sup="refresh">Оновити статус</button>' + (['new', 'confirmed'].indexOf(o.sup_status || 'new') > -1 ? '<button class="btn alt sm" data-sup="cancel">Скасувати в постачальника</button>' : '');
  return b + '</div></div>';
}
function vSup() {
  return api('GET', '/api/admin/supplier').then(function (r) {
    var c = r.cfg, l = r.last;
    function chk(n, on, t) { return '<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="' + n + '"' + (on ? ' checked' : '') + '> ' + t + '</label>'; }
    var st = l ? dt(l.at) + (l.ok ? ' — готово: нових ' + l.created + ', оновлено ' + l.updated + (l.missing ? ', зникло з фіду ' + l.missing : '') : ' — <span class="err">помилка: ' + esc(l.msg) + '</span>') : 'ще не оновлювалось';
    $('view').innerHTML = '<div class="cols"><div class="panel"><h3>Фід постачальника</h3><p class="note">Ціни у фіді вже включають націнку, яку ви задали в кабінеті постачальника. Тут можна додати свою націнку зверху.</p><form id="supf" novalidate>' +
      '<label>Посилання на XML-фід <span class="note">' + (r.hasUrl ? 'збережено: ' + esc(r.urlMasked) + '. Залиште порожнім, щоб не змінювати' : 'кабінет постачальника → «Інтеграції» → «Посилання на ваш фід»') + '</span><input name="url" placeholder="https://…" autocomplete="off"></label>' +
      '<div class="f2"><label>Додаткова націнка, %<input name="markup" type="number" min="0" max="500" step="0.1" value="' + esc(c.markup) + '"></label><label>Оновлювати кожні, годин <span class="note">0 — лише вручну</span><input name="interval" type="number" min="0" max="168" value="' + esc(c.interval) + '"></label></div>' +
      '<label>Залишок, якщо у фіді немає кількості <span class="note">для позицій «в наявності»</span><input name="defStock" type="number" min="0" max="1000" value="' + esc(c.defStock) + '"></label>' +
      '<label>API-ключ постачальника <span class="note">' + (r.hasKey ? (r.keyEnv ? 'задано змінною PROTOVAR_API_KEY' : 'збережено') + '. Залиште порожнім, щоб не змінювати' : 'кабінет постачальника → Профіль → API') + '</span><input name="apiKey" type="password" autocomplete="off"></label>' +
      '<label>Відправка замовлень постачальнику<select name="sendMode">' + [['confirm', 'Після підтвердження замовлення (рекомендовано)'], ['manual', 'Лише вручну, кнопкою'], ['auto', 'Одразу після оформлення']].map(function (m) { return '<option value="' + m[0] + '"' + (c.sendMode === m[0] ? ' selected' : '') + '>' + m[1] + '</option>'; }).join('') + '</select></label>' +
      chk('hideOut', c.hideOut, 'Ховати товари, яких немає в наявності') + chk('syncPrice', c.syncPrice, 'Оновлювати ціни з фіду') + chk('autoAdd', c.autoAdd, 'Автоматично додавати нові товари з обраних категорій') +
      '<div class="err" id="serr"></div><button class="btn red" type="submit">Зберегти налаштування</button></form></div>' +
      '<div class="panel"><h3>Стан</h3><p>Товарів від постачальника на сайті: <b>' + r.count + '</b></p><p>Останнє оновлення: ' + st + '</p><div class="row" style="flex-wrap:wrap"><button class="btn alt" id="supsync"' + (r.hasUrl ? '' : ' disabled') + '>Оновити ціни й залишки зараз</button><button class="btn alt" id="suptest"' + (r.hasKey ? '' : ' disabled') + '>Перевірити API-ключ</button><button class="btn red" id="supload"' + (r.hasUrl ? '' : ' disabled') + '>Завантажити каталог з фіду</button></div><pre id="suptestout" class="note" style="white-space:pre-wrap"></pre><p class="note">Webhook для статусів і ТТН: вкажіть у кабінеті постачальника (Профіль) адресу <b>' + esc(location.origin) + '/api/supplier/webhook</b>. Працює на публічному https-домені; без нього статуси оновлюються самі кожні 20 хвилин.</p><p class="note">Оновлення не змінює назви, описи й фото, які ви відредагували. Змінюються лише ціни, залишки та розміри.</p></div></div><div id="suptree"></div>';
    $('supf').onsubmit = function (ev) {
      ev.preventDefault(); var d = {}; new FormData($('supf')).forEach(function (v, k) { d[k] = v; });
      ['hideOut', 'syncPrice', 'autoAdd'].forEach(function (k) { d[k] = !!d[k]; });
      api('PUT', '/api/admin/supplier', d).then(function () { toast('Збережено'); vSup(); }).catch(function (e) { $('serr').textContent = e.message; });
    };
    $('suptest').onclick = function () { var b = this; b.disabled = true; api('POST', '/api/admin/supplier/test', {}).then(function (x) { $('suptestout').textContent = 'Ключ дійсний. ' + JSON.stringify(x.balance || x.me).slice(0, 400); }).catch(function (e) { $('suptestout').textContent = 'Помилка: ' + e.message; }).then(function () { b.disabled = false; }); };
    $('supsync').onclick = function () { var b = this; b.disabled = true; b.textContent = 'Оновлення…'; api('POST', '/api/admin/supplier/sync', {}).then(function () { vSup(); }).catch(function (e) { toast(e.message); vSup(); }); };
    $('supload').onclick = function () {
      var b = this; b.disabled = true; $('suptree').innerHTML = '<div class="panel"><p>Завантаження каталогу… Це може зайняти до хвилини.</p></div>';
      api('POST', '/api/admin/supplier/load', {}).then(drawTree).catch(function (e) { $('suptree').innerHTML = '<div class="panel"><p class="err">' + esc(e.message) + '</p></div>'; b.disabled = false; });
    };
  });
}
function drawTree(r) {
  var by = {}, kids = {}, sel = {}; r.selected.forEach(function (i) { sel[i] = 1; });
  r.categories.forEach(function (c) { by[c.id] = c; (kids[c.parent] = kids[c.parent] || []).push(c.id); });
  function tot(id, seen) { seen = seen || {}; if (seen[id]) return 0; seen[id] = 1; return (by[id] ? by[id].n : 0) + (kids[id] || []).reduce(function (a, k) { return a + tot(k, seen); }, 0); }
  var rows = [];
  function walk(id, d, seen) {
    if (seen[id] || !by[id]) return; seen[id] = 1;
    var t = tot(id); if (t > 0) rows.push('<label class="trow" data-name="' + esc(by[id].name.toLowerCase()) + '" style="padding-left:' + (6 + d * 18) + 'px"><input type="checkbox" data-cat="' + esc(id) + '"' + (sel[id] ? ' checked' : '') + '> ' + esc(by[id].name) + ' <span class="note">(' + by[id].n + (t !== by[id].n ? ' / ' + t : '') + ')</span></label>');
    (kids[id] || []).sort(function (a, b) { return by[a].name.localeCompare(by[b].name, 'uk'); }).forEach(function (k) { walk(k, d + 1, seen); });
  }
  var seen = {}; r.categories.filter(function (c) { return !c.parent || !by[c.parent]; }).sort(function (a, b) { return a.name.localeCompare(b.name, 'uk'); }).forEach(function (c) { walk(c.id, 0, seen); });
  $('suptree').innerHTML = '<div class="panel"><h3>Каталог постачальника: ' + r.items + ' товарів</h3><p class="note">Позначте категорії, які потрібно імпортувати. У дужках: товарів у категорії / разом із підкатегоріями. Батьківська галочка вмикає всі підкатегорії.</p>' +
    '<div class="f2"><label>Пошук категорії<input id="tsearch" placeholder="Наприклад: термобілизна"></label><label>Куди додавати<select id="ttarget"><option value="auto">Автоматично: категорії за назвою постачальника</option>' + r.ourCats.map(function (c) { return '<option value="' + esc(c.slug) + '"' + (r.target === c.slug ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') + '</select></label></div>' +
    '<div class="tree" id="ttree">' + (rows.join('') || '<p class="note">Категорій із товарами не знайдено.</p>') + '</div><div class="row" style="margin-top:12px;flex-wrap:wrap"><button class="btn red" id="timp">Імпортувати вибрані</button><span id="tcount" class="note"></span></div></div>';
  function desc(id, f) { (kids[id] || []).forEach(function (k) { var el = document.querySelector('#ttree [data-cat="' + k + '"]'); if (el) el.checked = f; desc(k, f); }); }
  function count() { var n = 0, a = []; document.querySelectorAll('#ttree [data-cat]:checked').forEach(function (e) { n += by[e.dataset.cat].n; a.push(e.dataset.cat); }); $('tcount').textContent = 'Обрано товарів: ' + n; $('timp').disabled = !a.length; return a; }
  $('ttree').addEventListener('change', function (e) { if (e.target.dataset.cat) { desc(e.target.dataset.cat, e.target.checked); count(); } });
  $('tsearch').oninput = function () { var q = this.value.trim().toLowerCase(); document.querySelectorAll('#ttree .trow').forEach(function (r) { r.style.display = !q || r.dataset.name.indexOf(q) > -1 ? '' : 'none'; }); };
  $('timp').onclick = function () {
    var cats = count(), b = this; if (!cats.length) return; b.disabled = true; b.textContent = 'Імпорт…';
    api('POST', '/api/admin/supplier/import', { cats: cats, target: $('ttarget').value }).then(function (x) { toast('Створено: ' + x.created + ', оновлено: ' + x.updated); vSup(); }).catch(function (er) { toast(er.message); b.disabled = false; b.textContent = 'Імпортувати вибрані'; });
  };
  count();
}
/* ---- безпека ---- */
function vSec() {
  var adm = isAdmin();
  return Promise.all([api('GET', '/api/me'), adm ? api('GET', '/api/admin/auth') : Promise.resolve(null)]).then(function (x) {
    var me = x[0].user, a = x[1] ? x[1].cfg : null;
    var h = '<div class="cols"><div class="panel"><h3>Двофакторний захист (2FA)</h3>';
    if (me.totp_on) h += '<p>Увімкнено. Для входу потрібен код із застосунку.</p><form id="tfaOff" novalidate><label>Пароль<input name="password" type="password" autocomplete="current-password"></label><label>Код із застосунку<input name="code" inputmode="numeric" autocomplete="one-time-code"></label><div class="err" id="toerr"></div><button class="btn alt" type="submit">Вимкнути 2FA</button></form>';
    else h += '<p class="note">Рекомендуємо для всіх співробітників. Потрібен застосунок-автентифікатор: Google Authenticator, Microsoft Authenticator, Authy тощо.</p><button class="btn red" id="tfaStart">Увімкнути 2FA</button><div id="tfaBox"></div>';
    h += '</div>';
    if (adm) h += '<div class="panel"><h3>Вхід покупців через Google та Apple</h3><p class="note">Потрібен публічний https-домен. Google: Google Cloud Console → API та служби → Облікові дані → OAuth client ID (Web), у «Authorized JavaScript origins» додайте адресу сайту. Apple: Apple Developer → Identifiers → Services ID з увімкненим Sign in with Apple, домен і Return URL. Apple не працює на localhost.</p><form id="authf" novalidate><label>Google Client ID<input name="googleClientId" value="' + esc(a.googleClientId) + '" placeholder="123456-abc.apps.googleusercontent.com"></label><label>Apple Services ID<input name="appleClientId" value="' + esc(a.appleClientId) + '" placeholder="com.example.market.web"></label><label>Apple Return URL<input name="appleRedirect" value="' + esc(a.appleRedirect) + '" placeholder="https://ваш-домен/"></label><div class="err" id="aerr"></div><button class="btn red" type="submit">Зберегти</button></form></div>';
    $('view').innerHTML = h + '</div>';
    if ($('tfaStart')) $('tfaStart').onclick = function () {
      api('POST', '/api/2fa/setup', {}).then(function (r) {
        $('tfaStart').hidden = true;
        $('tfaBox').innerHTML = '<p>1. У застосунку оберіть «Додати акаунт» → «Ввести ключ налаштування» (тип: за часом).<br>2. Вставте ключ:</p><p><b style="word-break:break-all;font-size:18px">' + esc(r.secret) + '</b></p><form id="tfaOn" novalidate><label>3. Введіть 6-значний код із застосунку<input name="code" inputmode="numeric" autocomplete="one-time-code"></label><div class="err" id="tnerr"></div><button class="btn red" type="submit">Підтвердити й увімкнути</button></form>';
        $('tfaOn').onsubmit = function (e) {
          e.preventDefault(); api('POST', '/api/2fa/enable', { code: $('tfaOn').code.value }).then(function (x) {
            USER.totp_on = true; $('tfaBox').innerHTML = '<p><b>2FA увімкнено.</b> Збережіть коди відновлення, кожен спрацьовує один раз. Вони не покажуться знову:</p><pre style="font-size:16px">' + x.recovery.map(esc).join('\n') + '</pre>';
          }).catch(function (er) { $('tnerr').textContent = er.message; });
        };
      }).catch(function (er) { toast(er.message); });
    };
    if ($('tfaOff')) $('tfaOff').onsubmit = function (e) {
      e.preventDefault(); var f = $('tfaOff'); api('POST', '/api/2fa/disable', { password: f.password.value, code: f.code.value }).then(function () { toast('2FA вимкнено'); USER.totp_on = false; vSec(); }).catch(function (er) { $('toerr').textContent = er.message; });
    };
    if ($('authf')) $('authf').onsubmit = function (e) {
      e.preventDefault(); var d = {}; new FormData($('authf')).forEach(function (v, k) { d[k] = v; });
      api('PUT', '/api/admin/auth', d).then(function () { toast('Збережено'); }).catch(function (er) { $('aerr').textContent = er.message; });
    };
  });
}
/* ---- реклама: піксель та Conversions API ---- */
function vTrack() {
  return api('GET', '/api/admin/track').then(function (r) {
    var c = r.cfg, m = c.meta, t = c.tiktok;
    function chk(n, on, txt) { return '<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="' + n + '"' + (on ? ' checked' : '') + '> ' + txt + '</label>'; }
    function tok(n, has) { return '<label>Access token (Conversions API) <span class="note">' + (has ? 'збережено, залиште порожнім щоб не змінювати' : 'не задано') + '</span><input name="' + n + '" type="password" autocomplete="off"></label>'; }
    $('view').innerHTML = '<div class="cols"><div class="panel"><form id="trkf" novalidate>' +
      '<h3>Meta: Facebook та Instagram</h3>' + chk('m_enabled', m.enabled, 'Увімкнути піксель і Conversions API') +
      '<label>Pixel ID (набір даних)<input name="m_pixelId" value="' + esc(m.pixelId) + '" placeholder="1234567890123456"></label>' + tok('m_token', m.hasToken) +
      '<label>Test Event Code <span class="note">лише для перевірки</span><input name="m_testCode" value="' + esc(m.testCode) + '" placeholder="TEST12345"></label>' +
      '<h3 style="margin-top:14px">TikTok</h3>' + chk('t_enabled', t.enabled, 'Увімкнути піксель і Events API') +
      '<label>Pixel ID<input name="t_pixelCode" value="' + esc(t.pixelCode) + '" placeholder="C1ABC23DEF45GH"></label>' + tok('t_token', t.hasToken) +
      '<label>Test Event Code <span class="note">лише для перевірки</span><input name="t_testCode" value="' + esc(t.testCode) + '" placeholder="TEST12345"></label>' +
      '<h3 style="margin-top:14px">Загальне</h3>' + chk('consentRequired', c.consentRequired, 'Просити згоду на cookies перед запуском пікселя (рекомендовано)') +
      '<label>Валюта подій<input name="currency" value="' + esc(c.currency) + '" maxlength="3"></label>' +
      '<div class="err" id="terr2"></div><div class="row" style="flex-wrap:wrap"><button class="btn red" type="submit">Зберегти</button><button class="btn alt" type="button" data-trktest="meta">Тест Meta</button><button class="btn alt" type="button" data-trktest="tiktok">Тест TikTok</button></div><p class="note" id="trktestout"></p></form></div>' +
      '<div class="panel"><h3>Як підключити</h3><p class="note"><b>Meta:</b> Events Manager → Джерела даних → ваш піксель → Налаштування → Conversions API → «Створити access token». Test Event Code: вкладка «Тестові події».<br><b>TikTok:</b> Ads Manager → Events → Web Events → ваш піксель → Settings → Events API → «Generate Access Token». Test Event Code: вкладка «Test Events».<br>Після збереження натисніть «Тест»: подія з’явиться на вкладці тестових подій платформи.</p>' +
      '<h3>UTM-мітки для оголошень</h3><p class="note">Вставте в поле «Параметри URL» кожного оголошення. Тоді замовлення покажуть джерело й кампанію.</p><p class="note"><b>Facebook / Instagram:</b><br><code style="word-break:break-all">utm_source=facebook&amp;utm_medium=paid&amp;utm_campaign={{campaign.name}}&amp;utm_content={{ad.name}}&amp;utm_term={{adset.name}}</code></p><p class="note"><b>TikTok:</b><br><code style="word-break:break-all">utm_source=tiktok&amp;utm_medium=paid&amp;utm_campaign=__CAMPAIGN_NAME__&amp;utm_content=__CID_NAME__&amp;utm_term=__AID_NAME__</code></p>' +
      '<p class="note">Події: PageView, ViewContent, AddToCart, InitiateCheckout, CompleteRegistration, Purchase. Покупка йде і з браузера, і з сервера з однаковим event_id, тому дублів немає. Email і телефон передаються лише у хешованому вигляді (SHA-256) і лише за згодою покупця.</p></div></div>' +
      '<div class="cols"><div class="panel"><h3>Замовлення за джерелами (30 днів)</h3><table><tr><th>Джерело</th><th>Кампанія</th><th>Замовлень</th><th>Виторг</th></tr>' + (r.stats.map(function (s) { return '<tr><td>' + esc(s.src) + '</td><td>' + esc(s.camp) + '</td><td>' + s.n + '</td><td>' + money(s.rev) + '</td></tr>'; }).join('') || '<tr><td colspan="4">Поки немає замовлень</td></tr>') + '</table></div>' +
      '<div class="panel"><h3>Журнал відправки подій</h3><table><tr><th>Час</th><th>Платформа</th><th>Подія</th><th>Результат</th></tr>' + (r.log.map(function (l) { return '<tr><td>' + dt(l.t) + '</td><td>' + esc(l.platform) + '</td><td>' + esc(l.event) + '</td><td class="' + (l.ok ? '' : 'low') + '">' + (l.ok ? 'OK' : esc(l.msg)) + '</td></tr>'; }).join('') || '<tr><td colspan="4">Подій ще не було</td></tr>') + '</table></div></div>';
    $('trkf').onsubmit = function (e) {
      e.preventDefault(); var f = $('trkf');
      api('PUT', '/api/admin/track', { meta: { enabled: f.m_enabled.checked, pixelId: f.m_pixelId.value, token: f.m_token.value, testCode: f.m_testCode.value }, tiktok: { enabled: f.t_enabled.checked, pixelCode: f.t_pixelCode.value, token: f.t_token.value, testCode: f.t_testCode.value }, consentRequired: f.consentRequired.checked, currency: f.currency.value })
        .then(function () { toast('Збережено'); vTrack(); }).catch(function (er) { $('terr2').textContent = er.message; });
    };
    document.querySelectorAll('[data-trktest]').forEach(function (b) { b.onclick = function () { var p = b.dataset.trktest; $('trktestout').textContent = 'Відправка…'; api('POST', '/api/admin/track/test', { platform: p }).then(function (x) { $('trktestout').textContent = (p === 'meta' ? 'Meta' : 'TikTok') + ': ' + x.msg; vTrackLogOnly(); }).catch(function (er) { $('trktestout').textContent = er.message; }); }; });
  });
}
function vTrackLogOnly() { setTimeout(function () { if (TAB === 'track' && document.getElementById('trktestout')) { var t = document.getElementById('trktestout').textContent; vTrack().then(function () { document.getElementById('trktestout').textContent = t; }); } }, 300); }
start();
