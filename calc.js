/*
 * Деньги Neko Baby — расчёт календаря (общий для Apps Script и проверки в Node).
 * На входе — таблицы «учёта» как текст (getDisplayValues), на выходе — то, что показывает приложение.
 * Все функции с префиксом dg, чтобы не пересекаться со скриптом автозагрузки WB в том же проекте.
 */

var DG_MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь',
  'ноябрь', 'декабрь'];
var DG_MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября',
  'октября', 'ноября', 'декабря'];
var DG_MON_SHORT = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

// ───────── разбор значений ─────────

function dgNum(v) {
  if (typeof v === 'number') return isFinite(v) ? v : 0;
  var s = String(v == null ? '' : v).trim();
  if (!s || s === '–' || s === '-' || s === '—') return 0;
  var neg = /^\(.*\)$/.test(s) || /^[-−–]/.test(s);
  s = s.replace(/[^\d,.]/g, '');
  if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(',', '.');
  var n = parseFloat(s);
  if (!isFinite(n)) return 0;
  return neg ? -n : n;
}

function dgIsoFromSerial(n) {
  var d = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000);
  return d.toISOString().slice(0, 10);
}

// 'dd.mm.yyyy', 'dd.mm.yyyy hh:mm', 'yyyy-mm-dd', серийный номер Google → 'yyyy-mm-dd' ('' если не дата)
function dgIso(v) {
  if (v == null || v === '') return '';
  if (typeof v === 'number') return v > 30000 && v < 80000 ? dgIsoFromSerial(v) : '';
  var s = String(v).trim();
  var m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  if (m) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return m[0];
  if (/^\d{5}$/.test(s)) return dgIsoFromSerial(Number(s));
  return '';
}

// 'dd.mm.yyyy hh:mm[:ss]' или ISO со временем → миллисекунды (для сравнения «записано позже пересчёта»)
function dgStamp(v) {
  if (v == null || v === '') return 0;
  var s = String(v).trim(), m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (m) return Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4] - 3, +m[5], +(m[6] || 0));
  var t = Date.parse(s);
  return isFinite(t) ? t : 0;
}

function dgAdd(iso, n) {
  var d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function dgDays(a, b) { return Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000); }
function dgDow(iso) { return (new Date(iso + 'T12:00:00Z').getUTCDay() + 6) % 7; } // 0 = понедельник
function dgNextMonday(iso) { var w = dgDow(iso); return w === 0 ? iso : dgAdd(iso, 7 - w); }
function dgMonthStart(iso) { return iso.slice(0, 8) + '01'; }
function dgAddMonths(iso, n) {
  var y = +iso.slice(0, 4), m = +iso.slice(5, 7) - 1 + n;
  y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
  return y + '-' + ('0' + (m + 1)).slice(-2) + '-01';
}
function dgMonthEnd(iso) { return dgAdd(dgAddMonths(dgMonthStart(iso), 1), -1); }
function dgRuDate(iso) { return iso ? iso.slice(8, 10) + '.' + iso.slice(5, 7) + '.' + iso.slice(0, 4) : ''; }
function dgShort(iso) { return iso ? +iso.slice(8, 10) + ' ' + DG_MON_SHORT[+iso.slice(5, 7) - 1] : ''; }
function dgR(x) { return Math.round(x); }
function dgR2(x) { return Math.round(x * 100) / 100; }

// Строка по подписи в первом столбце (для «Настройки», «Тарифы»)
function dgByLabel(rows, re, col, last) {
  var hit = null;
  for (var i = 0; i < rows.length; i++) {
    if (re.test(String(rows[i][0] || ''))) { hit = rows[i]; if (!last) break; }
  }
  return hit ? hit[col == null ? 1 : col] : '';
}

// ───────── входные таблицы ─────────
// src = { today, nowMs, settings, tariffs, rd, sew, journal, ff, payouts, weeks, dengi, bank, edits, wbState }
// Все таблицы — массивы строк с заголовком в первой строке (как getDisplayValues с A1).

function dgParams(src) {
  var S = src.settings, T = src.tariffs;
  var p = {
    rate: dgNum(dgByLabel(S, /Курс для плана/)) || 86,
    availDays: dgNum(dgByLabel(S, /Вывод с WB доступен через/)) || 15,
    payoutDays: dgNum(dgByLabel(S, /Вывод с WB идёт до счёта/)) || 14,
    salaryOwner: dgNum(dgByLabel(S, /^Зарплата владельца/)) || 1500,
    salaryAmina: dgNum(dgByLabel(S, /^Зарплата Амины с/, 1, true)) || 250,
    eduTotal: dgNum(dgByLabel(S, /Долг за обучение/)) || 0,
    eduNote: String(dgByLabel(S, /Долг за обучение/, 2) || ''),
    bankFee: dgNum(dgByLabel(T, /^Банк: обслуживание/)) || 0,
    wbBankFee: dgNum(dgByLabel(T, /^ВБ Банк: услуги/)) || 0,
    wbBankFrom: dgIso(dgByLabel(T, /^ВБ Банк: услуги/, 3)) || '2027-01-01',
    claudeUsd: dgNum(dgByLabel(T, /^Нейросети/, 1, true)) || 25,
    courier: dgNum(dgByLabel(T, /^Курьер карго/)) || 1500,
    calStart: '2026-12-01',
    claudeStart: '2027-01-01',
    horizon: dgAdd(src.today, 110)
  };
  var m = p.eduNote.match(/по\s+([\d\s]+)\s*₽.*?с\s+(\d{2}\.\d{2}\.\d{4})/);
  p.eduStep = m ? dgNum(m[1]) : 40000;
  p.eduFrom = m ? dgIso(m[2]) : '2026-12-31';
  return p;
}

// ───────── журнал оплат ─────────
// Столбцы: A дата, B кому, C за что, D ₽, E $, F курс, G комментарий, H откуда, I записано, J ID в приложении

function dgJournal(src, p) {
  var out = [];
  (src.journal || []).slice(1).forEach(function (r, i) {
    var date = dgIso(r[0]);
    if (!date) return;
    var who = String(r[1] || '').trim().toLowerCase(), what = String(r[2] || '');
    var from = String(r[7] || '').trim();
    if (!from) from = /зарплат/.test(who) ? 'Турция' : 'Россия';
    out.push({ row: i + 2, date: date, who: who, what: what, rub: dgNum(r[3]), usd: dgNum(r[4]),
      comment: String(r[6] || ''), from: /турц/i.test(from) ? 'TR' : 'RU', at: dgStamp(r[8]),
      id: String(r[9] || '').trim() });
  });
  return out;
}

// ───────── пересчёт остатков ─────────
// «Банк»: A дата, B ВБ Банк, C ТБанк, D наличные, E итого (формула), F комментарий, G Турция $, H записано

function dgRecount(src) {
  var rc = { ruDate: '', ru: 0, ruAt: 0, trDate: '', tr: 0, trAt: 0 };
  (src.bank || []).slice(1).forEach(function (r) {
    var d = dgIso(r[0]);
    if (!d) return;
    var ru = dgNum(r[1]) + dgNum(r[2]) + dgNum(r[3]);
    var hasRu = String(r[1]) + String(r[2]) + String(r[3]) !== '';
    if (hasRu && d >= rc.ruDate) { rc.ruDate = d; rc.ru = ru; rc.ruAt = dgStamp(r[7]); }
    if (String(r[6] || '').trim() !== '' && d >= rc.trDate) { rc.trDate = d; rc.tr = dgNum(r[6]); rc.trAt = dgStamp(r[7]); }
  });
  // В Турции на 05.12.2026 было 0 $ (комментарий в «Банке»), если отдельного пересчёта ещё нет
  if (!rc.trDate && rc.ruDate) rc.trDate = rc.ruDate;
  return rc;
}

function dgAfter(date, at, refDate, refAt) {
  if (date > refDate) return true;
  if (date < refDate) return false;
  return at > 0 && refAt > 0 && at > refAt;
}

// ───────── правки (служебный лист) ─────────
// A ID, B действие (перенос / сумма / скрыть / откуда / расход / поступление / пришло / заявка),
// C дата, D что, E сумма ₽, F сумма $, G откуда, H записано, I комментарий

function dgEdits(src) {
  var e = { move: {}, amount: {}, hide: {}, from: {}, manual: [], incomes: [], arrived: {}, requests: [] };
  (src.edits || []).slice(1).forEach(function (r, i) {
    var id = String(r[0] || '').trim(), act = String(r[1] || '').trim().toLowerCase();
    if (!act) return;
    var rec = { row: i + 2, id: id, date: dgIso(r[2]), what: String(r[3] || ''), rub: dgNum(r[4]), usd: dgNum(r[5]),
      from: /турц/i.test(String(r[6] || '')) ? 'TR' : 'RU', at: dgStamp(r[7]), note: String(r[8] || '') };
    if (act === 'перенос' && rec.date) e.move[id] = rec.date;
    else if (act === 'сумма') e.amount[id] = rec;
    else if (act === 'скрыть') e.hide[id] = 1;
    else if (act === 'откуда') e.from[id] = rec.from;
    else if (act === 'расход') e.manual.push(rec);
    else if (act === 'поступление') e.incomes.push(rec);
    else if (act === 'пришло') e.arrived[id] = rec;
    else if (act === 'заявка') { if (!rec.id) rec.id = 'wbreq:' + rec.date; e.requests.push(rec); }
  });
  return e;
}

