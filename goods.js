/*
 * Товар Neko Baby — расчёт для мини-приложения (общий для Apps Script и проверки в Node).
 * Вход — таблицы «учёта» как текст (getDisplayValues), выход — то, что показывает страница goods.html.
 * Правила — документ проекта «claude/Пошив — правила расчёта.md». Все имена начинаются с tv, данных в файле нет.
 *
 * Спрос (решение владельца 27.12.2026): заказы WB за последние 14 полных дней × рост и спад по его прогнозу.
 */

// ───────── помощники ─────────
function tvNum(v) {
  if (typeof v === 'number') return isFinite(v) ? v : 0;
  var s = String(v == null ? '' : v).trim();
  if (!s) return 0;
  var neg = /^[-−–]\s*\d/.test(s);
  s = s.replace(/[^\d,.]/g, '');
  if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(',', '.');
  var n = parseFloat(s);
  return isFinite(n) ? (neg ? -n : n) : 0;
}
function tvIso(v) {
  var s = String(v == null ? '' : v).trim(), m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  if (m) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? m[0] : '';
}
function tvAdd(iso, n) { var d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function tvDays(a, b) { return Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5); }
function tvMonthLater(iso) {
  var y = +iso.slice(0, 4), m = +iso.slice(5, 7), d = +iso.slice(8, 10);
  m++; if (m > 12) { m = 1; y++; }
  var last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return y + '-' + ('0' + m).slice(-2) + '-' + ('0' + Math.min(d, last)).slice(-2);
}
function tvMonthEnd(iso) { return iso.slice(0, 8) + ('0' + new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7), 0)).getUTCDate()).slice(-2); }
function tvMax(a, b) { return a > b ? a : b; }
function tvR(x, n) { var k = Math.pow(10, n || 0); return Math.round(x * k) / k; }
function tvLabel(rows, re) { for (var i = 0; i < rows.length; i++) if (re.test(String(rows[i][0] || ''))) return rows[i][1]; return ''; }

// ───────── параметры ─────────
var TV_FAB_HOL = [['2027-03-08', '2027-03-11'], ['2027-05-15', '2027-05-19']]; // байрамы: пошив стоит
var TV_H = 270;        // горизонт расчёта, дней

function tvParams(src) {
  var S = src.settings || [], g = function (re, d) { return tvNum(tvLabel(S, re)) || d; };
  return { sew: g(/^Пошив ранее шитой модели/, 30), auto: g(/^Карго авто в пути/, 21), air: g(/^Авиа в пути/, 7),
    ff: g(/^Фулфилмент до продажи/, 7), pay: g(/^Срок оплаты партии/, 70), min: g(/^Минимум на модель в заказе/, 300),
    hardMin: 200, step: 5, mult: 2, ret: 10, safety: 10, skip: 10, one: g(/^Один размер без товара/, 30), window: 14, shareWindow: 28 };
}

// Приход в Россию 31.12–11.01 переносится на 12.01 (владелец 16.11.2026)
function tvHoliday(iso) {
  var md = iso.slice(5), y = +iso.slice(0, 4);
  if (md === '12-31') return (y + 1) + '-01-12';
  if (md <= '01-11') return y + '-01-12';
  return iso;
}
// Дни обработки на ФФ: 31.12–03.01 фулфилмент закрыт
function tvFF(iso, n) {
  var d = iso;
  while (n > 0) { d = tvAdd(d, 1); var md = d.slice(5); if (md === '12-31' || md <= '01-03') continue; n--; }
  return d;
}
function tvSaleFromShip(ship, air, p) { return tvFF(tvHoliday(tvAdd(ship, air ? p.air : p.auto)), p.ff); }
function tvReady(start, p) {
  var end = tvAdd(start, p.sew);
  TV_FAB_HOL.forEach(function (h) {
    if (start <= h[1] && end >= h[0]) end = tvAdd(end, tvDays(h[0] > start ? h[0] : start, h[1] < end ? h[1] : end) + 1);
  });
  return end;
}
function tvSaleFromStart(start, p) { return tvSaleFromShip(tvReady(start, p), false, p); }

// ───────── справочник моделей и размеров ─────────
// «Модели»: A модель, B статус, D действует с, E цена пошива $, G nmID; J модель, K №, L размер WB, M в истории, N у фабрики, O в учёте
function tvFabRu(f) { // «6 ay» → «6 мес», «1 yaş» → «1 год», «2 yaş» → «2 года»
  var m = String(f || '').match(/(\d+)\s*(ay|ya)/i);
  if (!m) return '';
  return m[1] + (/^ay/i.test(m[2]) ? ' мес' : (+m[1] === 1 ? ' год' : (+m[1] < 5 ? ' года' : ' лет')));
}
function tvModels(src, today) {
  var list = [], by = {};
  (src.models || []).slice(1).forEach(function (r) {
    var n = String(r[0] || '').trim();
    if (n) {
      var o = by[n], from = tvIso(r[3]);
      if (!o) { o = by[n] = { name: n, status: String(r[1] || '').trim(), price: 0, nm: '', from: '', sizes: [] }; list.push(o); }
      if (from <= today && from >= o.from) { o.from = from; o.price = tvNum(r[4]) || o.price; }
      if (r[6]) o.nm = String(r[6]).replace(/\D/g, '');
    }
  });
  (src.models || []).slice(1).forEach(function (r) {
    var o = by[String(r[9] || '').trim()];
    if (!o || !r[10]) return;
    var wb = String(r[11] || '').trim(), fab = String(r[13] || '').trim(), ru = tvFabRu(fab);
    o.sizes.push({ i: +tvNum(r[10]), wb: wb, fab: fab, ru: ru, alias: [wb, String(r[12] || '').trim(), String(r[14] || '').trim(), ru] });
  });
  list.forEach(function (o) { o.sizes.sort(function (a, b) { return a.i - b.i; }); });
  return { list: list, by: by };
}
function tvSizeIdx(model, name) {
  var s = String(name || '').trim();
  for (var k = 0; k < 2; k++) for (var i = 0; i < model.sizes.length; i++) {
    var z = model.sizes[i];
    if (k === 0 ? z.wb === s : z.alias.indexOf(s) >= 0) return i;
  }
  return -1;
}

// ───────── остатки и заказы WB ─────────
function tvStock(src, M) {
  var last = '', hist = {}, cur = {}, others = {};
  var rows = (src.stock || []).slice(1).map(function (r) {
    var d = tvIso(r[0]); if (d > last) last = d;
    return { d: d, m: String(r[1] || '').trim(), s: String(r[4] || '').trim(), wb: tvNum(r[5]), own: tvNum(r[6]), to: tvNum(r[7]), from: tvNum(r[8]) };
  });
  rows.forEach(function (r) {
    if (!r.d) return;
    var mo = M.by[r.m], i = mo && mo.sizes.length ? tvSizeIdx(mo, r.s) : -1;
    if (i >= 0) {
      var k = r.m + '|' + i;
      (hist[k] = hist[k] || {})[r.d] = { wb: r.wb, own: r.own };
      if (r.d === last) { var c = cur[k] = cur[k] || { wb: 0, own: 0, to: 0, from: 0 }; c.wb += r.wb; c.own += r.own; c.to += r.to; c.from += r.from; }
    } else if (r.d === last) {
      (others[r.m] = others[r.m] || []).push({ size: r.s, wb: r.wb, ff: r.own, to: r.to, from: r.from });
    }
  });
  return { date: last, hist: hist, cur: cur, others: others };
}
function tvOrders(src, M) {
  var cnt = {}, last = '';
  (src.orders || []).slice(1).forEach(function (r) {
    var d = tvIso(r[0]), m = String(r[1] || '').trim(), mo = M.by[m];
    if (!d || !mo) return;
    if (d > last) last = d;
    var q = tvNum(r[5]), i = tvSizeIdx(mo, r[4]), a = m + '|*', b = m + '|' + i;
    (cnt[a] = cnt[a] || {})[d] = (cnt[a][d] || 0) + q;
    if (i >= 0) (cnt[b] = cnt[b] || {})[d] = (cnt[b][d] || 0) + q;
  });
  return { cnt: cnt, last: last };
}