// ───────── расходы ─────────

function dgItem(o) {
  return { id: o.id, kind: o.kind, title: o.title, sub: o.sub || '', date: o.date, country: o.country || 'RU',
    rub: dgR(o.rub || 0), usd: dgR2(o.usd || 0), cur: o.cur || (o.usd && !o.rub ? 'USD' : 'RUB'),
    estimate: !!o.estimate, auto: !!o.auto, meta: o.meta || {} };
}

function dgFactory(src, p, out) {
  var rd = src.rd || [];
  var oldTotal = dgNum((rd[1] || [])[1]), paidSince = dgNum((rd[1] || [])[3]);
  var rem = Math.max(0, oldTotal - paidSince);
  // Старый долг: график из «Расчёт пошива» (первая и вторая оплата). Остаток раскладывается с конца графика —
  // так оплаты уменьшают сначала ближайший платёж.
  var d1 = dgIso(dgByLabel(src.sew || [], /Старый долг: первая оплата/));
  var d2 = dgIso(dgByLabel(src.sew || [], /Старый долг: вторая оплата/));
  var half = 1947;
  var inst2 = Math.min(rem, half), inst1 = Math.max(0, rem - inst2);
  if (d1 && inst1 > 0.5) out.push(dgItem({ id: 'fab:old:' + d1, kind: 'factory', title: 'Фабрика, старый долг',
    sub: dgR(inst1).toLocaleString('ru-RU') + ' $', date: d1, usd: inst1, rub: inst1 * p.rate, cur: 'USD',
    meta: { what: 'В счёт старого долга' } }));
  if (d2 && inst2 > 0.5) out.push(dgItem({ id: 'fab:old:' + d2, kind: 'factory', title: 'Фабрика, старый долг',
    sub: dgR(inst2).toLocaleString('ru-RU') + ' $', date: d2, usd: inst2, rub: inst2 * p.rate, cur: 'USD',
    meta: { what: 'В счёт старого долга' } }));
  // Партии: A ID, B модель, E сумма $, G срок оплаты фабрике, I осталось $
  rd.slice(3).forEach(function (r) {
    var id = String(r[0] || '').trim(), left = dgNum(r[8]), due = dgIso(r[6]);
    if (!id || left < 0.5 || !due) return;
    out.push(dgItem({ id: 'fab:' + id, kind: 'factory', title: 'Фабрика, ' + String(r[1] || ''),
      sub: id + ' · ' + dgR(left).toLocaleString('ru-RU') + ' $', date: due, usd: left, rub: left * p.rate, cur: 'USD',
      meta: { batch: id, what: 'Партия ' + id } }));
  });
}

// Карго за привоз. Привоз — партии одной доставки (авто/авиа) с одной датой прихода в РФ. Привозы, пришедшие
// с разницей до 4 дней (цепочкой), везёт один курьер: одна строка и один платёж, курьер до ФФ — один раз,
// но привозы в строке и в окне оплаты показаны отдельно (просьба владельца 19.12.2026).
// «Расчёт денег»: A ID, B модель, C шт, D доставка, K приход в РФ, M карго $, N карго + курьер ₽, S карго оплачено.
var DG_JOIN_DAYS = 4;

function dgCluster(groups, dateOf) {
  var out = [], cur = null, last = '';
  groups.slice().sort(function (x, y) { return dateOf(x) < dateOf(y) ? -1 : (dateOf(x) > dateOf(y) ? 1 : 0); })
    .forEach(function (g) {
      var d = dateOf(g);
      if (!cur || dgDays(last, d) > DG_JOIN_DAYS) { cur = []; out.push(cur); }
      cur.push(g); last = d;
    });
  return out;
}

function dgShipLabel(sh) { return (sh.air ? 'авиа' : 'авто') + ' ' + dgShort(sh.arr); }

function dgCargo(src, p, out) {
  var groups = {}, rdRate = dgNum(((src.rd || [])[1] || [])[7]) || p.rate;
  (src.rd || []).slice(3).forEach(function (r) {
    var id = String(r[0] || '').trim(), paid = String(r[18] || '').trim(), rub = dgNum(r[13]), usd = dgNum(r[12]);
    var arr = dgIso(r[10]);
    if (!id || paid || rub <= 0 || !arr) return;
    var air = /авиа/i.test(String(r[3] || '')), key = (air ? 'avia' : 'avto') + ':' + arr;
    var g = groups[key] || (groups[key] = { key: key, air: air, arr: arr, delivery: air ? 'Авиа' : 'Авто', list: [] });
    // ₽ за карго без курьера: $ × курс плана (как в N), курьер добавляется один раз на привоз
    g.list.push({ batch: id, model: String(r[1] || ''), pcs: dgNum(r[2]), usd: dgR2(usd), delivery: g.delivery,
      rub: usd > 0 ? dgR(usd * rdRate) : dgR(Math.max(0, rub - p.courier)) });
  });
  var keys = Object.keys(groups).map(function (k) { return groups[k]; });
  dgCluster(keys, function (g) { return g.arr; }).forEach(function (cl) {
    var usd = 0, rub = 0, batches = [], ships = [];
    cl.forEach(function (sh) {
      var su = 0, sr = 0;
      sh.list.forEach(function (b) { su += b.usd; sr += b.rub; batches.push(b); });
      usd += su; rub += sr;
      ships.push({ delivery: sh.delivery, arrival: sh.arr, usd: dgR2(su), rub: sr, batches: sh.list });
    });
    var n = batches.length, models = batches.map(function (b) { return b.model; }), one = cl.length === 1;
    var title = one ? 'Карго' + (cl[0].air ? ', авиа' : '') + ', ' + (n === 1 ? models[0] : dgModels(n))
      : 'Карго, ' + dgShips(cl.length) + ' одним курьером';
    var sub = one ? (n === 1 ? batches[0].batch : models.join(', '))
      : cl.map(function (sh) { return dgShipLabel(sh) + ': ' + sh.list.map(function (b) { return b.model; }).join(', '); }).join('; ');
    out.push(dgItem({ id: 'cargo:' + cl.map(function (sh) { return sh.key; }).join('+'), kind: 'cargo', title: title,
      sub: sub + ' · ≈' + dgR(usd).toLocaleString('ru-RU') + ' $ + курьер',
      date: cl[cl.length - 1].arr, rub: rub + p.courier, usd: usd, estimate: true,
      meta: { delivery: cl[0].delivery, arrival: cl[cl.length - 1].arr, courier: p.courier, batches: batches, shipments: ships } }));
  });
}

function dgShips(n) { return n + (n >= 2 && n <= 4 ? ' привоза' : (n === 1 ? ' привоз' : ' привозов')); }

function dgModels(n) {
  var m10 = n % 10, m100 = n % 100;
  return n + (m10 === 1 && m100 !== 11 ? ' модель' : (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? ' модели' : ' моделей'));
}

function dgFF(src, p, out) {
  var ff = (src.ff || []).slice(1), lastFbsEnd = '', lastFbsSum = 0, fbsFc = {};
  ff.forEach(function (r, i) {
    // Прогноз счёта FBS по месяцам — «Счета ФФ», N (месяц) и V (итого прогноз); с 20.12.2026
    var fm = dgIso(r[13]), fv = dgNum(r[21]);
    if (fm && fv > 0) fbsFc[fm.slice(0, 7)] = fv;
    var what = String(r[1] || ''), sum = dgNum(r[4]), left = dgNum(r[7]);
    var d = dgIso(r[0]), due = dgIso(r[5]) || d || dgIso(r[3]);
    if (/FBS/i.test(what)) {
      var end = dgIso(r[3]);
      if (end && end >= lastFbsEnd) { lastFbsEnd = end; lastFbsSum = sum; }
    }
    if (left > 0.5 && due) out.push(dgItem({ id: 'ff:inv:' + (i + 2) + ':' + (d || due), kind: 'ff',
      title: 'Фулфилмент, ' + (/^Сборка и отгрузка FBS/i.test(what) ? 'счёт FBS' : what.charAt(0).toLowerCase() + what.slice(1)),
      sub: (dgIso(r[2]) ? dgShort(dgIso(r[2])) + ' – ' + dgShort(dgIso(r[3])) + ' · ' : '') + 'счёт ' +
        dgR(sum).toLocaleString('ru-RU') + ' ₽', date: due, rub: left,
      meta: { ffRow: i + 2, what: what } }));
  });
  // Обработка партий, по которым счёта ещё нет: «Расчёт денег» P (сумма), Q и R (даты половин).
  // Партии одного привоза (и привозы с разницей до 4 дней — их везёт один курьер) — один счёт ФФ:
  // одна строка на каждую половину, привозы в подписи — отдельно.
  var est = {};
  (src.rd || []).slice(3).forEach(function (r) {
    var id = String(r[0] || '').trim(), sum = dgNum(r[15]), q1 = dgIso(r[16]), q2 = dgIso(r[17]);
    if (!id || sum <= 0 || !(q1 || q2)) return;
    var air = /авиа/i.test(String(r[3] || '')), arr = dgIso(r[10]) || '', key = q1 || q2;
    var g = est[key] || (est[key] = { key: key, q1: q1, q2: q2, ships: {} });
    var sk = (air ? 'avia' : 'avto') + ':' + arr;
    var sh = g.ships[sk] || (g.ships[sk] = { air: air, arr: arr, delivery: air ? 'Авиа' : 'Авто', list: [] });
    sh.list.push({ batch: id, model: String(r[1] || ''), pcs: dgNum(r[2]), rub: dgR(sum), delivery: sh.delivery });
  });
  var egroups = Object.keys(est).map(function (k) { return est[k]; });
  dgCluster(egroups, function (g) { return g.key; }).forEach(function (cl) {
    var ships = [], batches = [], total = 0, q1 = '', q2 = '';
    cl.forEach(function (g) {
      if (g.q1 > q1) q1 = g.q1;
      if (g.q2 > q2) q2 = g.q2;
      Object.keys(g.ships).forEach(function (k) {
        var sh = g.ships[k], sr = 0;
        sh.list.forEach(function (b) { sr += b.rub; batches.push(b); });
        total += sr;
        ships.push({ delivery: sh.delivery, arrival: sh.arr, rub: sr, batches: sh.list, air: sh.air, arr: sh.arr });
      });
    });
    ships.sort(function (x, y) { return x.arr < y.arr ? -1 : 1; });
    var n = batches.length, models = batches.map(function (b) { return b.model; })
      .filter(function (x, i, arr) { return arr.indexOf(x) === i; });
    var label = ships.length === 1 ? (n === 1 ? batches[0].batch : models.join(', '))
      : ships.map(function (sh) { return dgShipLabel(sh) + ': ' + sh.batches.map(function (b) { return b.model; }).join(', '); }).join('; ');
    [q1, q2].forEach(function (d, k) {
      if (!d) return;
      out.push(dgItem({ id: 'ff:est:' + cl[0].key + ':' + (k + 1), kind: 'ff',
        title: 'Фулфилмент, ' + (models.length === 1 ? models[0] : dgModels(models.length)) + (ships.length > 1 ? ', ' + dgShips(ships.length) : ''),
        sub: label + ' · обработка, ' + (k + 1) + '/2 · оценка',
        date: d, rub: total / 2, estimate: true,
        meta: { part: k + 1, total: total, date2: k === 0 ? q2 : '', batches: batches,
          shipments: ships.map(function (sh) { return { delivery: sh.delivery, arrival: sh.arrival, rub: sh.rub, batches: sh.batches }; }),
          batch: n === 1 ? batches[0].batch : '', model: n === 1 ? models[0] : '' } }));
    });
  });
  // FBS по месяцам (решение владельца 02.01.2027). Прогноз месяца — «Счета ФФ» N:V (заказы FBS, короба, хранение).
  // Счета ФФ за FBS закрывают свои дни (период C–D, по месяцу работы, а не по дате счёта); за дни, которых в счетах
  // ещё нет, сумма считается заново: заказы и короба — прогноз месяца минус уже выставленные по данным WB (J, K),
  // хранение — по дням. Ошибка ФФ в счёте в остаток не переносится; если счёт меньше расчёта по WB (L − E > 0) —
  // это «возможна доплата», она остаётся в строке месяца. Оплата — 5-го числа следующего месяца.
  var fcRows = {}, fbsInv = [], storInv = [];
  ff.forEach(function (r, i) {
    var fm = dgIso(r[13]);
    if (fm && dgNum(r[14]) > 0) fcRows[fm.slice(0, 7)] = { days: dgNum(r[14]), orders: dgNum(r[15]), boxes: dgNum(r[16]),
      asm: dgNum(r[18]), box: dgNum(r[19]), stor: dgNum(r[20]), total: dgNum(r[21]) };
    var what = String(r[1] || ''), c = dgIso(r[2]), d = dgIso(r[3]);
    var fbs = /FBS/.test(what);
    if (fbs && c && d) fbsInv.push({ from: c, to: d, sum: dgNum(r[4]), paid: dgNum(r[6]), left: dgNum(r[7]),
      orders: dgNum(r[9]), boxes: dgNum(r[10]), should: dgNum(r[11]), row: i + 2 });
    // Хранение в другом счёте (например, отгрузка FBO + хранение): закрывает дни хранения своего периода
    else if (/хранени/i.test(what) && c && d) storInv.push({ from: c, to: d, sum: dgNum(r[4]), left: dgNum(r[7]) });
  });
  var fbsMonths = [], from40 = dgAdd(src.today, -40), startM = dgMonthStart(from40 > p.calStart ? from40 : p.calStart);
  for (var k = 0; k < 8; k++) {
    var a = dgAddMonths(startM, k), b = dgMonthEnd(a), ym = a.slice(0, 7), due = dgAdd(dgAddMonths(a, 1), 4);
    if (due > p.horizon) break;
    var fc = fcRows[ym], days = dgDays(a, b) + 1, covDays = 0, covOrders = 0, covBoxes = 0, inv = 0, invLeft = 0, extra = 0, lastTo = '';
    fbsInv.forEach(function (x) {
      var o1 = x.from > a ? x.from : a, o2 = x.to < b ? x.to : b;
      if (o1 > o2) return;
      var share = (dgDays(o1, o2) + 1) / (dgDays(x.from, x.to) + 1);
      covDays += dgDays(o1, o2) + 1; covOrders += x.orders * share; covBoxes += x.boxes * share;
      inv += x.sum * share; invLeft += x.left * share;
      if (x.should > x.sum + 0.5) extra += (x.should - x.sum) * share;
      if (o2 > lastTo) lastTo = o2;
    });
    // Дни хранения, закрытые счетами (без двойного счёта пересечений)
    var stDays = {}, otherInv = 0, otherLeft = 0;
    fbsInv.concat(storInv).forEach(function (x) {
      for (var dd = x.from > a ? x.from : a; dd <= (x.to < b ? x.to : b); dd = dgAdd(dd, 1)) stDays[dd] = 1;
    });
    storInv.forEach(function (x) {
      var o1 = x.from > a ? x.from : a, o2 = x.to < b ? x.to : b;
      if (o1 > o2) return;
      var share = (dgDays(o1, o2) + 1) / (dgDays(x.from, x.to) + 1);
      otherInv += x.sum * share; otherLeft += x.left * share;
    });
    var stCov = Object.keys(stDays).length;
    inv += otherInv; invLeft += otherLeft;
    if (!fc && !covDays && !(lastFbsEnd && a > lastFbsEnd)) continue;
    var remO = 0, remB = 0, remS = 0, rateO = 40, rateB = 50, remFrom = covDays ? dgAdd(lastTo, 1) : a;
    if (fc) {
      rateO = fc.orders > 0 ? fc.asm / fc.orders : 40; rateB = fc.boxes > 0 ? fc.box / fc.boxes : 50;
      if (covDays < days || stCov < days) {
        if (covDays < days) { remO = Math.max(0, fc.orders - covOrders); remB = Math.max(0, fc.boxes - covBoxes); }
        remS = fc.stor * Math.max(0, days - stCov) / (fc.days || days);
      }
    } else if (!covDays && lastFbsSum > 0) { remS = lastFbsSum; }
    var rem = dgR(remO * rateO + remB * rateB + remS), ex = dgR(extra);
    var fcTotal = fc ? dgR(fc.total) : dgR(lastFbsSum);
    fbsMonths.push({ month: ym, forecast: dgR(inv + rem), plan: fcTotal, invoiced: dgR(inv), unpaid: dgR(invLeft), left: dgR(invLeft + rem + ex),
      rem: rem, extra: ex });
    if (rem + ex < 1 || remFrom > b && ex < 1) continue;
    var mName = DG_MONTHS[+a.slice(5, 7) - 1];
    out.push(dgItem({ id: 'ff:fbsm:' + ym, kind: 'ff', title: 'Фулфилмент, FBS за ' + mName,
      sub: (covDays ? (remFrom <= b ? dgShort(remFrom) + ' – ' + dgShort(b) + ' · ' : '') : '') +
        (rem > 0 ? 'оценка: сборка ' + dgR(remO) + ' шт, короба ' + dgR(remB) + ', хранение' : '') +
        (ex > 0 ? (rem > 0 ? ' · ' : '') + 'возможна доплата ' + ex.toLocaleString('ru-RU') + ' ₽' : ''),
      date: due, rub: rem + ex, estimate: true,
      meta: { from: remFrom <= b ? remFrom : a, to: b, month: ym, fbsMonth: true, parts: { assembly: dgR(remO * rateO), boxes: dgR(remB * rateB),
        storage: dgR(remS), extra: ex }, orders: dgR(remO), boxN: dgR(remB), plan: fcTotal, invoiced: dgR(inv) } }));
  }
  // Обработка привозов по месяцам (по месяцу прихода на ФФ): по счетам («Обработка …» с ID партий) + оценка
  // ещё не выставленных привозов («Расчёт денег» P). Для итога «прогноз / по счетам / осталось» в приложении.
  var arrOf = {}, proc = {};
  (src.rd || []).slice(3).forEach(function (r) {
    var id = String(r[0] || '').trim();
    if (id) arrOf[id] = dgIso(r[10]) || '';
  });
  var pm = function (ym) { return proc[ym] || (proc[ym] = { invoiced: 0, unpaid: 0, est: 0, arrivals: {} }); };
  ff.forEach(function (r) {
    var what = String(r[1] || '');
    if (!/обработк/i.test(what)) return;
    var arr = '';
    Object.keys(arrOf).forEach(function (x) {
      var i = what.indexOf(x), nx = i >= 0 ? what.charAt(i + x.length) : '';
      if (i >= 0 && !/[0-9A-Za-zА-Яа-яЁё-]/.test(nx) && arrOf[x] && (!arr || arrOf[x] < arr)) arr = arrOf[x];
    });
    var ym = (arr || dgIso(r[0]) || '').slice(0, 7);
    if (!ym) return;
    var g = pm(ym);
    g.invoiced += dgNum(r[4]); g.unpaid += dgNum(r[7]);
  });
  (src.rd || []).slice(3).forEach(function (r) {
    var id = String(r[0] || '').trim(), sum = dgNum(r[15]), arr = dgIso(r[10]);
    if (!id || sum <= 0 || !arr) return;
    pm(arr.slice(0, 7)).est += sum;
  });
  var months = {};
  fbsMonths.forEach(function (x) { months[x.month] = { month: x.month, fbs: x }; });
  Object.keys(proc).forEach(function (ym) {
    var g = proc[ym], m = months[ym] || (months[ym] = { month: ym });
    m.proc = { forecast: dgR(g.invoiced + g.est), invoiced: dgR(g.invoiced), unpaid: dgR(g.unpaid), est: dgR(g.est), left: dgR(g.unpaid + g.est) };
  });
  return Object.keys(months).sort().filter(function (ym) { return ym >= startM.slice(0, 7); }).map(function (ym) { return months[ym]; });
}