// ───────── партии ─────────
// «Партии»: A ID, C модель, D доставка, E:I размеры, K цена, M заказ отдан, N отгрузка план, O факт, Q в продаже факт,
// S статус, V дошито, W прибыло в РФ, X где сейчас, Z готово
function tvBatches(src, M, st, p, day0) {
  var out = [];
  (src.batches || []).slice(1).forEach(function (r) {
    var id = String(r[0] || '').trim(), mo = M.by[String(r[2] || '').trim()];
    if (!id || !mo) return;
    var q = [4, 5, 6, 7, 8].map(function (c) { return Math.round(tvNum(r[c])); });
    var b = { id: id, model: mo.name, air: /авиа/i.test(String(r[3] || '')), q: q, qty: q.reduce(function (a, x) { return a + x; }, 0),
      price: tvNum(r[10]), given: tvIso(r[12]), plan: tvIso(r[13]), ship: tvIso(r[14]), sale: tvIso(r[16]), rf: tvIso(r[22]),
      sewn: tvIso(r[21]), ready: tvIso(r[25]), where: String(r[23] || ''), status: String(r[18] || ''), note: '' };
    if (b.qty) out.push(b);
  });
  var planned = out.filter(function (b) { return !b.ship && !b.rf && !b.air && b.plan > day0; }).map(function (b) { return b.plan; }).sort();
  out.forEach(function (b) {
    var mo = M.by[b.model], soon = tvAdd(day0, 1);
    if (b.sale) { b.stage = 'sold'; return; }
    if (b.rf) {
      // ФФ уже выставил партию? Прирост «своего склада» после прихода не меньше половины партии.
      var inc = 0;
      b.q.forEach(function (n, i) {
        if (!n) return;
        var h = st.hist[b.model + '|' + i] || {}, prev = null;
        Object.keys(h).sort().forEach(function (d) { if (d < tvAdd(b.rf, -1)) return; if (prev !== null && h[d].own > prev) inc += h[d].own - prev; prev = h[d].own; });
      });
      if (inc >= b.qty * 0.5) { b.stage = 'sold'; b.guess = true; return; }
      b.stage = 'ff'; b.on = tvMax(tvFF(b.rf, p.ff), tvAdd(day0, 2));
      return;
    }
    if (b.ship) {
      var eta = tvAdd(b.ship, b.air ? p.air : p.auto);
      b.stage = 'way'; b.eta = tvHoliday(tvMax(eta, soon));
      if (eta < day0) { b.late = tvDays(eta, day0); b.note = 'ждали ' + tvRu(eta); }
      b.on = tvFF(b.eta, p.ff);
      return;
    }
    b.stage = /шьётся/i.test(b.where + ' ' + b.status) && !b.sewn ? 'sew' : 'ready';
    var s = b.plan || (b.stage === 'sew' && b.given ? tvReady(b.given, p) : '') || b.ready || soon;
    if (s < day0) {
      // срок отгрузки прошёл, а отметки «отправлено» нет: считаем, что уедет с ближайшей запланированной машиной
      var nx = planned.filter(function (d) { return tvDays(day0, d) <= 21; })[0] || soon;
      b.missed = s; b.note = 'отгрузка была на ' + tvRu(s) + ', отметки нет; считаю с ' + tvRu(nx);
      s = nx;
    }
    b.shipOn = tvMax(s, day0); b.eta = tvHoliday(tvAdd(b.shipOn, b.air ? p.air : p.auto)); b.on = tvFF(b.eta, p.ff);
  });
  return out;
}
function tvRu(iso) { return iso ? iso.slice(8, 10) + '.' + iso.slice(5, 7) : ''; }
var TV_MON = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
function tvSh(iso) { return iso ? +iso.slice(8, 10) + ' ' + TV_MON[+iso.slice(5, 7) - 1] : ''; }
function tvPl(n, a, b, c) { var x = Math.abs(n) % 100, y = x % 10; return n + ' ' + (x > 10 && x < 20 ? c : (y === 1 ? a : (y > 1 && y < 5 ? b : c))); }
function tvSp(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0'); }

// ───────── брак ─────────
// «ФФ по партиям»: A ID, B модель, C отгружено, D пришло на ФФ, E принято, G годных, H брак, J брак по размерам, K хранится до,
// L фабрике сообщено, M что с браком, N зачёт $, O потери $
// Таблица ФФ, листы «привоз ДД.ММ»: C артикул WB, H размер («80 / 1 год»), K принято, L брак (строки — по порядку размеров модели)
function tvParseSizes(text, mo) {
  var q = mo.sizes.map(function () { return 0; });
  String(text || '').split(/[·;\n]/).forEach(function (part) {
    var m = part.match(/^\s*(.+?)\s*[—–-]\s*(\d+)\s*$/);
    if (!m) return;
    var i = tvSizeIdx(mo, m[1]);
    if (i < 0) { var a = m[1].match(/^(\d+)\s*(мес|год|лет|г)/); if (a) mo.sizes.forEach(function (z, k) { if (i < 0 && z.ru && parseInt(z.ru, 10) === +a[1] && /мес/.test(z.ru) === /мес/.test(a[2])) i = k; }); }
    if (i >= 0) q[i] += +m[2];
  });
  return q;
}
function tvDefects(src, M, batches, today) {
  var byId = {}, rows = [], ship = [];
  batches.forEach(function (b) { byId[b.id] = b; });
  Object.keys(src.ship || {}).forEach(function (name) {
    var m = name.match(/^привоз\s+(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?/i);
    if (!m) return;
    var y = m[3] ? (m[3].length === 2 ? '20' + m[3] : m[3]) : today.slice(0, 4), d = y + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
    if (!m[3] && d > tvAdd(today, 3)) d = (+y - 1) + d.slice(4);
    var per = {};
    src.ship[name].slice(1).forEach(function (r) {
      var nm = String(r[2] || '').replace(/\D/g, ''), mo = M.list.filter(function (x) { return nm && x.nm === nm; })[0];
      if (!mo) return;
      var o = per[mo.name] = per[mo.name] || { n: 0, def: mo.sizes.map(function () { return 0; }), acc: 0, any: false };
      var i = o.n++, a = tvNum(r[10]), f = tvNum(r[11]);
      if (a) o.acc += a;
      if (String(r[11] || '').trim() !== '') o.any = true;
      if (i < o.def.length) o.def[i] += f;
    });
    ship.push({ date: d, per: per });
  });
  ship.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  var seen = {};
  (src.ffb || []).slice(1).forEach(function (r) {
    var id = String(r[0] || '').trim(), mo = M.by[String(r[1] || '').trim()], b = byId[id];
    if (!id || !mo) return;
    seen[id] = 1;
    var d = tvIso(r[3]), approx = false;
    if (!d && b) { d = b.sale || (b.rf ? tvAdd(b.rf, 1) : ''); approx = true; }
    rows.push({ date: d, approx: approx, id: id, model: mo.name, shipped: tvNum(r[2]), accepted: tvNum(r[4]), defect: tvNum(r[7]),
      sizes: tvParseSizes(r[9], mo), till: tvIso(r[10]), told: tvIso(r[11]) || String(r[11] || '').trim(), what: String(r[12] || ''),
      credit: tvNum(r[13]), usd: tvNum(r[14]), src: 'acc' });
  });
  // партии, которых в учёте на листе «ФФ по партиям» ещё нет, — брак прямо из таблицы ФФ
  batches.forEach(function (b) {
    if (seen[b.id] || !b.rf) return;
    var sh = ship.filter(function (s) { return s.date >= b.rf && tvDays(b.rf, s.date) <= 14 && s.per[b.model]; })[0];
    var mo = M.by[b.model];
    if (!sh) { rows.push({ date: b.sale || tvAdd(b.rf, 1), approx: true, id: b.id, model: b.model, shipped: b.qty, accepted: 0, defect: null, sizes: [], src: 'none' }); return; }
    var o = sh.per[b.model];
    // если одним привозом пришли две партии одной модели — брак относим к первой, вторую показываем вместе с ней
    if (o.used) { o.used.id += ', ' + b.id; o.used.shipped += b.qty; return; }
    var sum = o.def.reduce(function (a, x) { return a + x; }, 0);
    o.used = { date: sh.date, approx: false, id: b.id, model: b.model, shipped: b.qty, accepted: o.acc, defect: o.any ? sum : (Object.keys(sh.per).some(function (k) { return sh.per[k].any; }) ? 0 : null),
      sizes: o.def.slice(), usd: tvR(sum * (b.price || mo.price), 2), src: 'ff' };
    rows.push(o.used);
  });
  var groups = {};
  rows.forEach(function (x) {
    var mo = M.by[x.model];
    x.sizes = x.sizes.map(function (n, i) { return { name: mo.sizes[i].wb, fab: mo.sizes[i].fab, q: n }; }).filter(function (z) { return z.q; });
    var g = groups[x.date] = groups[x.date] || { date: x.date, approx: false, list: [], defect: 0, base: 0 };
    g.list.push(x); if (x.approx) g.approx = true;
    g.defect += x.defect || 0; if (x.defect !== null) g.base += x.accepted || x.shipped;
  });
  return Object.keys(groups).sort().reverse().map(function (k) { return groups[k]; });
}

// ───────── спрос ─────────
function tvDemand(src, M, mo, st, od, p, day0, batches) {
  var y = tvAdd(day0, -1), n = p.window, sizes = mo.sizes, W = [], SH = [], i;
  for (i = 0; i < n; i++) W.push(tvAdd(y, -i));
  for (i = 0; i < p.shareWindow; i++) SH.push(tvAdd(y, -i));
  var LONG = []; for (i = 0; i < 70; i++) LONG.push(tvAdd(y, -i));
  var c = function (k, d) { return ((od.cnt[mo.name + '|' + k] || {})[d]) || 0; };
  var sum = function (k, D) { return D.reduce(function (a, d) { return a + c(k, d); }, 0); };
  // день «в наличии»: утренний остаток от 1 шт или в этот день были заказы; нет снимка — считаем, что был
  var inst = function (k, D) {
    var h = st.hist[mo.name + '|' + k] || {};
    return D.filter(function (d) { var x = h[d]; return !x || x.wb + x.own >= 1 || c(k, d) > 0; }).length;
  };
  var rate = sizes.map(function (z, k) {
    var a = inst(k, SH);
    if (a >= 7) return sum(k, SH) / a;
    var b = inst(k, LONG);
    return sum(k, LONG) / (b >= 7 ? b : LONG.length);
  });
  var tot = rate.reduce(function (a, x) { return a + x; }, 0);
  var share = rate.map(function (x) { return tot ? x / tot : 1 / Math.max(1, sizes.length); });
  var seen = share.reduce(function (a, s, k) { return a + s * inst(k, W) / W.length; }, 0);
  var fix = seen > 0 ? Math.min(1.5, 1 / seen) : 1;
  var raw14 = sum('*', W) / n, lvl = raw14 * fix, raw7 = sum('*', W.slice(0, 7)) / 7;
  // сезонность из «Расчёт прогноза» (D месяц, E:G) — после последнего месяца прогноза владельца
  var fc = src.fc || [], head = fc[2] || [], col = -1, S = {};
  for (i = 4; i <= 6; i++) if (String(head[i] || '').indexOf(mo.name.split(/[\s-]/)[0]) >= 0) col = i;
  if (col > 0) fc.slice(3, 15).forEach(function (r) { S[+tvNum(r[3])] = tvNum(r[col]); });
  var Sd = function (d) { return S[+d.slice(5, 7)] || 1; };
  var sW = W.reduce(function (a, d) { return a + Sd(d); }, 0) / n;
  // прогноз владельца: строка «С даты» и строка модели
  var O = src.owner || [], dr = O.filter(function (r) { return /^С даты/.test(String(r[0])); })[0], prof = [];
  var upto = O.map(function (r) { return String(r[0]); }).indexOf('Выкупов в день');
  var or = (upto > 0 ? O.slice(0, upto) : O).filter(function (r, k) { return String(r[0]).trim() === mo.name && dr && k > O.indexOf(dr); })[0];
  if (dr && or) for (i = 2; i < dr.length; i++) { var ds = tvIso(dr[i]); if (ds && String(or[i] || '').trim() !== '') prof.push([ds, tvNum(or[i])]); }
  var lastEnd = '';
  if (prof.length) { var L = prof[prof.length - 1][0]; lastEnd = L.slice(8) === '01' ? L.slice(0, 8) + '15' : tvMonthEnd(L); }
  var P = function (d) { var v = prof[0][1]; prof.forEach(function (x) { if (x[0] <= d) v = x[1]; }); return v; };
  var pW = prof.length ? W.reduce(function (a, d) { return a + P(d); }, 0) / n : 0;
  var ratio = pW > 0 ? lvl / pW : 1;
  // раскрутка новой модели: 30 % / 50 % / 100 % по неделям от первой продажи, уровень — прогноз владельца
  var first = batches.filter(function (b) { return b.model === mo.name; }).map(function (b) { return b.sale || b.on || ''; }).filter(Boolean).sort()[0] || '';
  var fresh = /^нов/i.test(mo.status) && first && tvDays(first, day0) < 21;
  var dem = function (d) {
    if (fresh) {
      if (!prof.length || d < first) return 0;
      var w = tvDays(first, d);
      return P(d) * (w < 7 ? 0.3 : (w < 14 ? 0.5 : 1));
    }
    if (prof.length && d <= lastEnd) return ratio * P(d);
    return lvl * Sd(d) / (sW || 1);
  };
  return { dem: dem, share: share, raw14: raw14, raw7: raw7, lvl: lvl, fix: fix, ratio: ratio, own: prof.length ? P(day0) : null, fresh: !!fresh, s0: fresh ? Math.max(0, tvDays(day0, first)) : 0,
    noFc: fresh ? !prof.length : lvl === 0 };
}

// ───────── полка по дням ─────────
// s — {wb, own, to, from}; arr — [[день №, шт]]; dem — массив заказов в день; b — выкуп
function tvSim(s, arr, dem, b, p) {
  var inf = new Array(TV_H + 40).fill(0), out = new Array(TV_H), lost = new Array(TV_H), i, x = s.wb + s.own;
  for (i = 1; i <= 3; i++) inf[i] += s.from / 3;
  for (i = 1; i <= p.ret; i++) inf[i] += s.to * (1 - b) / p.ret;
  arr.forEach(function (a) { if (a[0] >= 0 && a[0] < TV_H) inf[a[0]] += a[1]; });
  for (i = 0; i < TV_H; i++) {
    x += inf[i];
    var sold = Math.min(x, dem[i]);
    lost[i] = dem[i] - sold; x -= sold; out[i] = x;
    inf[i + p.ret] += sold * (1 - b);
  }
  return { shelf: out, lost: lost };
}
function tvZero(sim, from) { for (var i = from || 0; i < TV_H; i++) if (sim.shelf[i] < 1) return i; return -1; }
function tvGap(sim, from) { // первый перерыв: начало и конец (конец = -1 — прихода нет)
  var a = tvZero(sim, from);
  if (a < 0) return null;
  for (var i = a; i < TV_H; i++) if (sim.shelf[i] >= 1) return [a, i - 1];
  return [a, -1];
}
function tvSum(a, i, j) { var s = 0; for (var k = Math.max(0, i); k < Math.min(j, a.length); k++) s += a[k]; return s; }

// ───────── раскрой ─────────
// Размер — 0, основа или 2 × основа; допуск 10 шт: полка может на пару дней опуститься чуть ниже 10 дней продаж
function tvCut(need, share, min, p) {
  var best = null, n = need.length, sn = need.reduce(function (a, x) { return a + x; }, 0);
  if (!need.some(function (x) { return x > 0; })) return null;
  for (var base = p.step; base <= 1000; base += p.step) {
    var ks = need.map(function (v) { return v > 0 ? Math.max(0, Math.ceil((v - 10) / base)) : 0; });
    if (Math.max.apply(null, ks) > p.mult) continue;
    if (!ks.some(Boolean)) ks[need.indexOf(Math.max.apply(null, need))] = 1;
    var tot = ks.reduce(function (a, k) { return a + k * base; }, 0);
    if (tot < min) {
      var ord = need.map(function (v, i) { return i; }).sort(function (a, b) { return need[b] - need[a] || share[b] - share[a]; }), j = 0;
      while (tot < min && ks.some(function (k) { return k < p.mult; })) { var q = ord[j++ % n]; if (ks[q] < p.mult) { ks[q]++; tot += base; } }
      if (tot < min) continue;
    }
    var dev = ks.reduce(function (a, k, i) { var t = need[i] + Math.max(0, tot - sn) * share[i]; return a + (k * base - t) * (k * base - t); }, 0);
    if (!best || tot < best.tot || (tot === best.tot && dev < best.dev)) best = { tot: tot, dev: dev, q: ks.map(function (k) { return k * base; }) };
  }
  return best;
}
// Раскрой на число, которое решил владелец
function tvCutTotal(total, need, share, p) {
  var n = need.length, best = null, N = Math.pow(3, n), sn = need.reduce(function (a, x) { return a + x; }, 0) || 1;
  for (var c = 1; c < N; c++) {
    var ks = [], t = c, sk = 0;
    for (var i = 0; i < n; i++) { ks.push(t % 3); sk += t % 3; t = Math.floor(t / 3); }
    var base = Math.round(total / sk / p.step) * p.step;
    if (!base || Math.abs(base * sk - total) > p.step) continue;
    var dev = ks.reduce(function (a, k, i2) { var want = sn >= total ? need[i2] * total / sn : need[i2] + (total - sn) * share[i2]; return a + (k * base - want) * (k * base - want); }, 0) + Math.abs(base * sk - total) * 50;
    if (!best || dev < best.dev) best = { dev: dev, tot: base * sk, q: ks.map(function (k) { return k * base; }) };
  }
  return best;
}

// ───────── пошив модели ─────────
function tvSew(ctx) {
  var mo = ctx.mo, p = ctx.p, day0 = ctx.day0, out = [], extra = mo.sizes.map(function () { return []; });
  var given = ctx.batches.filter(function (b) { return b.model === mo.name && b.given; }).map(function (b) { return b.given; }).sort().pop() || '';
  var minStart = tvMax(day0, given ? tvMonthLater(given) : day0);
  var idx = function (iso) { return tvDays(day0, iso); };
  var sim = function (i, add) { return tvSim(ctx.cur[i], ctx.arr[i].concat(extra[i], add || []), ctx.dem[i], ctx.b, p); };
  var cache = {};
  // что нужно, если отдать заказ в день start
  var plan = function (start, min) {
    var key = start + '|' + min;
    if (cache[key]) return cache[key];
    var A = tvSaleFromStart(start, p), B = tvSaleFromStart(tvMonthLater(start), p), a = idx(A), z = Math.min(idx(B), TV_H - 1);
    var need = [], lost = [], need0 = [];
    mo.sizes.forEach(function (s, i) {
      var q = 0, base = sim(i);
      for (; q <= 1000; q += p.step) {
        var r = q ? sim(i, [[a, q]]) : base, ok = true;
        for (var d = a; d <= z; d++) if (r.shelf[d] < Math.max(1, ctx.dem[i][d] * p.safety)) { ok = false; break; }
        if (ok) break;
      }
      need0.push(q);
      need.push(q ? Math.ceil(q / (1 - ctx.defect) / p.step) * p.step : 0);
      lost.push(tvSum(base.lost, a, z));
    });
    // размеры, которые можно пропустить (потеря до следующего заказа не больше 10): пропускаем, только если заказ от этого меньше
    var can = need.map(function (v, i) { return i; }).filter(function (i) { return need[i] > 0 && lost[i] <= p.skip; }), best = null;
    for (var mask = 0; mask < (1 << can.length); mask++) {
      var nq = need.slice(), l = 0;
      can.forEach(function (i, j) { if (mask >> j & 1) { nq[i] = 0; } });
      var c = tvCut(nq, ctx.share, min, p);
      if (!c) continue;
      var drop = can.filter(function (i, j) { return (mask >> j & 1) && !c.q[i]; });
      drop.forEach(function (i) { l += lost[i]; });
      if (!best || c.tot < best.c.tot || (c.tot === best.c.tot && l < best.l)) best = { c: c, l: l, drop: drop };
    }
    return cache[key] = { start: start, onSale: A, nextSale: B, need: need, lost: lost, best: best };
  };
  // потери всей модели до даты till, если такой заказ отдать (q — раскрой, start) или не отдавать
  var lostTill = function (q, onSale, till) {
    var a = onSale ? idx(onSale) : 0, z = Math.min(idx(till), TV_H);
    return mo.sizes.reduce(function (s, x, i) { return s + tvSum(sim(i, q && q[i] ? [[a, q[i] * (1 - ctx.defect)]] : []).lost, 0, z); }, 0);
  };
  for (var k = 0; k < 3; k++) {
    // крайний срок: когда размер опустится ниже 10 дней продаж
    var e = idx(tvSaleFromStart(minStart, p)), by = '', why = [];
    if (e >= TV_H - 45) break;
    mo.sizes.forEach(function (s, i) {
      var r = sim(i), d = e;
      while (d < TV_H && r.shelf[d] >= Math.max(1, ctx.dem[i][d] * p.safety)) d++;
      if (d >= TV_H) return;
      var needDay = tvAdd(day0, d), lo = minStart;
      if (d > e) { lo = tvAdd(needDay, -(p.sew + p.auto + p.ff)); while (lo > minStart && tvSaleFromStart(lo, p) > needDay) lo = tvAdd(lo, -1); if (lo < minStart) lo = minStart; }
      var zero = tvZero(r, ctx.s0);
      why.push({ i: i, by: lo, zero: zero >= 0 ? tvAdd(day0, zero) : '', late: d === e && zero >= 0 && zero < e });
      if (!by || lo < by) by = lo;
    });
    if (!by) break;
    // Владелец 27.12.2026: кончается только один размер, а остальных хватает — можно потерять до 30 заказов и отдать пошив позже.
    // Остальных хватает = к приходу заказа у каждого ещё не меньше 10 дней продаж (их «отдать до» не нарушаем).
    var from0 = k ? idx(out[k - 1].onSale) : 0;
    var lossTo = function (i, sale) { return tvSum(sim(i).lost, from0, Math.min(idx(sale), TV_H)); };
    var onlyOne = function (sale) { // null — не подходит; иначе {i, lost}: теряет заказы не больше одного размера и не больше p.one
      if (idx(sale) >= TV_H) return null;
      var L1 = mo.sizes.map(function (s, i) { return { i: i, lost: lossTo(i, sale) }; }).filter(function (x) { return x.lost >= 1; });
      return L1.length > 1 || (L1.length && L1[0].lost > p.one) ? null : (L1[0] || { i: -1, lost: 0 });
    };
    var firstOnes = why.filter(function (x) { return x.by === by; });
    if (firstOnes.length === 1) {
      var next = why.filter(function (x) { return x !== firstOnes[0]; }).map(function (x) { return x.by; }).sort()[0] || tvAdd(by, 120), t = by, t1;
      while (t < next) {
        t1 = tvAdd(t, 1); var oo = onlyOne(tvSaleFromStart(t1, p));
        if (!oo || (oo.i >= 0 && oo.i !== firstOnes[0].i)) break;
        t = t1;
      }
      by = firstOnes[0].by = t;
    }
    if (idx(tvSaleFromStart(tvMonthLater(by), p)) >= TV_H - 5) break;
    var o = plan(by, 0), mode = 'ok', alts = [];
    if (!o.best) break;
    if (o.best.c.tot < p.hardMin) {
      // правило 16а: ждать, пока потребность наберётся до 200, если за это время потеряем не больше 10 заказов
      // (или не больше 30, когда кончается только один размер — 27.12.2026)
      var now200 = plan(by, p.hardMin), found = null, over = null, L0;
      for (var w = 3; w <= 75; w += 3) {
        var s2 = tvAdd(by, w), o2 = plan(s2, 0);
        if (idx(o2.nextSale) >= TV_H) break;
        if (o2.best && o2.best.c.tot >= p.hardMin) {
          L0 = Math.max(0, lostTill(null, '', o2.onSale) - lostTill(now200.best.c.q, now200.onSale, o2.onSale));
          if (L0 <= p.skip || onlyOne(o2.onSale)) found = o2; else over = { o: o2, lost: L0 };
          break;
        }
      }
      if (found) { mode = 'wait'; o = found; o.first = by; } else {
        mode = 'choice'; o = now200;
        alts.push({ kind: 'now', total: now200.best.c.tot });
        if (over) alts.push({ kind: 'wait', start: over.o.start, total: over.o.best.c.tot, lost: Math.round(over.lost) });
      }
    } else if (o.best.c.tot < p.min) mode = 'ask';
    var q = o.best.c.q, tot = o.best.c.tot, ready = tvReady(o.start, p);
    var o1 = onlyOne(o.onSale), lateLost = Math.round(mo.sizes.reduce(function (a, s, i) { return a + lossTo(i, o.onSale); }, 0));
    var item = { model: mo.name, n: k + 1, start: o.start, before: lateLost, one: o1 && Math.round(o1.lost) ? { size: mo.sizes[o1.i].wb, lost: Math.round(o1.lost) } : null, by: by, mode: mode, total: tot, usd: tvR(tot * mo.price), onSale: o.onSale, pay: tvAdd(ready, p.pay),
      ready: ready, alts: alts, sizes: mo.sizes.map(function (s, i) {
        var y2 = why.filter(function (x) { return x.i === i; })[0];
        return { fab: s.fab, wb: s.wb, q: q[i], need: o.need[i], by: y2 ? tvMax(y2.by, o.start) : '', skip: !q[i] && o.need[i] > 0 ? Math.round(o.lost[i]) : null, zero: y2 ? y2.zero : '', late: !!(y2 && y2.late) };
      }) };
    // чего стоит отдать этот же заказ на две недели позже
    var later = tvSaleFromStart(tvAdd(o.start, 14), p), till = tvAdd(later, 14);
    if (idx(till) < TV_H) item.delay14 = Math.max(0, Math.round(lostTill(q, later, till) - lostTill(q, o.onSale, till)));
    if (k === 0 && ctx.decision !== null) {
      var D = { q: ctx.decision, date: ctx.decisionDate };
      if (ctx.decision > 0) {
        var ds = tvMax(ctx.decisionDate || day0, minStart), pl = plan(ds, 0), ct = tvCutTotal(ctx.decision, pl.need, ctx.share, p);
        D.start = ds; D.onSale = pl.onSale; D.usd = tvR(ctx.decision * mo.price); D.pay = tvAdd(tvReady(ds, p), p.pay);
        if (ct) { D.total = ct.tot; D.sizes = mo.sizes.map(function (s, i) { return { fab: s.fab, wb: s.wb, q: ct.q[i] }; }); }
      }
      item.decision = D;
    }
    out.push(item);
    q.forEach(function (x, i) { if (x) extra[i].push([idx(o.onSale), x * (1 - ctx.defect)]); });
    cache = {};
    minStart = tvMonthLater(o.start);
  }
  return { list: out, extra: extra, minStart: tvMax(day0, given ? tvMonthLater(given) : day0), given: given };
}

// ───────── сборка ─────────
function tvBuild(src) {
  var today = src.today, M = tvModels(src, today), st = tvStock(src, M), od = tvOrders(src, M), p = tvParams(src);
  var day0 = st.date || today, batches = tvBatches(src, M, st, p, day0), notes = [];
  var defects = tvDefects(src, M, batches, today);
  // доля брака: по партиям модели, если принято от 100 шт, иначе средняя
  var dA = {}, dB = {}, tA = 0, tB = 0;
  defects.forEach(function (g) { g.list.forEach(function (x) {
    if (x.defect === null) return;
    var a = x.accepted || x.shipped; dA[x.model] = (dA[x.model] || 0) + a; dB[x.model] = (dB[x.model] || 0) + x.defect; tA += a; tB += x.defect;
  }); });
  var defOf = function (m) { return dA[m] >= 100 ? dB[m] / dA[m] : (tA ? tB / tA : 0.05); };
  var buy = {};
  (src.fc || []).forEach(function (r) { var v = tvNum(r[7]); if (M.by[String(r[0]).trim()] && v > 0.05 && v <= 1) buy[String(r[0]).trim()] = v; });
  var dec = {}, decDate = '';
  (src.dec || []).forEach(function (r) {
    if (String(r[0]).trim() === 'Модель') decDate = tvIso(r[1]);
    else if (M.by[String(r[0]).trim()] && String(r[1] || '').trim() !== '') dec[String(r[0]).trim()] = tvNum(r[1]);
  });

  var models = [], others = [], sew = [];
  M.list.forEach(function (mo) {
    var active = batches.some(function (b) { return b.model === mo.name && b.stage !== 'sold'; });
    if (mo.status !== 'основная' && !active) {
      var rows = mo.sizes.map(function (z, i) { var c = st.cur[mo.name + '|' + i]; return c ? { size: z.wb, wb: c.wb, ff: c.own, to: c.to, from: c.from } : null; })
        .filter(Boolean).concat(st.others[mo.name] || []).filter(function (x) { return x.wb + x.ff + x.to + x.from > 0; });
      if (rows.length) others.push({ name: mo.name, total: rows.reduce(function (a, x) { return a + x.wb + x.ff; }, 0),
        buyers: rows.reduce(function (a, x) { return a + x.to + x.from; }, 0), sizes: rows });
      return;
    }
    if (!mo.sizes.length) return;
    var D = tvDemand(src, M, mo, st, od, p, day0, batches), b = buy[mo.name] || 0.5, df = defOf(mo.name), day = [], i;
    for (i = 0; i < TV_H; i++) day.push(D.dem(tvAdd(day0, i)));
    var mine = batches.filter(function (x) { return x.model === mo.name && x.stage !== 'sold'; });
    var zero0 = { wb: 0, own: 0, to: 0, from: 0 }, cur = [], arr = [], dem = [], fixed = [], sizes = [];
    var T = { sew: 0, ready: 0, way: 0, ff: 0, ffWait: 0, wb: 0, to: 0, from: 0, back: 0, all: 0 };
    mo.sizes.forEach(function (z, k) {
      var c = st.cur[mo.name + '|' + k] || zero0, a = [], f = [], q = { sew: 0, ready: 0, way: 0, ff: 0 };
      mine.forEach(function (x) {
        if (!x.q[k]) return;
        q[x.stage] += x.q[k];
        var e = [tvDays(day0, x.on), x.stage === 'ff' ? x.q[k] : x.q[k] * (1 - df)];
        a.push(e); if (x.stage === 'ff' || x.stage === 'way') f.push(e);
      });
      cur.push(c); arr.push(a); fixed.push(f);
      dem.push(day.map(function (v) { return v * D.share[k]; }));
      var s = { name: z.wb, fab: z.fab, ru: z.ru, sew: q.sew, ready: q.ready, way: q.way, ffWait: q.ff, ff: c.own, wb: c.wb, to: c.to, from: c.from,
        back: Math.round(c.from + c.to * (1 - b)), perDay: tvR(dem[k][0], 1), share: tvR(D.share[k], 3) };
      s.fabTotal = s.sew + s.ready; s.all = s.sew + s.ready + s.way + s.ffWait + s.ff + s.wb;
      ['sew', 'ready', 'way', 'ffWait', 'ff', 'wb', 'to', 'from', 'back', 'all'].forEach(function (x) { T[x] += s[x]; });
      sizes.push(s);
    });
    var S = tvSew({ mo: mo, p: p, day0: day0, batches: batches, cur: cur, arr: arr, dem: dem, share: D.share, b: b, defect: df, s0: D.s0,
      decision: mo.name in dec ? dec[mo.name] : null, decisionDate: decDate });
    var earliest = tvSaleFromStart(S.minStart, p), eI = tvDays(day0, earliest), first = null;
    sizes.forEach(function (s, k) {
      if (D.noFc) { s.sev = 'none'; return; }
      var all = tvSim(cur[k], arr[k], dem[k], b, p), now = tvSim(cur[k], [], dem[k], b, p), z = tvZero(all, D.s0), g = tvGap(all, D.s0), z0 = D.s0 ? -1 : tvZero(now);
      s.until = z >= 0 ? tvAdd(day0, z) : ''; s.untilShelf = z0 >= 0 ? tvAdd(day0, z0) : '';
      s.days = z >= 0 ? z : TV_H;
      var next = arr[k].filter(function (x) { return x[0] > (z >= 0 ? z : 1e9); }).sort(function (x, y) { return x[0] - y[0]; })[0];
      if (g && g[1] >= 0 && next) { s.gapTo = tvAdd(day0, g[1]); s.gapDays = g[1] - g[0] + 1; s.lost = Math.round(tvSum(all.lost, g[0], g[1] + 1)); }
      else if (z >= 0 && z < eI) { s.noStockTo = earliest; s.lost = Math.round(tvSum(all.lost, z, eI)); s.gapDays = eI - z; }
      // отправить с фабрики раньше: пока едет то, что лежит на фабрике, в продаже станет меньше 10 дней продаж
      var fb = mine.filter(function (x) { return (x.stage === 'ready' || x.stage === 'sew') && x.q[k] && !x.air; }).sort(function (x, y) { return x.on < y.on ? -1 : 1; })[0];
      if (fb) {
        var fx = tvSim(cur[k], fixed[k], dem[k], b, p), d = Math.max(0, tvDays(day0, tvSaleFromShip(tvAdd(day0, 1), false, p)));
        while (d < TV_H && fx.shelf[d] >= Math.max(1, dem[k][d] * p.safety)) d++;
        if (d < tvDays(day0, fb.on)) {
          var ls = tvAdd(day0, d - p.auto - p.ff); while (ls > day0 && tvSaleFromShip(ls, false, p) > tvAdd(day0, d)) ls = tvAdd(ls, -1);
          if (ls < day0) ls = day0;
          if (tvDays(ls, fb.shipOn) >= 3) s.shipBy = { date: ls, batch: fb.id, plan: fb.shipOn, q: fb.q[k] };
        }
      }
      var oz = S.list[0] && S.list[0].sizes[k];
      s.by = oz ? oz.by : '';
      s.airBy = z >= 0 ? tvAdd(day0, z - p.sew - p.air - p.ff) : '';
      var pg = tvGap(tvSim(cur[k], arr[k].concat(S.extra[k]), dem[k], b, p), D.s0);
      s.planGap = pg && pg[0] < 180 && (pg[1] < 0 || pg[1] - pg[0] >= 1) ? [tvAdd(day0, pg[0]), pg[1] >= 0 ? tvAdd(day0, pg[1]) : '', pg[1] >= 0 ? pg[1] - pg[0] + 1 : 0] : null;
      s.sev = s.gapDays >= 2 ? 'gap' : (oz && oz.q && oz.by && tvDays(day0, oz.by) <= 14 ? 'warn' : 'ok');
      if (z >= 0 && (!first || s.until < first.date)) first = { size: s.name, date: s.until };
    });
    var gapped = sizes.filter(function (s) { return s.sev === 'gap'; });
    gapped.forEach(function (s) { s.fine = gapped.length === 1 && s.lost <= p.one; s.sev = gapped.length > 1 || (s.gapDays > 7 && !s.fine) ? 'bad' : 'warn'; });
    var months = [], seenM = {};
    for (i = 0; i < Math.min(TV_H, 160); i++) {
      var dt = tvAdd(day0, i), half = dt.slice(0, 7) + (dt.slice(8) <= '15' ? 'a' : 'b');
      if (!seenM[half]) { seenM[half] = 1; months.push({ from: dt, perDay: tvR(day[i], 1) }); }
    }
    var ends = sizes.map(function (s) { return s.until; });
    models.push({ name: mo.name, status: mo.status, price: mo.price, fresh: D.fresh, noForecast: D.noFc, fact14: tvR(D.raw14, 1), fact7: tvR(D.raw7, 1), owner: D.own,
      perDay: tvR(day[0], 1), ratio: tvR(D.ratio, 3), fix: tvR(D.fix, 3), buyout: tvR(b, 3), defect: tvR(df, 4), totals: T, first: first,
      until: ends.length && ends.every(Boolean) ? ends.slice().sort().pop() : '', months: months.slice(0, 11), sizes: sizes, earliest: earliest,
      sev: sizes.some(function (s) { return s.sev === 'bad'; }) ? 'bad' : (sizes.some(function (s) { return s.sev === 'warn'; }) ? 'warn' : 'ok') });
    if (!D.noFc) sew.push({ model: mo.name, price: mo.price, given: S.given, minStart: S.minStart, earliest: earliest, decision: mo.name in dec ? { q: dec[mo.name], date: decDate } : null, orders: S.list });
  });

  // сколько на самом деле ехали последние машины
  var road = batches.filter(function (b) { return b.ship && b.rf && !b.air; }).sort(function (a, b) { return a.ship < b.ship ? 1 : -1; });
  var ships = []; road.forEach(function (b) { if (ships.indexOf(b.ship) < 0) ships.push(b.ship); });
  var lastTwo = road.filter(function (b) { return ships.slice(0, 2).indexOf(b.ship) >= 0; });
  var avg = function (a) { return a.length ? Math.round(a.reduce(function (x, y) { return x + y; }, 0) / a.length) : null; };
  var lead = { n: Math.min(2, ships.length), road: avg(lastTwo.map(function (b) { return tvDays(b.ship, b.rf); })),
    total: avg(lastTwo.filter(function (b) { return b.sale; }).map(function (b) { return tvDays(b.ship, b.sale); })), planRoad: p.auto, planTotal: p.auto + p.ff };

  // ───── что сделать ─────
  var todo = [], add = function (sev, kind, key, title, sub, when, tab) { todo.push({ sev: sev, kind: kind, key: key, title: title, sub: sub, when: when || '', tab: tab }); };
  batches.forEach(function (b) {
    if (b.missed) {
      var mm = models.filter(function (m) { return m.name === b.model; })[0], hit = mm && mm.sizes.filter(function (s, i) { return b.q[i] && s.gapDays >= 2; })[0];
      add('bad', 'ship', 'ship|' + b.id, b.model + ', ' + b.qty + ' шт: срок отправки прошёл', 'Отгрузка была на ' + tvSh(b.missed) + ', отметки нет. Считаю, что уедет ' + tvSh(b.shipOn) +
        (hit ? '; размер ' + hit.name + ' кончится ' + tvSh(hit.until) + ', раньше прихода' : '') + '.', day0, 'way');
      if (hit) todo[todo.length - 1].also = 'gap|' + b.model + '|' + hit.name; // тот же перерыв второй раз не пишем
    }
    if (b.late) add('warn', 'late', 'late|' + b.id, b.model + ', ' + b.qty + ' шт: опаздывает на ' + tvPl(b.late, 'день', 'дня', 'дней'), 'Ждали в России ' + tvSh(tvAdd(b.ship, b.air ? p.air : p.auto)) + '. Приехала?', day0, 'way');
  });
  models.forEach(function (m) {
    m.sizes.forEach(function (s) {
      if (s.gapDays >= 2) add(s.sev, 'gap', 'gap|' + m.name + '|' + s.name, m.name + ', ' + s.name + ': кончится ' + tvSh(s.until),
        (s.gapTo ? 'Партия будет в продаже ' + tvSh(tvAdd(s.gapTo, 1)) : 'Новый пошив — не раньше ' + tvSh(s.noStockTo)) + ': ≈' + tvPl(s.gapDays, 'день', 'дня', 'дней') + ' без размера, ≈' + tvPl(s.lost, 'заказ', 'заказа', 'заказов') + ' потеряем' + (s.fine ? ' — в пределах ваших ' + p.one + ', остальных размеров хватает.' : '.'), s.until, 'model');
      if (s.shipBy && !batches.some(function (b) { return b.id === s.shipBy.batch && b.missed; })) add('warn', 'shipBy', 'shipBy|' + s.shipBy.batch, m.name + ': отправить с фабрики до ' + tvSh(s.shipBy.date),
        'По плану ' + tvSh(s.shipBy.plan) + ' — тогда ' + s.name + ' останется меньше чем на 10 дней продаж.', s.shipBy.date, 'way');
    });
  });
  sew.forEach(function (x) {
    var o = x.orders[0];
    if (!o || o.mode === 'wait' && tvDays(day0, o.start) > 14 || tvDays(day0, o.by) > 14) return;
    var dq = x.decision ? x.decision.q : null;
    add(dq === null ? 'warn' : 'info', 'order', 'order|' + x.model, x.model + ': отдать заказ ' + (tvDays(day0, o.start) <= 1 ? 'сейчас' : 'до ' + tvSh(o.start)),
      (dq === null ? o.total + ' шт, ' + tvSp(o.usd) + ' $.' : (dq === 0 ? 'Вы решили пока не шить' + (o.delay14 ? '. Ещё две недели задержки — ≈' + tvPl(o.delay14, 'заказ', 'заказа', 'заказов') + ' потеряем.' : '.') : 'Ваше решение — ' + dq + ' шт, фабрике пока не отдано.')), o.start, 'sew');
  });
  var untold = 0, untoldUsd = 0;
  defects.forEach(function (g) { g.list.forEach(function (x) { if (x.defect && !x.told) { untold += x.defect; untoldUsd += x.usd || 0; } }); });
  if (untold) add('info', 'defect', 'defect|' + untold, 'Брак ' + untold + ' шт: фабрике не сообщено', 'Зачёт в долг — до ' + tvSp(untoldUsd) + ' $.', day0, 'def');
  var rank = { bad: 0, warn: 1, info: 2 };
  todo.sort(function (a, b) { return rank[a.sev] - rank[b.sev] || (a.when < b.when ? -1 : (a.when > b.when ? 1 : 0)); });
  // одна машина — одна строка
  var seenT = {}; todo = todo.filter(function (x) { if (seenT[x.key]) return false; seenT[x.key] = 1; if (x.also) seenT[x.also] = 1; return true; });

  var order = { ff: 0, way: 1, ready: 2, sew: 3 };
  var bl = batches.filter(function (b) { return b.stage !== 'sold'; }).sort(function (a, b) { return order[a.stage] - order[b.stage] || (a.on < b.on ? -1 : (a.on > b.on ? 1 : 0)); })
    .map(function (b) {
      var mo = M.by[b.model];
      return { id: b.id, model: b.model, stage: b.stage, air: b.air, qty: b.qty, given: b.given, ship: b.ship, shipOn: b.shipOn || '', plan: b.plan, eta: b.eta || '', rf: b.rf, on: b.on,
        late: b.late || 0, missed: b.missed || '', note: b.note, sizes: b.q.map(function (n, i) { return mo.sizes[i] ? { name: mo.sizes[i].wb, fab: mo.sizes[i].fab, q: n } : null; }).filter(function (x) { return x && x.q; }) };
    });
  var past = batches.filter(function (b) { return b.stage === 'sold'; }).sort(function (a, b) { return (a.sale || a.rf) < (b.sale || b.rf) ? 1 : -1; })
    .map(function (b) { return { id: b.id, model: b.model, qty: b.qty, air: b.air, ship: b.ship, rf: b.rf, sale: b.sale, guess: !!b.guess }; });
  past.forEach(function (b) { if (b.guess) notes.push('Партия ' + b.id + ' (' + b.model + ', ' + b.qty + ' шт), похоже, уже на складе ФФ — напишите об этом Claude, чтобы отметить в учёте.'); });
  if (tvDays(day0, today) >= 2) notes.push('Остатки WB не обновлялись с ' + tvRu(day0) + ' — даты могут быть неточными.');
  return { v: 1, asOf: today, stockDate: day0, params: { sew: p.sew, auto: p.auto, ff: p.ff, pay: p.pay, min: p.min, hardMin: p.hardMin, one: p.one },
    models: models, others: others, batches: bl, past: past.slice(0, 12), sew: sew, defects: defects, todo: todo, untold: { q: untold, usd: tvR(untoldUsd) },
    shipAt: src.shipAt || '', oldDefect: tvNum(tvLabel(src.tariffs || [], /^Брак на хранении у ФФ/)), lead: lead, notes: notes };
}

// ═════════ сервер (Google Apps Script) ═════════
// Подключает calc.js: приложение просит act = goods; раз в час — лист «Товар — приложение» и уведомления.
var TV_SHEET = 'Товар — приложение', TV_TZ = 'Europe/Istanbul', TV_NOTIFY_FROM = '2026-12-28', TV_PAGE = 'https://nekobabywb.github.io/dengi/goods.html';

function tvDecBlock(rows) { // «Пошив», блок «Ваши изменения к плану»
  var out = [], on = false;
  for (var i = 0; i < rows.length; i++) {
    var a = String(rows[i][0] || '').trim();
    if (/^Ваши изменения/.test(a)) { on = true; continue; }
    if (on && !a) break;
    if (on) out.push(rows[i]);
  }
  return out;
}
// Копия таблицы ФФ с браком — на листе «Товар — приложение», строки 84–283: A лист привоза, B артикул WB, C размер, D принято, E брак;
// B82 — на какой день. Обновляет часовой запуск, если скрипту разрешено открывать другие таблицы; иначе — Claude.
function tvShipFromCopy(rows) {
  var out = {};
  rows.forEach(function (r) {
    var n = String(r[0] || '').trim(); if (!n) return;
    (out[n] = out[n] || [[]]).push(['', '', r[1], '', '', '', '', r[2], '', '', r[3], r[4]]);
  });
  return out;
}
function tvSource_(hourly) {
  var ss = SpreadsheetApp.getActive(), src = { today: Utilities.formatDate(new Date(), TV_TZ, 'yyyy-MM-dd'), ship: {} };
  var rd = function (name, a1) { var sh = ss.getSheetByName(name); return sh ? sh.getRange(a1).getDisplayValues() : []; };
  var tail = function (name, w, n) {
    var sh = ss.getSheetByName(name); if (!sh) return [];
    var last = sh.getLastRow(), from = Math.max(2, last - n + 1);
    if (last < 2) return [];
    return [[]].concat(sh.getRange(from, 1, last - from + 1, w).getDisplayValues());
  };
  src.batches = rd('Партии', 'A1:Z200'); src.ffb = rd('ФФ по партиям', 'A1:U200'); src.models = rd('Модели', 'A1:O100');
  src.settings = rd('Настройки', 'A1:C80'); src.owner = rd('Прогноз владельца', 'A1:P30'); src.fc = rd('Расчёт прогноза', 'A1:J28');
  src.tariffs = rd('Тарифы', 'A1:B60'); src.dec = tvDecBlock(rd('Пошив', 'A40:H70'));
  src.stock = tail('WB Остатки', 9, 3200); src.orders = tail('WB Заказы', 6, 3600);
  // таблица ФФ с браком: ID — в «Настройках», строка «Таблица ФФ с браком»
  var id = String(tvLabel(src.settings, /^Таблица ФФ с браком/) || '').replace(/^.*\/d\/([\w-]+).*$/, '$1').trim();
  var cs = ss.getSheetByName(TV_SHEET);
  if (cs && cs.getMaxRows() >= 283) {
    src.ship = tvShipFromCopy(cs.getRange(84, 1, 200, 5).getDisplayValues());
    src.shipAt = tvIso(cs.getRange(82, 2, 1, 1).getDisplayValues()[0][0]);
  }
  if (hourly && id) try {
    var fresh = [];
    SpreadsheetApp.openById(id).getSheets().forEach(function (sh) {
      if (!/^привоз/i.test(sh.getName())) return;
      sh.getRange(1, 1, Math.min(80, sh.getMaxRows()), 12).getDisplayValues().slice(1).forEach(function (r) { if (String(r[2]).trim()) fresh.push([sh.getName(), r[2], r[7], r[10], r[11]]); });
    });
    fresh = fresh.slice(0, 200);
    if (fresh.length) {
      src.ship = tvShipFromCopy(fresh); src.shipAt = src.today;
      if (cs && cs.getMaxRows() >= 283) {
        while (fresh.length < 200) fresh.push(['', '', '', '', '']);
        cs.getRange(84, 1, 200, 5).setValues(fresh);
        cs.getRange(82, 2, 1, 1).setValues([[new Date(src.today + 'T00:00:00+03:00')]]);
      }
    }
  } catch (e) { src.shipErr = String(e && e.message || e).slice(0, 120); }
  return src;
}
function tvState_(force) {
  var cache = CacheService.getScriptCache(), c = null;
  if (!force) { try { c = cache.get('tv_state'); } catch (e) { c = null; } if (c) return JSON.parse(c); }
  var src = tvSource_(force), st = tvBuild(src);
  st.at = Utilities.formatDate(new Date(), TV_TZ, 'dd.MM.yyyy HH:mm'); st.shipErr = src.shipErr || '';
  try { cache.put('tv_state', JSON.stringify(st), 90); } catch (e) {}
  return st;
}
// Строки листа «Товар — приложение»: 5–44 — размеры (A:I читает «Пошив» A10), с 48-й — ближайшие заказы
function tvSheetRows(st) {
  var D = function (iso) { return iso ? { d: iso } : ''; }, a = [], b = [];
  st.models.forEach(function (m) { m.sizes.forEach(function (s) {
    if (a.length >= 40) return;
    var x = s.gapDays >= 2 ? 'перерыв ≈' + s.gapDays + ' дн. с ' + tvRu(s.until) : (s.by && tvDays(st.stockDate, s.by) <= 21 ? (s.by <= tvAdd(st.stockDate, 1) ? 'пора заказать фабрике' : 'заказать фабрике до ' + tvRu(s.by)) : 'ок');
    var g = s.planGap ? 'нет с ' + tvRu(s.planGap[0]) + (s.planGap[1] ? ' по ' + tvRu(s.planGap[1]) + ' (' + s.planGap[2] + ' дн.)' : '') : 'без перерывов';
    a.push([m.name, s.name, s.ff + s.wb + s.back, s.perDay, s.until ? D(s.until) : 'позже ' + tvRu(tvAdd(st.stockDate, TV_H)) + '.' + tvAdd(st.stockDate, TV_H).slice(0, 4), s.by ? D(s.by) : '—', s.airBy ? D(s.airBy) : '—', g, x,
      s.fab, s.fabTotal, s.way, s.ff + s.ffWait, s.wb, s.to, s.from, s.all, s.untilShelf ? D(s.untilShelf) : '']);
  }); });
  st.sew.forEach(function (x) { x.orders.forEach(function (o) {
    b.push([x.model, o.n, D(o.start), o.total, o.usd, D(o.onSale), D(o.pay), o.sizes.filter(function (z) { return z.q; }).map(function (z) { return z.fab + ' – ' + z.q + ' adet'; }).join(', '),
      o.mode === 'choice' ? 'нужно меньше 200' : (o.mode === 'ask' ? 'меньше 300, спросить фабрику' : (o.mode === 'wait' ? 'подождать до этой даты' : '')), o.decision ? o.decision.q : '',
      o.decision && o.decision.sizes ? o.decision.sizes.filter(function (z) { return z.q; }).map(function (z) { return z.fab + ' – ' + z.q + ' adet'; }).join(', ') : '']);
  }); });
  return { sizes: a, orders: b };
}
function tvSnapshot_(st) {
  var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(TV_SHEET);
  if (!sh) sh = ss.insertSheet(TV_SHEET, ss.getNumSheets());
  var W = 18, v = tvSheetRows(st), dt = function (r) { var q = r.map(function (x) { return x && typeof x === 'object' && x.d ? new Date(x.d + 'T00:00:00+03:00') : x; }); while (q.length < W) q.push(''); return q; };
  var rows = v.sizes.map(dt); while (rows.length < 40) rows.push(dt([]));
  sh.getRange(5, 1, 40, W).setValues(rows);
  var o = v.orders.map(dt); while (o.length < 30) o.push(dt([]));
  sh.getRange(48, 1, 30, W).setValues(o);
  sh.getRange(2, 1, 1, 4).setValues([['Обновлено', new Date(st.stockDate + 'T00:00:00+03:00'), st.at + ' · считает приложение «Товар», руками не править', st.shipErr ? 'брак ФФ — из копии ниже: у скрипта нет разрешения открыть таблицу ФФ' : 'таблица ФФ открыта']]);
}
function tvEsc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
// Срочное — когда появилось новое (то же самое не чаще раза в 10 дней); по понедельникам — сводка. После 9:00.
function tvMessage(st, today, sent) {
  var monday = new Date(today + 'T12:00:00Z').getUTCDay() === 1 && sent.week !== today;
  var urgent = st.todo.filter(function (t) {
    if (t.kind === 'ship' || t.kind === 'late') return true;
    if (t.kind === 'gap') return tvDays(today, t.when) <= 45;
    if (t.kind === 'shipBy') return tvDays(today, t.when) <= 5;
    return t.kind === 'order' && t.sev === 'warn' && tvDays(today, t.when) <= 7;
  });
  var fresh = urgent.filter(function (t) { return !(sent.keys || {})[t.key] || tvDays(sent.keys[t.key], today) >= 10; });
  var L = [], list = monday ? urgent : fresh;
  if (monday) {
    L.push('<b>Товар: сводка недели</b>', '');
    st.models.forEach(function (m) { L.push('• ' + tvEsc(m.name) + ' — ' + tvSp(m.totals.all) + ' шт' + (m.first ? ', первым кончится ' + tvEsc(m.first.size) + ', ' + tvSh(m.first.date) : '')); });
    if (list.length) L.push('', '<b>Срочное:</b>');
  } else if (list.length) L.push('<b>Товар: срочное</b>');
  list.slice(0, 6).forEach(function (t) { L.push('• <b>' + tvEsc(t.title) + '</b>. ' + tvEsc(t.sub)); });
  if (list.length > 6) L.push('…и ещё ' + (list.length - 6) + ' — в приложении.');
  if (!monday && !list.length) return null;
  return { text: L.join('\n'), keys: list.map(function (t) { return t.key; }), monday: monday };
}
function tvNotify_(st, props) {
  var today = Utilities.formatDate(new Date(), TV_TZ, 'yyyy-MM-dd'), h = Number(Utilities.formatDate(new Date(), TV_TZ, 'H'));
  if (today < TV_NOTIFY_FROM || h < 9 || h > 21) return;
  var sent = JSON.parse(props.getProperty('tv_sent') || '{}');
  if (sent.day === today) return;
  sent.keys = sent.keys || {};
  var m = tvMessage(st, today, sent);
  sent.day = today;
  if (m) { m.keys.forEach(function (k) { sent.keys[k] = today; }); if (m.monday) sent.week = today; }
  Object.keys(sent.keys).forEach(function (k) { if (tvDays(sent.keys[k], today) > 60) delete sent.keys[k]; });
  props.setProperty('tv_sent', JSON.stringify(sent)); // сначала отметка, потом отправка — чтобы не слать дважды
  if (!m) return;
  var token = props.getProperty('DG_BOT_TOKEN'), chat = props.getProperty('DG_OWNER');
  if (!token || !chat) return;
  UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/sendMessage', { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    payload: JSON.stringify({ chat_id: chat, text: m.text, parse_mode: 'HTML', disable_web_page_preview: true,
      reply_markup: { inline_keyboard: [[{ text: 'Открыть «Товар»', web_app: { url: TV_PAGE } }]] } }) });
}
function tvHourly_(props) {
  var st = tvState_(true);
  tvSnapshot_(st);
  tvNotify_(st, props);
}

if (typeof module !== 'undefined') module.exports = { tvBuild: tvBuild, tvSheetRows: tvSheetRows, tvMessage: tvMessage, tvDecBlock: tvDecBlock, tvShipFromCopy: tvShipFromCopy, tvAdd: tvAdd, tvDays: tvDays, tvSaleFromStart: tvSaleFromStart, tvCut: tvCut, tvParams: tvParams };