// Месяц из текста «за ноябрь». Зарплата платится после месяца (месяц не позже даты оплаты),
// подписка — вперёд (месяц не раньше прошлого). Без месяца в тексте: зарплата — прошлый месяц, подписка — месяц оплаты.
function dgTextMonth(j, ahead) {
  var m = String(j.what).toLowerCase().match(/за\s+([а-яё]+)/), pm = +j.date.slice(5, 7), y = +j.date.slice(0, 4);
  if (m) {
    for (var i = 0; i < 12; i++) {
      if (m[1].indexOf(DG_MONTHS[i].slice(0, 3)) === 0) {
        var yy = y;
        if (!ahead && i + 1 > pm) yy--;
        if (ahead && i + 1 < pm - 1) yy++;
        return yy + '-' + ('0' + (i + 1)).slice(-2);
      }
    }
  }
  return ahead ? j.date.slice(0, 7) : dgAddMonths(dgMonthStart(j.date), -1).slice(0, 7);
}
function dgSalaryMonth(j) { return dgTextMonth(j, false); }

function dgRecurring(src, p, jr, out) {
  var paid = {};
  jr.forEach(function (j) {
    if (/зарплат/.test(j.who)) {
      var who = /амин/i.test(j.what) ? 'amina' : 'own', mk = 'sal:' + who + ':' + dgSalaryMonth(j);
      paid[mk] = (paid[mk] || 0) + (j.usd || j.rub / p.rate);
    } else if (/claude|нейросет/i.test(j.what)) {
      var ck = 'claude:' + dgTextMonth(j, true);
      paid[ck] = (paid[ck] || 0) + (j.usd || j.rub / p.rate);
    }
  });
  // Зарплаты: за месяц M — в начале месяца M+1 (Турция, $)
  for (var d = p.calStart; d <= p.horizon; d = dgAddMonths(d, 1)) {
    var worked = dgAddMonths(d, -1).slice(0, 7), mname = DG_MONTHS[+worked.slice(5, 7) - 1];
    [['own', 'Зарплата', p.salaryOwner], ['amina', 'Амина', p.salaryAmina]].forEach(function (s) {
      var key = 'sal:' + s[0] + ':' + worked, left = s[2] - (paid[key] || 0);
      if (left < 0.5) return;
      out.push(dgItem({ id: key, kind: 'salary', title: s[1], sub: 'выплата ' + DG_MONTHS_GEN[+d.slice(5, 7) - 1] +
        (left < s[2] ? ' · остаток ' + dgR(left) + ' из ' + s[2] + ' $' : ''), date: d, country: 'TR', usd: left,
        rub: left * p.rate, cur: 'USD', meta: { person: s[0], month: worked, monthName: mname,
          payMonth: DG_MONTHS_GEN[+d.slice(5, 7) - 1] } }));
    });
  }
  for (var c = p.claudeStart; c <= p.horizon; c = dgAddMonths(c, 1)) {
    var ck2 = 'claude:' + c.slice(0, 7);
    if ((paid[ck2] || 0) >= p.claudeUsd - 0.5) continue;
    out.push(dgItem({ id: ck2, kind: 'claude', title: 'Подписка Claude', sub: DG_MONTHS[+c.slice(5, 7) - 1],
      date: c, country: 'TR', usd: p.claudeUsd, rub: p.claudeUsd * p.rate, cur: 'USD' }));
  }
  // Долг за обучение: по 40 000 ₽ в конце месяца, оплаты (Журнал, «обучен») закрывают ближайшие платежи
  if (p.eduTotal > 0 && p.eduStep > 0) {
    var eduPaid = 0;
    jr.forEach(function (j) { if (/обучен/i.test(j.what)) eduPaid += j.rub; });
    var n = Math.ceil(p.eduTotal / p.eduStep), dd = p.eduFrom;
    for (var k = 0; k < n; k++) {
      var amt = Math.min(p.eduStep, p.eduTotal - k * p.eduStep), cover = Math.min(eduPaid, amt);
      eduPaid -= cover;
      var due = k === 0 ? dd : dgMonthEnd(dgAddMonths(dgMonthStart(dd), k));
      if (amt - cover >= 0.5 && due <= p.horizon) out.push(dgItem({ id: 'debt:edu:' + due, kind: 'debt',
        title: 'Долг за обучение', sub: (k + 1) + ' из ' + n, date: due, rub: amt - cover }));
    }
  }
  // Банки: списывают сами 1-го числа — в календаре без галочки. Т-Банк — «Тарифы» «Банк: обслуживание…»,
  // ВБ Банк — «ВБ Банк: услуги» (1 800 ₽ с января 2027, владелец 02.01.2027). Месяцы после последнего пересчёта
  // тоже строим: dgBuild вычтет их из «на счетах». Месяц, списание которого записано в «Журнал оплат», пропускаем.
  var rcDate = dgRecount(src).ruDate || src.today;
  [['bank', 'Банк', p.bankFee, '', /(^|[^а-яё])т-?банк/i], ['wbbank', 'ВБ Банк', p.wbBankFee, p.wbBankFrom, /вб банк/i]].forEach(function (f) {
    if (!(f[2] > 0)) return;
    for (var b = dgMonthStart(rcDate < src.today ? rcDate : src.today); b <= p.horizon; b = dgAddMonths(b, 1)) {
      if (b <= rcDate && b <= src.today) continue;
      if (f[3] && b < dgMonthStart(f[3])) continue;
      var inJournal = jr.some(function (j) { return j.date.slice(0, 7) === b.slice(0, 7) && f[4].test(j.what) && /услуг|обслужив|комисси/i.test(j.what); });
      if (inJournal) continue;
      out.push(dgItem({ id: f[0] + ':' + b.slice(0, 7), kind: 'bank', title: f[1], sub: 'списывается сам',
        date: b, rub: f[2], auto: true }));
    }
  });
}

// ───────── поступления WB ─────────
// «WB Выплаты»: A ID, B сумма, C дата заявки, D статус, E проведена банком, F проверено
// «WB Недели»: A с, B по, M итого к оплате
// «Деньги»: строки 11–22 — недели; A «07.12 –», B «13.12», D прогноз

// Срок «Вывести» → деньги на счёте: одна настройка — «Настройки», «Вывод с WB идёт до счёта, дней».
// С 24.12.2026 — 14 (решение владельца: по факту 10 дней, 14 — с запасом). Раньше бралась медиана по листу
// «WB Выплаты», но он не ведётся с 20.12.2026 и показывал старые 19 дней.
function dgPayoutDays(src, p) { return p.payoutDays; }

var DG_AUTO_FROM = '2026-12-21'; // с этого понедельника «Вывести» считается нажатым само

function dgIncomes(src, p, ed) {
  var today = src.today, days = dgPayoutDays(src, p), inc = [], lastReq = '', arrivedList = [];
  var known = [];
  (src.payouts || []).slice(1).forEach(function (r) {
    var id = String(r[0] || '').trim(), amt = dgNum(r[1]), req = dgIso(r[2]), st = String(r[3] || '').toLowerCase();
    var arr = dgIso(r[4]);
    if (!id || !req) return;
    if (req > lastReq) lastReq = req;
    known.push({ amt: amt, req: req });
    var mark = ed.arrived['wb:' + id];
    if (/проведена/.test(st) || mark) {
      arrivedList.push({ id: 'wb:' + id, rub: amt, date: mark ? mark.date : arr, at: mark ? mark.at : 0 });
      return;
    }
    var exp = dgAdd(req, days);
    inc.push({ id: 'wb:' + id, kind: 'transit', title: 'Выплата WB', rub: amt, req: req, date: exp,
      overdue: exp < today, note: /не пришла/.test(st) ? 'WB провёл, на счёт не пришла' : '' });
  });
  // Заявки, которые приложение заметило по балансу WB (ещё нет в «WB Выплатах»)
  ed.requests.forEach(function (q) {
    var dup = known.some(function (k) { return Math.abs(k.amt - q.rub) <= 1 && Math.abs(dgDays(k.req, q.date)) <= 3; });
    if (dup) return;
    if (q.date > lastReq) lastReq = q.date;
    var mark = ed.arrived[q.id];
    if (mark) { arrivedList.push({ id: q.id, rub: q.rub, date: mark.date, at: mark.at }); return; }
    var exp = dgAdd(q.date, days);
    inc.push({ id: q.id, kind: 'transit', title: 'Выплата WB', rub: q.rub, req: q.date, date: exp, overdue: exp < today });
  });
  // Отчёты WB. Правило владельца 24.12.2026: «Вывести» всегда нажато в первый возможный понедельник (через availDays
  // после конца периода) — не спрашивать и не напоминать. Поэтому после этого дня выплата сразу «в пути», даже если
  // заявку никто не записал. Записанная заявка (баланс WB или чат) с той же суммой или тем же днём важнее — без дублей.
  var groups = {}, lastWeekEnd = '', same = function (x, y) { return Math.abs(x - y) <= 1; };
  (src.weeks || []).slice(1).forEach(function (r) {
    var a = dgIso(r[0]), b = dgIso(r[1]), sum = dgNum(r[12]);
    if (!a || !b) return;
    if (b > lastWeekEnd) lastWeekEnd = b;
    var avail = dgAdd(b, p.availDays), reqDay = dgNextMonday(avail);
    if (reqDay < DG_AUTO_FROM) return; // всё до 21.12.2026 уже выведено и пришло
    if (ed.requests.some(function (q) { return q.date >= avail && q.date !== reqDay && same(q.rub, sum); })) return;
    var g = groups[reqDay] || (groups[reqDay] = { rub: 0, periods: [] });
    g.rub += sum;
    g.periods.push(dgShort(a) + ' – ' + dgShort(b));
  });
  Object.keys(groups).sort().forEach(function (reqDay) {
    var g = groups[reqDay], id = 'wbreq:' + reqDay, mark = ed.arrived[id], exp = dgAdd(reqDay, days);
    if (ed.requests.some(function (q) { return q.date === reqDay || (q.date > reqDay && same(q.rub, g.rub)); })) return;
    if (mark) { arrivedList.push({ id: id, rub: mark.rub || g.rub, date: mark.date, at: mark.at }); return; }
    var sent = reqDay <= today;
    inc.push({ id: sent ? id : 'wbrep:' + reqDay, kind: sent ? 'transit' : 'reported', title: 'Выплата WB', rub: g.rub,
      req: reqDay, date: exp, periods: g.periods, overdue: sent && exp < today });
  });
  // Прогноз (недели без отчёта) — с листа «Деньги», столбец D: сумма, которая придёт на этой неделе.
  // День прихода — как у выплат по отчётам: заявка в понедельник + срок выплаты из «Настроек»
  // (14 дн. → понедельник).
  // Неделю, на которую уже есть выплата по отчёту или в пути, прогнозом не дублируем.
  var year = +today.slice(0, 4), prevM = 0, off = ((days % 7) + 7) % 7;
  // Продолжение прогноза — «Расчёт денег», строки после подписи «Прогноз WB, продолжение» (с 20.12.2026),
  // чтобы доходы WB шли до конца горизонта календаря, а не обрывались на 12-й неделе листа «Деньги».
  var fcRows = (src.dengi || []).slice(), rdA = src.rd || [], fcAt = -1;
  for (var ri = 0; ri < rdA.length; ri++) if (/^Прогноз WB, продолжение/.test(String(rdA[ri][0] || ''))) { fcAt = ri; break; }
  if (fcAt >= 0) fcRows = fcRows.concat(rdA.slice(fcAt + 1, fcAt + 13));
  fcRows.forEach(function (r) {
    var m = String(r[0] || '').match(/^(\d{2})\.(\d{2})/);
    if (!m) return;
    var mon = +m[2];
    // Год первой строки — ближайший к сегодняшнему дню (в январе первая неделя листа может быть ещё декабрьской:
    // раньше она считалась декабрём нового года, и весь прогноз WB уезжал на год вперёд — ошибка 02.01.2027).
    if (!prevM) {
      var tm = +today.slice(5, 7);
      if (mon - tm > 6) year--; else if (tm - mon > 6) year++;
    } else if (mon < prevM) year++;
    prevM = mon;
    var wk = year + '-' + m[2] + '-' + m[1], f = dgNum(r[3]), when = dgAdd(wk, off), we = dgAdd(wk, 6);
    if (f <= 0 || when < today) return;
    var busy = inc.some(function (x) { return x.kind !== 'forecast' && x.date >= wk && x.date <= we; });
    if (busy) return;
    inc.push({ id: 'wbfc:' + wk, kind: 'forecast', title: 'Выплата WB, прогноз', rub: f, date: when, week: wk, overdue: false });
  });
  ed.incomes.forEach(function (q) {
    var mark = ed.arrived['man:' + q.row];
    if (mark || q.date <= today && q.at) arrivedList.push({ id: 'man:' + q.row, rub: q.rub, date: mark ? mark.date : q.date, at: mark ? mark.at : q.at });
    else inc.push({ id: 'man:' + q.row, kind: 'transit', title: q.what || 'Поступление', rub: q.rub, date: q.date, overdue: q.date < today });
  });
  inc.sort(function (a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); });
  return { list: inc, arrived: arrivedList, days: days, lastReq: lastReq, lastWeekEnd: lastWeekEnd };
}

// ───────── сборка ─────────

// ───────── фабрика: оплата раз в месяц ─────────
// Владелец платит фабрике один раз в конце месяца, сколько может, суммами кратно 500 $ (19.12.2026).
// Дата — предпоследний день месяца; сумма — максимум, при котором деньги в России дальше по плану не уходят в минус
// (запас 0), но не больше долга. Старый долг и партии — в общем платеже (в таблице оплата идёт по FIFO).
// В окне оплаты — когда и сколько можно заплатить раньше, кратно 250 $ (тогда платёж в конце месяца меньше).
function dgFabMonthly(p, today, ru, ruItems, events, fabDue, ed, jr) {
  var rate = p.rate, debt = 0, flow = {}, out = [], paidM = {};
  // Сколько уже заплачено фабрике в каждом месяце («Журнал оплат»)
  (jr || []).forEach(function (j) {
    if (/фабрик/.test(j.who)) paidM[j.date.slice(0, 7)] = (paidM[j.date.slice(0, 7)] || 0) + (j.usd || j.rub / rate);
  });
  fabDue.forEach(function (it) { debt += it.usd; });
  debt = dgR2(debt);
  var add = function (d, exp, inc) { var f = flow[d] || (flow[d] = { e: 0, i: 0 }); f.e += exp; f.i += inc; };
  ruItems.forEach(function (it) { add(it.date < today ? today : it.date, it.rub, 0); });
  events.forEach(function (e) { add(e.date, 0, e.inc.rub); });
  // Самый низкий остаток на [a, b]: в один день сначала расходы, потом поступления
  var minBal = function (a, b) {
    var ds = Object.keys(flow).sort(), bal = ru, m = Infinity, started = false;
    for (var i = 0; i < ds.length; i++) {
      var d = ds[i];
      if (d > b) break;
      if (d >= a) {
        if (!started) { started = true; m = Math.min(m, bal); }
        m = Math.min(m, bal - flow[d].e);
      }
      bal += flow[d].i - flow[d].e;
    }
    if (!started) m = Math.min(m, bal);
    return m;
  };
  var dueList = fabDue.map(function (it) { return { date: it.planDate || it.date, usd: it.usd }; });
  var debtLeft = debt, planned = 0, m0 = dgMonthStart(today);
  for (var k = 0; k < 6 && debtLeft >= 0.5; k++) {
    var ms = dgAddMonths(m0, k), ym = ms.slice(0, 7), id = 'fab:month:' + ym, pay = dgAdd(dgMonthEnd(ms), -1);
    if (ed.move[id]) pay = ed.move[id];
    // Дата прошла: если в этом месяце фабрике уже платили — месяц закрыт; иначе строка остаётся «просрочено»
    // (до 27.12.2026 строка пропадала — так исчезла оплата декабря, перенесённая на 26.12)
    if (pay < today && (paidM[ym] || 0) >= 0.5) continue;
    var payEff = pay < today ? today : pay;
    if (payEff > p.horizon) break;
    var cap = minBal(payEff, p.horizon), room = Math.max(0, Math.min(cap / rate, debtLeft));
    var maxUsd = Math.floor(room / 500) * 500;
    if (!maxUsd && debtLeft < 500 && room >= debtLeft - 0.5) maxUsd = dgR2(debtLeft);
    // Сумма владельца («сумма» в служебном листе) важнее расчёта; уже заплаченное в этом месяце вычитается
    var own = ed.amount[id] && ed.amount[id].usd ? dgR2(Math.max(0, ed.amount[id].usd - (paidM[ym] || 0))) : null;
    if (own !== null && own < 0.5) continue;
    var amt = own !== null ? Math.min(own, debtLeft) : maxUsd, due = 0;
    dueList.forEach(function (d) { if (d.date <= pay) due += d.usd; });
    var needByDue = Math.max(0, dgR2(due - planned)), behind = Math.max(0, dgR2(needByDue - amt));
    // Раньше в этом месяце: в какие дни и сколько можно (кратно 250 $), не уходя в минус до конца месяца
    var early = [], from = ms < today ? today : ms, cands = [from], last = 0;
    Object.keys(flow).sort().forEach(function (d) { if (d > from && d < payEff && flow[d].i > 0) cands.push(d); });
    cands.forEach(function (d) {
      if (d >= payEff) return;
      var x = Math.floor(Math.max(0, Math.min(minBal(d, dgAdd(payEff, -1)) / rate, amt)) / 250) * 250;
      if (x > last) { early.push({ date: d, usd: x }); last = x; }
    });
    var mGen = DG_MONTHS_GEN[+ms.slice(5, 7) - 1];
    var pushed = amt > 0 || behind > 0;
    if (pushed) out.push(dgItem({ id: id, kind: 'factory', title: 'Фабрика, оплата ' + mGen,
      sub: (own !== null ? 'ваша сумма' + (maxUsd > amt ? ', можно до ' + dgR(maxUsd).toLocaleString('ru-RU') + ' $' : '') : (amt > 0 ? 'сколько можно, кратно 500 $' : 'денег на оплату нет')) +
        ' · долг ' + dgR(debtLeft).toLocaleString('ru-RU') + ' $' +
        (behind > 0 ? ' · по срокам не хватает ' + dgR(behind).toLocaleString('ru-RU') + ' $' : ''),
      date: pay, usd: amt, rub: amt * rate, cur: 'USD', estimate: true,
      meta: { monthly: true, month: ym, monthName: mGen, maxUsd: maxUsd, own: own !== null, early: early, debt: debtLeft, due: needByDue,
        behind: behind, payDate: pay } }));
    if (pushed && ed.move[id]) { out[out.length - 1].moved = true; out[out.length - 1].planDate = dgAdd(dgMonthEnd(ms), -1); }
    add(payEff, amt * rate, 0);
    planned += amt; debtLeft = dgR2(debtLeft - amt);
  }
  return { items: out, debt: { total: debt, rows: fabDue.map(function (it) {
    return { title: it.title, sub: it.sub, usd: it.usd, due: it.planDate || it.date };
  }).sort(function (a, b) { return a.due < b.due ? -1 : 1; }) } };
}

function dgBuild(src) {
  var today = src.today, p = dgParams(src), jr = dgJournal(src, p), rc = dgRecount(src), ed = dgEdits(src);
  var items = [];
  dgFactory(src, p, items);
  dgCargo(src, p, items);
  var ffMonths = dgFF(src, p, items);
  dgRecurring(src, p, jr, items);
  ed.manual.forEach(function (m) {
    var paidJ = jr.some(function (j) { return j.id && j.id.indexOf('man:' + m.row + '|') === 0; });
    if (paidJ) return;
    items.push(dgItem({ id: 'man:' + m.row, kind: 'manual', title: m.what || 'Расход', sub: m.note, date: m.date || today,
      country: m.from, rub: m.rub || m.usd * p.rate, usd: m.usd, cur: m.usd && !m.rub ? 'USD' : 'RUB' }));
  });
  // Правки: перенос, сумма, откуда, скрыть
  items = items.filter(function (it) { return !ed.hide[it.id]; });
  items.forEach(function (it) {
    if (ed.move[it.id]) { it.planDate = it.date; it.date = ed.move[it.id]; it.moved = true; }
    var a = ed.amount[it.id];
    if (a) {
      if (a.usd) { it.usd = dgR2(a.usd); it.rub = dgR(a.usd * p.rate); }
      if (a.rub) it.rub = dgR(a.rub);
      it.estimate = false;
    }
    if (ed.from[it.id]) it.country = ed.from[it.id];
  });

  var incomes = dgIncomes(src, p, ed);

  // На счетах: пересчёт + пришедшие выплаты − оплаты из России ± переводы
  var ru = rc.ru, tr = rc.tr, paidRecent = [];
  incomes.arrived.forEach(function (a) { if (a.date && dgAfter(a.date, a.at, rc.ruDate, rc.ruAt)) ru += a.rub; });
  jr.forEach(function (j) {
    var transfer = /перевод в турци/i.test(j.who);
    if (transfer) {
      if (dgAfter(j.date, j.at, rc.ruDate, rc.ruAt)) ru -= j.rub || j.usd * p.rate;
      if (dgAfter(j.date, j.at, rc.trDate, rc.trAt)) tr += j.usd || j.rub / p.rate;
    } else if (j.from === 'TR') {
      if (dgAfter(j.date, j.at, rc.trDate, rc.trAt)) tr -= j.usd || j.rub / p.rate;
    } else if (dgAfter(j.date, j.at, rc.ruDate, rc.ruAt)) ru -= j.rub || j.usd * p.rate;
    if (j.date >= dgAdd(today, -14)) paidRecent.push({ id: j.id ? 'paid:' + j.id : 'paidrow:' + j.row, row: j.row,
      appId: j.id, title: dgPaidTitle(j), what: dgPaidWhat(j), date: j.date, rub: dgR(j.rub), usd: dgR2(j.usd),
      country: transfer ? 'RU' : j.from, transfer: transfer, undoable: !!j.id });
  });
  // Банк списывается сам: после даты считаем списанным
  items.forEach(function (it) { if (it.auto && it.date <= today && it.date > rc.ruDate) {
    ru -= it.rub; it.done = true;
    if (it.date >= dgAdd(today, -14)) paidRecent.push({ id: 'auto:' + it.id, row: 0, appId: '', title: it.title, what: it.sub,
      date: it.date, rub: it.rub, usd: 0, country: 'RU', transfer: false, undoable: false });
  } });

  // Россия и Турция по отдельности
  var ruItems = items.filter(function (it) { return it.country !== 'TR' && !it.done; });
  var trItems = items.filter(function (it) { return it.country === 'TR' && !it.done; });

  // Турция: где не хватает — перевод из России за 3 дня до платежа (кратно 50 $)
  trItems.sort(dgByDate);
  var trBal = tr, transfers = [], trRows = [], trGroups = {};
  trItems.forEach(function (it) {
    var d = it.date < today ? today : it.date;
    (trGroups[d] = trGroups[d] || []).push(it);
  });
  Object.keys(trGroups).sort().forEach(function (d) {
    var g = trGroups[d], need = g.reduce(function (s, it) { return s + it.usd; }, 0);
    if (d > p.horizon) return;
    if (trBal - need < 0) {
      var usd = Math.ceil((need - trBal) / 50) * 50, td = dgAdd(d, -3);
      if (td < today) td = today;
      transfers.push({ date: td, usd: usd, rub: dgR(usd * p.rate), forDate: d });
      trRows.push({ type: 'in', date: td, usd: usd });
      trBal += usd;
    }
    g.forEach(function (it) { trBal -= it.usd; trRows.push({ type: 'out', item: it, bal: dgR2(trBal) }); });
  });
  var moved = {};
  transfers.forEach(function (t) {
    ruItems.push(dgItem({ id: 'trneed:' + t.date, kind: 'transfer', title: 'Перевод в Турцию',
      sub: dgR(t.usd).toLocaleString('ru-RU') + ' $ к ' + dgShort(t.forDate), date: t.date, usd: t.usd, rub: t.rub,
      cur: 'USD', estimate: true, meta: { forDate: t.forDate } }));
  });

  // Россия: блоки от поступления до поступления
  var events = incomes.list.filter(function (x) { return x.date <= p.horizon; }).map(function (x) {
    var d = x.date <= today ? dgAdd(today, 1) : x.date;
    return { date: d, inc: x };
  });
  // Фабрика: одна оплата в месяц в предпоследний день, сколько можно (кратно 500 $), вместо сроков по партиям
  var fabDue = ruItems.filter(function (it) { return it.kind === 'factory'; });
  ruItems = ruItems.filter(function (it) { return it.kind !== 'factory'; });
  var fab = dgFabMonthly(p, today, ru, ruItems, events, fabDue, ed, jr);
  ruItems = ruItems.concat(fab.items);
  ruItems.forEach(function (it) { it.overdue = it.date < today; });
  ruItems.sort(dgByDate);
  var dates = [];
  events.forEach(function (e) { if (dates.indexOf(e.date) < 0) dates.push(e.date); });
  dates.sort();
  var blocks = [], start = ru, from = today;
  var bounds = [today].concat(dates);
  for (var b = 0; b < bounds.length; b++) {
    var a = bounds[b], z = b + 1 < bounds.length ? dgAdd(bounds[b + 1], -1) : p.horizon;
    var incs = b === 0 ? [] : events.filter(function (e) { return e.date === a; }).map(function (e) { return e.inc; });
    var incSum = incs.reduce(function (s, x) { return s + x.rub; }, 0);
    if (b > 0) start += incSum;
    var its = ruItems.filter(function (it) {
      var d = it.date < today ? today : it.date;
      return d >= a && d <= z;
    });
    var spend = its.reduce(function (s, it) { return s + it.rub; }, 0);
    var paidHere = b === 0 ? paidRecent.filter(function (x) { return x.country === 'RU' || x.transfer; }) : [];
    blocks.push({ from: a, to: z, income: incs.length ? { rub: dgR(incSum), list: incs } : null, start: dgR(start),
      items: its, paid: paidHere, spend: dgR(spend), remain: dgR(start - spend) });
    start -= spend;
    if (blocks.length >= 40) break; // было 12: календарь обрывался на 12-м поступлении (20.12.2026)
  }

  // «Свободно сверх плана» (решение владельца 02.01.2027): самая низкая точка плана в России до конца горизонта —
  // столько можно потратить сейчас, и ни один платёж по плану (в том числе оплата фабрике в конце месяца) не изменится.
  // Точка — после расходов блока, перед следующим поступлением. Меньше нуля — по плану где-то не хватает.
  var spare = null, spareDate = today;
  blocks.forEach(function (bk) {
    if (spare === null || bk.remain < spare) {
      spare = bk.remain;
      spareDate = bk.items.reduce(function (m, it) { var d = it.date < today ? today : it.date; return d > m ? d : m; }, bk.from);
    }
  });

  // «Хватит до»: идём по дням, сначала расходы дня, потом поступления (осторожно)
  var runway = null, bal = ru, evs = [];
  ruItems.forEach(function (it) { evs.push({ d: it.date < today ? today : it.date, v: -it.rub, o: 0 }); });
  events.forEach(function (e) { evs.push({ d: e.date, v: e.inc.rub, o: 1 }); });
  evs.sort(function (x, y) { return x.d < y.d ? -1 : (x.d > y.d ? 1 : x.o - y.o); });
  for (var i = 0; i < evs.length; i++) {
    if (evs[i].d > p.horizon) break;
    bal += evs[i].v;
    if (bal < -0.5) { runway = dgAdd(evs[i].d, -1); break; }
  }

  // Лента WB
  var inTransit = incomes.list.filter(function (x) { return x.kind === 'transit'; });
  var api = src.wbState && src.wbState.forWithdraw != null ? src.wbState : null;
  var nextReq = incomes.list.filter(function (x) { return x.kind === 'reported'; })[0];
  var horizon28 = dgAdd(today, 28);
  var wb = {
    // Всегда 0: «Вывести» считается нажатым сразу, поэтому бот не напоминает о выводе по понедельникам
    toWithdraw: 0, toWithdrawSource: 'auto', apiAt: api ? api.at : '',
    nextReqRub: nextReq ? dgR(nextReq.rub) : 0,
    withdrawDay: nextReq ? nextReq.req : '',
    inTransit: dgR(inTransit.reduce(function (s, x) { return s + x.rub; }, 0)),
    transitNext: inTransit.length ? inTransit[0].date : '',
    transitList: inTransit.map(function (x) {
      return { id: x.id, rub: dgR(x.rub), req: x.req, date: x.date, overdue: x.overdue, note: x.note || '' };
    }),
    next4w: dgR(incomes.list.filter(function (x) { return x.date <= horizon28; })
      .reduce(function (s, x) { return s + x.rub; }, 0)),
    payoutDays: incomes.days
  };

  var trLimit = transfers.length ? transfers[0].date : dgAdd(today, 31);
  var trFree = tr - trItems.filter(function (it) { return it.date < trLimit || (!transfers.length && it.date <= trLimit); })
    .reduce(function (s, it) { return s + it.usd; }, 0);

  var timeline = evs.filter(function (e) { return e.d <= p.horizon; }).map(function (e) { return [e.d, dgR(e.v)]; });
  var incList = incomes.list.filter(function (x) { return x.date <= p.horizon; }).map(function (x) {
    return { id: x.id, kind: x.kind, title: x.title, rub: dgR(x.rub), date: x.date, req: x.req || '', overdue: !!x.overdue,
      periods: x.periods || [], note: x.note || '' };
  });
  return {
    asOf: today, rate: p.rate, timeline: timeline, incomes: incList,
    ru: { onAccounts: dgR(ru), recountDate: rc.ruDate, free: blocks.length ? blocks[0].remain : dgR(ru),
      spare: spare === null ? dgR(ru) : dgR(spare), spareDate: spareDate,
      nextIncome: blocks.length > 1 ? blocks[1].from : '', runway: runway, horizon: p.horizon },
    tr: { onHand: dgR2(tr), recountDate: rc.trDate, free: dgR2(trFree), transfers: transfers, rows: trRows },
    wb: wb,
    blocks: blocks,
    fab: fab.debt,
    ffMonths: ffMonths,
    overdue: ruItems.filter(function (it) { return it.overdue; }).length +
      trItems.filter(function (it) { return it.date < today; }).length,
    paidRecent: paidRecent
  };
}

function dgByDate(a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); }

function dgPaidWhat(j) {
  var w = String(j.what || ''), m = w.match(/\d-[А-ЯA-Z]{1,2}-[а-яa-z]+(?:-\d)?/g);
  if (/карго|фабрик|фулфил/.test(j.who) && m) return m.filter(function (x, i) { return m.indexOf(x) === i; }).join(', ');
  if (/карго/.test(j.who) && /^Курьер/.test(w)) return 'курьер до ФФ';
  if (/фулфил/.test(j.who)) return w.replace(/^Сборка и отгрузка FBS.*/i, 'счёт FBS').slice(0, 40);
  return '';
}

function dgPaidTitle(j) {
  var w = j.who;
  if (/фабрик/.test(w)) return 'Фабрика';
  if (/карго/.test(w)) return 'Карго';
  if (/фулфил/.test(w)) return 'Фулфилмент';
  if (/зарплат/.test(w)) return /амин/i.test(j.what) ? 'Амина' : 'Зарплата';
  if (/перевод в турци/.test(w)) return 'Перевод в Турцию';
  if (/налог/.test(w)) return 'Налог';
  return j.what || 'Оплата';
}

// ───────── оплата: что записать в таблицу ─────────
// План записи оплаты (выполняет сервер: «Журнал оплат», «Счета ФФ»). Лежит здесь, в расчёте, чтобы правки
// шли через GitHub без браузера (19.12.2026). ops: {j: [дата, кому, за что, ₽, $, откуда, ID]},
// {ffAdd: {row, add, what}} — доплата к строке «Счетов ФФ», {append: {sheet, values, skip}, marker} — новая строка
// (даты — {d: 'yyyy-mm-dd'}).
function dgPayPlan(it, q, rate, today, appId) {
  var date = q.date || today, from = q.from || it.country, ops = [];
  var J = function (who, what, r, u, fr, id) { ops.push({ j: [date, who, what, r, u, fr, id] }); };
  var usd = Number(q.usd) || 0, rub = Number(q.rub) || 0;
  if (!rub && usd) rub = Math.round(usd * rate);
  if (!usd && rub && it.cur === 'USD') usd = Math.round(rub / rate * 100) / 100;
  if (!rub && !usd) throw new Error('Укажите сумму');
  var k = it.kind, m = it.meta || {};
  if (k === 'factory') {
    J('фабрика', m.monthly ? 'В счёт долга (оплата ' + m.monthName + ')' : (m.batch ? 'В счёт долга (партия ' + m.batch + ')' : 'В счёт старого долга'), rub, usd, from, appId);
  } else if (k === 'cargo') {
    // Один платёж за привоз (или несколько привозов одним курьером): в «Журнал оплат» — строка на каждую партию
    // (сумма привоза делится по оценке карго в $, то есть по весу), курьер до ФФ — отдельной строкой один раз.
    // «Расчёт денег» S видит оплату по ID партии. q.usdParts — суммы $ по каждому привозу, если их несколько.
    var list = m.batches && m.batches.length ? m.batches : [{ batch: m.batch, model: m.model, usd: it.usd }];
    var ships = m.shipments && m.shipments.length ? m.shipments : [{ batches: list, delivery: m.delivery, arrival: m.arrival || it.date }];
    var courier = q.courier == null || q.courier === '' ? 0 : (Number(q.courier) || 0);
    var parts = q.usdParts && q.usdParts.length === ships.length ? q.usdParts.map(function (x) { return Number(x) || 0; }) : null;
    var bu = [], split = function (total, arr) {
      var W = 0, acc = 0;
      arr.forEach(function (b) { W += Number(b.usd) || 0; });
      return arr.map(function (b, i) {
        var v = i === arr.length - 1 ? dgR2(total - acc) : dgR2(total * (W > 0 ? (Number(b.usd) || 0) / W : 1 / arr.length));
        acc += v; return v;
      });
    };
    if (parts) ships.forEach(function (sh, si) { bu = bu.concat(split(parts[si], sh.batches)); });
    else bu = split(usd, list);
    if (parts) { usd = dgR2(bu.reduce(function (x, y) { return x + y; }, 0)); if (!Number(q.rub)) rub = Math.round(usd * rate); }
    var n = list.length, accR = 0, models = list.map(function (b) { return b.model; }).join(', ');
    var whole = ships.length > 1 ? dgShips(ships.length) + ' одним курьером' : dgModels(n);
    list.forEach(function (b, i) {
      var r = i === n - 1 ? Math.round(rub - accR) : Math.round(usd > 0 ? rub * bu[i] / usd : rub / n);
      accR += r;
      J('карго', (b.delivery || m.delivery) + ' ' + b.batch + ': ' + b.model + (b.pcs ? ' ' + b.pcs + ' шт' : '') +
        (n > 1 ? ' (часть общего платежа ' + dgR2(usd) + ' $ за ' + whole + ': ' + models + ')' : '') + ', из приложения',
        r, bu[i] || '', from, appId);
    });
    if (courier > 0) J('карго', 'Курьер до фулфилмента, привоз ' + ships.map(function (sh) {
      return (ships.length > 1 ? String(sh.delivery || '').toLowerCase() + ' ' : '') + dgRuDate(sh.arrival || it.date);
    }).join(' и ') + ' (' + models + ')', courier, '', 'RU', appId);
    rub += courier;
  } else if (k === 'ff' && m.ffRow) {
    ops.push({ ffAdd: { row: m.ffRow, add: rub, what: m.what } });
    J('фулфилмент', m.what, rub, '', from, appId);
  } else if (k === 'ff') {
    // Оценка: счёта в «Счетах ФФ» ещё нет. Партии одного привоза — один счёт (строка с ID всех партий,
    // тогда «Расчёт денег» P обнуляется у каждой). Остаток счёта — к дате второй половины.
    var total = Number(q.invoice) || (m.total || rub);
    var bl = m.batches && m.batches.length ? m.batches : (m.batch ? [{ batch: m.batch, model: m.model }] : []);
    var what = !bl.length ? 'Сборка и отгрузка FBS, короба, хранение'
      : (bl.length === 1 ? 'Обработка партии ' + bl[0].batch + ' (' + bl[0].model + ')'
        : 'Обработка партий ' + bl.map(function (b) { return b.batch; }).join(', ') + ' (' +
          bl.map(function (b) { return b.model; }).join(', ') + ')');
    var due = rub < total - 0.5 && m.date2 ? m.date2 : date;
    var parts = bl.length > 1 ? '. Оценка по партиям: ' + bl.map(function (b) { return b.batch + ' ' + b.rub + ' ₽'; }).join(', ') : '';
    ops.push({ append: { sheet: 'Счета ФФ', values: [{ d: date }, what, m.from ? { d: m.from } : '', m.to ? { d: m.to } : '', total,
      { d: due }, rub, '', 'Из приложения «Деньги» [' + appId + ']' + parts], skip: 8 }, marker: appId });
    J('фулфилмент', what, rub, '', from, appId);
  } else if (k === 'salary') {
    J('зарплата', (m.person === 'amina' ? 'Зарплата Амины' : 'Зарплата владельца') + ' за ' + m.monthName +
      ' (выплата ' + m.payMonth + ', ' + usd + ' $)', rub, usd, from, appId);
  } else if (k === 'claude') {
    J('прочее', 'Подписка Claude за ' + it.sub, rub, usd, from, appId);
  } else if (k === 'debt') {
    J('личный долг', 'Долг за обучение, платёж ' + it.sub, rub, '', from, appId);
  } else if (k === 'transfer') {
    J('перевод в Турцию', 'Перевод через «Золотую Корону»', rub, usd, 'RU', appId);
  } else if (k === 'manual') {
    J('прочее', it.title, rub, usd, from, it.id + '|' + appId.split('|')[1]);
    appId = it.id + '|' + appId.split('|')[1];
  } else throw new Error('Эту строку отмечать не нужно');
  return { ops: ops, appId: appId, date: date, rub: rub, usd: usd, from: from, msg: 'Отмечено: ' + it.title };
}


// ───────── «Товар» ─────────
// Второе приложение того же бота (goods.html, расчёт — goods.js). Подключается здесь, чтобы не трогать скрипт таблицы:
// запрос act = goods уходит в goods.js, раз в час после уведомлений «Денег» обновляются лист и уведомления «Товара».
// Ошибка в «Товаре» на «Деньги» не влияет.
function dgGoodsLoad_() {
  if (typeof tvState_ === 'function') return;
  var cache = CacheService.getScriptCache(), code = null;
  try { code = cache.get('tv_code'); } catch (e) { code = null; }
  if (!code) {
    var r = UrlFetchApp.fetch('https://nekobabywb.github.io/dengi/goods.js?v=' + Math.floor(Date.now() / 300000), { muteHttpExceptions: true });
    if (r.getResponseCode() !== 200 || r.getContentText().indexOf('function tvBuild') < 0) throw new Error('Расчёт товара не загрузился с GitHub (' + r.getResponseCode() + ')');
    code = r.getContentText();
    try { cache.put('tv_code', code, 300); } catch (e) {}
  }
  dgApplyCode_(code);
}
if (typeof SpreadsheetApp !== 'undefined' && typeof dgHandle_ === 'function' && !dgHandle_.goods) (function (handle0, notify0) {
  dgHandle_ = function (q, who) {
    if (String(q.act || '') !== 'goods') return handle0(q, who);
    dgGoodsLoad_();
    return { ok: true, state: tvState_(false) };
  };
  dgHandle_.goods = true;
  if (typeof notify0 !== 'function') return;
  dgNotify_ = function (st, props) {
    try { notify0(st, props); } finally {
      try { dgGoodsLoad_(); tvHourly_(props); props.deleteProperty('tv_err'); }
      catch (e) { try { props.setProperty('tv_err', new Date().toISOString() + ' ' + String(e && e.message || e).slice(0, 200)); } catch (e2) {} }
    }
  };
})(dgHandle_, typeof dgNotify_ === 'function' ? dgNotify_ : null);

if (typeof module !== 'undefined') module.exports = { dgBuild: dgBuild, dgPayPlan: dgPayPlan, dgNum: dgNum, dgIso: dgIso, dgAdd: dgAdd };
