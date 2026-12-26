/** node --test: the comparison engine on made-up people. No file or name here belongs to a real person. */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import ExcelJS from 'exceljs';
import { clean, dateKey, genderKey, hasValidCheckDigit, idKey, keyOf, nationalityKey, numberKey, phoneKey, plain } from './text.js';
import { nameFeatures, nameLogit, nameTokens, sigmoid, wordLikeness } from './names.js';
import { buildTable, findHeader, stackTables } from './table.js';
import { candidatesFor, findDuplicates, matchTables, suggestKey } from './match.js';
import { compareValues, suggestPairs } from './compare.js';
import { editedTable, emptySide, filterable, finalTable, rawTable, replaceIn, unifyColumn } from './side.js';
import { accept, carryOver, checkComplete, choose, differences, finalValue, link, openDifferences, runComparison, separate, tally } from './session.js';
import { buildSheets, methodOf, writeWorkbook } from './exportFile.js';
import { readWorkbook } from './read.js';
import { nameParts, peopleGaps, suggestUpdates, systemTable, toRequests } from './system.js';

/** A number that passes the national ID check digit. */
const id = (n) => {
  const base = `1${String(n).padStart(8, '0')}`;
  for (let d = 0; d < 10; d++) if (hasValidCheckDigit(base + d)) return base + d;
  throw new Error('no digit');
};
const table = (header, ...rows) => buildTable([header, ...rows]);
const HEAD = ['الاسم', 'رقم الهوية', 'رقم الجوال', 'الجنسية', 'الراتب الأساسي'];

test('the same value written differently is equal', () => {
  assert.equal(plain('  أَحْمَد  الـــعُتيبي '), plain('احمد العتيبي'));
  assert.equal(plain('فاطمة الأحمدى'), plain('فاطمه الاحمدي'));
  assert.equal(plain('ﻣﺤﻤﺪ'), 'محمد', 'presentation forms from a PDF');
  assert.equal(idKey('١٠٢٣٤٥٦٧٨٩'), '1023456789');
  for (const p of ['0501234567', '501234567', '+966 50 123 4567', '00966501234567', '966501234567', '٠٥٠١٢٣٤٥٦٧', '9660501234567']) assert.equal(phoneKey(p), '0501234567', p);
  assert.equal(phoneKey('0138881234'), '0138881234');
  assert.equal(numberKey('٤٬٥٠٠٫٥٠ ريال'), 4500.5);
  assert.equal(numberKey('SR 1,200'), 1200);
  assert.equal(numberKey('غير محدد'), null);
  assert.equal(nationalityKey('سعودي'), nationalityKey('المملكة العربية السعودية'));
  assert.equal(nationalityKey('السعودية '), nationalityKey('Saudi'));
  assert.notEqual(nationalityKey('مصري'), nationalityKey('سوداني'));
  assert.equal(genderKey('أنثى'), 'female');
  assert.equal(clean('a\u200f b\u00a0 c'), 'a b c');
  assert.equal(keyOf('number', '0'), '0');
  assert.equal(keyOf('text', ' - '), '');
});

test('dates in every form, Hijri included', () => {
  for (const d of ['2026-03-05', '05/03/2026', '5-3-2026', '2026/3/5', '05/03/26', '2026-03-05T00:00:00', '5 Mar 2026']) assert.equal(dateKey(d)?.iso, '2026-03-05', d);
  assert.equal(dateKey('03/25/2026').iso, '2026-03-25', 'month first only when the day cannot be a month');
  assert.equal(dateKey('01/01/1448 هـ').hijri, true);
  assert.equal(compareValues('date', '1/1/1448', dateKey('1/1/1448').iso), 'same');
  assert.equal(dateKey('45/13/2026'), null);
  assert.equal(dateKey('12345'), null);
});

test('Arabic names: joined words, articles, linking words', () => {
  assert.deepEqual(nameTokens('عبد الله بن محمد آل سعد'), nameTokens('عبدالله محمد السعد'));
  assert.deepEqual(nameTokens('نور الدين ابو بكر علي'), ['نورالدين', 'ابوبكر', 'علي']);
  assert.ok(wordLikeness('هيفاء'.replace('ء', ''), 'هيفا') === 1);
  assert.ok(wordLikeness('العنزي', 'العنزى'.replace('ى', 'ي')) === 1);
  const p = (a, b) => sigmoid(nameLogit(nameFeatures(nameTokens(a), nameTokens(b))));
  assert.ok(p('سارة محمد خالد الشهري', 'ساره محمد الشهري') > 0.5, 'a missing middle name');
  assert.ok(p('ضافر علي سعيد القحطاني', 'ظافر علي سعيد القحطاني') > 0.7, 'ض for ظ');
  assert.ok(p('سارة محمد خالد الشهري', 'عمر يوسف ناصر الدوسري') < 0.01);
  assert.equal(nameFeatures(nameTokens('محمد أحمد علي'), nameTokens('Mohammed Ahmed Ali')).cross, true);
  assert.ok(nameFeatures(nameTokens('محمد أحمد علي'), nameTokens('Mohammed Ahmed Ali')).covered > 0.8);
});

test('a messy sheet: title rows, merged titles, empty rows, repeated header, totals', () => {
  const matrix = [
    ['', '', 'مؤسسة تجريبية', '', ''], ['رقم الاشتراك', '512345678', '', '', ''], [],
    ['اسم المشترك', 'رقم الهوية', 'الجنسية', '', 'الأجر الأساسي'],
    ['سعد ناصر علي', id(1), '', 'السعودية ', '4000'], ['', '', '', '', ' '],
    ['منى خالد عمر', id(2), 'مصر', '', '3500'],
    ['اسم المشترك', 'رقم الهوية', 'الجنسية', '', 'الأجر الأساسي'],
    ['ريم فهد سالم', id(3), '', 'الأردن', '3000'], ['الإجمالي', '', '', '', '10500'],
  ];
  assert.equal(findHeader(matrix), 3);
  const t = buildTable(matrix, { merges: [{ r1: 3, c1: 2, r2: 3, c2: 3 }] });
  assert.deepEqual(t.columns.map((c) => c.type), ['name', 'id', 'nationality', 'number']);
  assert.deepEqual(t.rows.map((r) => r.v.c2), ['السعودية', 'مصر', 'الأردن'], 'the value may sit under any of the merged columns');
  assert.equal(t.info.repeated, 1);
  assert.equal(t.info.totals, 1);
  assert.equal(buildTable([['سعد ناصر علي', id(1)], ['منى خالد عمر', id(2)]]).info.header, -1, 'no titles at all');
});

test('types come from the content when the title misleads', () => {
  const rows = Array.from({ length: 8 }, (_, i) => [`${100 + i}`, id(i), `05${10000000 + i}`]);
  const t = table(['Employee ID', 'الرقم', 'ملاحظة'], ...rows);
  assert.deepEqual(t.columns.map((c) => c.role), [null, 'id', 'phone'], 'a staff number is not a national ID');
});

test('stacking files keeps one column per meaning and names the source', () => {
  const one = table(['الاسم', 'رقم الهوية'], ['سعد ناصر علي', id(1)]);
  const two = table(['رقم الهوية', 'اسم الموظف', 'الفرع'], [id(2), 'منى خالد عمر', 'الشمال']);
  const t = stackTables([{ name: 'أ', table: one }, { name: 'ب', table: two }]);
  assert.deepEqual(t.columns.map((c) => c.label), ['الاسم', 'رقم الهوية', 'الفرع', 'الملف المصدر']);
  assert.equal(t.rows.length, 2);
  assert.equal(t.rows[1].v[t.columns[1].key], id(2));
  assert.equal(t.rows[1].v.source, 'ب');
  assert.equal(new Set(t.rows.map((r) => r.id)).size, 2);
});

test('matching: ID, wrong number, typing mistakes, name only, strangers', () => {
  const a = table(HEAD,
    ['سعد ناصر علي الشهري', id(1), '0500000001', 'سعودي', '4000'],
    ['منى خالد عمر الحربي', id(2), '0500000002', 'سعودي', '4000'],
    ['ريم فهد سالم المطيري', id(3), '0500000003', 'سعودي', '4000'],
    ['يوسف ادم حسن بخيت', id(4), '', 'سوداني', '4000'],
    ['نايف بدر سعيد العمري', id(5), '', 'سعودي', '4000'],
    ['هدى ماجد فواز البلوي', id(6), '', 'سعودي', '4000']);
  const typo = `${id(3).slice(0, 5)}${(Number(id(3)[5]) + 3) % 10}${id(3).slice(6)}`;
  const b = table(HEAD,
    ['سعد بن ناصر علي الشهرى', id(1), '966500000001', 'السعودية', '4,000.00'],
    ['عادل صالح مبارك الزهراني', id(2), '0500000009', 'السعودية', '4000'],
    ['ريم فهد سالم المطيري', typo, '0500000003', 'السعودية', '4000'],
    ['هدى ماجد فواز البلوي', '', '', 'السعودية', '4500'],
    ['نايف بدر سعيد العمري', id(77), '', 'السعودية', '4000']);
  const pairs = suggestPairs(a, b);
  assert.equal(pairs.length, 5);
  const r = matchTables(a, b, suggestKey(a, b, pairs));
  const of = (name) => r.pairs.find((p) => p.a.v.c0.startsWith(name));
  assert.equal(of('سعد').kind, 'matched');
  assert.equal(of('منى').kind, 'review', 'same number, another person: never accepted by itself');
  assert.equal(of('ريم').how, 'near-id');
  assert.match(of('ريم').reasons.join(' '), /الخطأ في الملف الثاني/);
  assert.equal(of('هدى').kind, 'review', 'a name without a number needs a yes');
  assert.equal(of('نايف'), undefined, 'the same name with a really different ID is another person');
  assert.deepEqual(r.onlyA.map((x) => x.v.c0.split(' ')[0]).sort(), ['نايف', 'يوسف']);
  assert.equal(r.onlyB.length, 1);
  const near = candidatesFor(a.rows[4], a, b.rows, b);
  assert.ok(near[0].row.v.c0.startsWith('نايف'));
});

test('names alone: a unique full name matches, a repeated or short one asks', () => {
  const a = table(['الاسم', 'الفرع'], ['سعد ناصر علي الشهري', 'أ'], ['منى خالد عمر الحربي', 'ب'], ['علي محمد', 'ج'], ['خلود سامي ناجي العتيبي', 'د']);
  const b = table(['اسم الموظف', 'القسم'], ['سعد ناصر علي الشهري', '1'], ['مني خالد عمر الحربي', '2'], ['منى خالد عمر الحربي', '3'], ['علي محمد', '4'], ['خلود سامي ناجي العتيبى', '5']);
  const r = matchTables(a, b, suggestKey(a, b, suggestPairs(a, b)));
  assert.deepEqual(r.pairs.map((p) => p.kind), ['matched', 'review', 'review', 'matched']);
});

test('things that are not people match by the column with shared unique values', () => {
  const a = table(['الترخيص', 'المنشأة', 'المدينة'], ...Array.from({ length: 12 }, (_, i) => [`${7000 + i}`, `منشأة ${i}`, 'الرياض']));
  const b = table(['رقم الترخيص', 'المدينة'], ...Array.from({ length: 9 }, (_, i) => [`${7003 + i}`, 'الرياض']));
  const key = suggestKey(a, b, [{ a: 'c0', b: 'c0' }, { a: 'c2', b: 'c1' }]);
  assert.deepEqual(key, { kind: 'column', a: 'c0', b: 'c0' });
  const r = matchTables(a, b, key);
  assert.equal(r.pairs.filter((p) => p.kind === 'matched').length, 9);
  assert.equal(r.onlyA.length, 3);
});

test('comparing values: spelling is not a difference, a real change is', () => {
  assert.equal(compareValues('number', '4000', '4,000.00'), 'same');
  assert.equal(compareValues('phone', '0501234567', '966501234567'), 'same');
  assert.equal(compareValues('name', 'فاطمة علي حسن', 'فاطمه على حسن'), 'same');
  assert.equal(compareValues('name', 'فاطمة علي حسن المالكي', 'فاطمة علي المالكي'), 'near');
  assert.equal(compareValues('name', 'فاطمة علي حسن', 'نورة سعد فهد'), 'diff');
  assert.equal(compareValues('text', 'المحاسب', 'محاسب'), 'same');
  assert.equal(compareValues('text', '', 'محاسب'), 'emptyA');
  assert.equal(compareValues('text', '-', ''), 'none');
});

const twoContracts = () => table(['الاسم', 'رقم الهوية', 'تاريخ العقد', 'حالة العقد'],
  ['سعد ناصر علي', id(1), '2023-01-01', 'منتهي'], ['سعد ناصر علي', id(1), '2026-01-01', 'ساري'], ['منى خالد عمر', id(2), '2025-01-01', 'ملغي'], ['ريم فهد سالم', id(3), '2025-05-01', 'ساري']);

test('preparing a file: filter, keep the latest, edit, remove, replace, unify', () => {
  const side = { ...emptySide(), sources: [{ id: 's', name: 'عقود', table: twoContracts() }] };
  const raw = rawTable(side);
  assert.ok(filterable(editedTable(side, raw)).some((c) => c.label === 'حالة العقد'));
  side.dedupe = { keyColumn: 'c1', keep: 'latest', dateColumn: 'c2' };
  let t = finalTable(side, editedTable(side, raw));
  assert.equal(t.rows.length, 3);
  assert.equal(t.rows.find((r) => r.v.c1 === id(1)).v.c3, 'ساري');
  assert.equal(t.duplicates[0].others.length, 1);
  side.filters = { c3: ['ساري'] };
  side.edits = { r5: { c0: 'ريم فهد سالم الحربي' } };
  side.removed = { r3: true };
  side.columns = { c2: { hidden: true }, c0: { label: 'اسم الموظف' } };
  t = finalTable(side, editedTable(side, raw));
  assert.deepEqual(t.rows.map((r) => r.v.c0), ['ريم فهد سالم الحربي']);
  assert.deepEqual(t.columns.map((c) => c.label), ['اسم الموظف', 'رقم الهوية', 'حالة العقد']);
  assert.equal(raw.rows.length, 4, 'the file itself is untouched');

  const words = table(['المدينة', 'ملاحظة'], ['الرياض', 'مدينه الرياض'], ['جده', 'جدة القديمة']);
  assert.deepEqual(replaceIn(words.rows, ['c0'], 'جدة', 'محافظة جدة', { whole: true }), { r3: { c0: 'محافظة جدة' } });
  assert.deepEqual(replaceIn(words.rows, ['c1'], 'جده', 'مكة', {}), { r3: { c1: 'مكة القديمة' } });
  assert.deepEqual(replaceIn(words.rows, ['c0'], '', 'x'), {});
  const phones = table(['الاسم', 'الجوال'], ['سعد ناصر', '966501234567'], ['منى خالد', '0501234568']);
  assert.deepEqual(unifyColumn(phones.rows, phones.columns[1]), { r2: { c1: '0501234567' } });
});

const people = () => {
  const a = table(HEAD, ['سعد ناصر علي الشهري', id(1), '0500000001', 'سعودي', '4000'], ['منى خالد عمر الحربي', id(2), '', 'سعودي', '4000'], ['ريم فهد سالم المطيري', id(3), '0500000003', 'سعودي', '4000']);
  const b = table(HEAD, ['سعد ناصر علي الشهري', id(1), '0500000001', 'سعودي', '4500'], ['منى خالد عمر الحربي', id(2), '0500000002', 'سعودي', '4000'], ['ريم فهد سالم المطيرى', '', '', 'سعودي', '4000'], ['زيد عمر حمد السبيعي', id(9), '', 'سعودي', '1']);
  const pairs = suggestPairs(a, b);
  return { a, b, pairs, key: suggestKey(a, b, pairs) };
};

test('working through the results: accept, separate, link, choose, carry over', () => {
  const { a, b, pairs, key } = people();
  const run = runComparison(a, b, pairs, key);
  assert.deepEqual(tally(run.items), { matched: 2, different: 2, open: 2, review: 1, onlyA: 0, onlyB: 1 });
  const review = run.items.find((i) => i.status === 'review');
  const yes = accept(run.items, [review.id]);
  assert.equal(tally(yes).matched, 3);
  const no = separate(run.items, [review.id]);
  assert.deepEqual([tally(no).onlyA, tally(no).onlyB], [1, 2]);
  const again = link(no, no.find((i) => i.status === 'onlyA').id, no.find((i) => i.status === 'onlyB' && i.b.v.c0.startsWith('ريم')).id, pairs, run.types);
  assert.equal(tally(again).matched, 3);
  assert.equal(link(no, 'a:nothing', 'b:nothing', pairs, run.types), no);

  const saad = run.items.find((i) => i.a?.v.c0.startsWith('سعد'));
  const [salary] = differences(saad);
  assert.equal(finalValue(saad, pairs[salary], salary, 'a'), '4000');
  let items = choose(run.items, [saad.id], salary, { side: 'b' });
  assert.equal(finalValue(items.find((i) => i.id === saad.id), pairs[salary], salary, 'a'), '4500');
  assert.equal(openDifferences(items.find((i) => i.id === saad.id)).length, 0);
  items = choose(items, [saad.id], salary, { text: '4250' });
  const kept = carryOver(runComparison(a, b, pairs, key).items, accept(items, [review.id]), pairs, run.types);
  assert.equal(tally(kept).matched, 3, 'decisions survive a second run');
  assert.equal(finalValue(kept.find((i) => i.id === saad.id), pairs[salary], salary), '4250');
});

test('the exported file opens again with the right rows, IDs as text and no lost digits', async () => {
  const { a, b, pairs, key } = people();
  const { items, types } = runComparison(a, b, pairs, key);
  const ctx = { a, b, pairs, types, names: { a: 'الموارد', b: 'التأمينات' } };
  const open = async (options) => {
    const buffer = await writeWorkbook(buildSheets(items, ctx, options), ExcelJS);
    return readWorkbook(buffer, XLSX);
  };
  const full = await open({ mode: 'full', separate: true });
  assert.deepEqual(full.map((s) => s.name), ['القائمة الكاملة', 'الاختلافات', 'يحتاج تأكيد', 'في الثاني فقط']);
  assert.equal(full[0].matrix.length, 5);
  assert.ok(full[0].matrix[0].includes('رقم الهوية (التأمينات)'));
  assert.ok(full[0].matrix[1].includes(id(1)));
  const merged = await open({ mode: 'merged', prefer: 'b', include: { matched: true, onlyA: true, onlyB: true } });
  const t = buildTable(merged[0].matrix);
  assert.equal(t.rows.length, 5, 'two confirmed, both rows of the unconfirmed pair, one only in b');
  assert.equal(t.rows[0].v[t.columns.find((c) => c.role === 'base_salary').key], '4500');
  assert.equal(t.rows[1].v[t.columns.find((c) => c.role === 'phone').key], '0500000002', 'an empty value is filled from the other file');
  assert.equal((await open({ mode: 'onlyB' }))[0].matrix.length, 2);
  assert.equal((await open({ mode: 'different' }))[0].matrix.length, 3);
});

test('corrections for the system: only with the same ID, risky ones are not ticked', () => {
  const record = (n, name, extra = {}) => ({ id: n, full_name: name, id_or_residency_number: id(n), phone_number: '0500000001', email: null, gender: 'male', nationality: 'السعودية', base_salary: 4000, status: 'active', ...extra });
  const records = [record(1, 'سعد ناصر علي الشهري', { phone_number: '05000001' }), record(2, 'بدر خالد عمر الحربي', { phone_number: null }), record(3, 'فهد سالم راشد المطيري'), record(4, 'عمر زيد حمد السبيعي')];
  const system = systemTable('employees', records, () => 'نشط');
  assert.ok(!system.columns.some((c) => c.key === 'email'), 'an empty column is left out');
  assert.equal(system.rows[0].v.gender, 'ذكر');
  const file = table(HEAD,
    ['سعد ناصر علي الشهري', id(1), '966501111111', 'سعودي', '4000'], ['بدر خالد عمر الحربي', id(2), '0502222222', 'سعودي', '4000'],
    ['فهد سالم راشد المطيري', id(3), '0503333333', 'سعودي', '4000'], ['عمر زيد حمد السبيعي', '', '0504444444', 'سعودي', '4000']);
  const pairs = suggestPairs(system, file);
  let { items } = runComparison(system, file, pairs, suggestKey(system, file, pairs));
  items = accept(items, items.map((i) => i.id));
  const found = suggestUpdates(items, { a: system, b: file, pairs, systemSide: 'a' });
  assert.deepEqual(found.map((f) => [f.employeeId, f.field, f.kind, f.value]), [
    [1, 'phone_number', 'repair', '0501111111'], [2, 'phone_number', 'fill', '0502222222'], [3, 'phone_number', 'change', '0503333333']]);
  const [body] = toRequests(found, new Map(records.map((r) => [r.id, r])));
  assert.deepEqual(body[1], { employee_id: 2, id_number: id(2), changes: { phone_number: { old: null, new: '0502222222' } } });
  assert.equal(toRequests(found, new Map(), 2).length, 2);
  const masked = systemTable('employees', records.map((r) => ({ ...r, phone_number: '•••••' })));
  assert.ok(!masked.columns.some((c) => c.key === 'phone_number'), 'hidden data never enters a comparison');
});

test('duplicates by name ignore the spelling', () => {
  const t = table(['الاسم'], ['أحمد علي'], ['احمد على'], ['سعد']);
  assert.equal(findDuplicates(t, { keyColumn: 'c0', keep: 'last' }).kept.length, 2);
});

test('empty and broken input never throws', () => {
  assert.equal(buildTable([]).rows.length, 0);
  assert.equal(buildTable([[], ['']]).rows.length, 0);
  assert.equal(rawTable(emptySide()).rows.length, 0);
  const none = { columns: [], rows: [] };
  assert.equal(suggestKey(none, none, []), null);
  assert.deepEqual(matchTables(none, none, null).pairs, []);
  assert.ok(findHeader([[1, 2, 3]]) === -1);
});

test('a brother or sister with the same number is asked about, never accepted', () => {
  const a = table(HEAD, ['ريان خالد سعد الحربي', id(1), '', 'سعودي', '1'], ['نور الهدى سعد علي الشمري', id(2), '', 'سعودي', '1'], ['عبدالرحمن علي سعد البلوي', id(3), '', 'سعودي', '1'], ['احمد فهد سالم المطيري', id(4), '', 'سعودي', '1'], ['حسن فهد سالم المطيري', id(5), '', 'سعودي', '1']);
  const b = table(HEAD, ['رهف خالد سعد الحربي', id(1), '', 'سعودي', '1'], ['نورالهدى سعد علي الشمري', id(2), '', 'سعودي', '1'], ['عبد الرحمان علي سعد البلوي', id(3), '', 'سعودي', '1'], ['محمد فهد سالم المطيري', id(4), '', 'سعودي', '1'], ['حسين فهد سالم المطيري', id(5), '', 'سعودي', '1']);
  const pairs = suggestPairs(a, b);
  const { items } = runComparison(a, b, pairs, suggestKey(a, b, pairs));
  assert.deepEqual(items.map((i) => i.status), ['review', 'matched', 'matched', 'review', 'review']);
  assert.equal(methodOf(items[0]), 'ask-id');
  assert.match(items[0].reasons.join(' '), /الاسم الأول مختلف/);
});

test('every row says how it was decided, and no row is lost', () => {
  const a = table(HEAD, ['سعد ناصر علي الشهري', id(1), '', 'سعودي', '1'], ['نايف بدر سعيد العمري', id(5), '', 'سعودي', '1'], ['يوسف ادم حسن بخيت', id(4), '', 'سوداني', '1'], ['ريم فهد سالم المطيري', '', '', 'سعودي', '1']);
  const b = table(HEAD, ['سعد ناصر علي الشهري', id(1), '', 'سعودي', '1'], ['نايف بدر سعيد العمري', id(77), '', 'سعودي', '1'], ['ريم فهد سالم المطيري', id(8), '', 'سعودي', '1']);
  const pairs = suggestPairs(a, b);
  const { items } = runComparison(a, b, pairs, suggestKey(a, b, pairs));
  const of = (name) => items.find((i) => (i.a || i.b).v.c0.startsWith(name));
  assert.equal(methodOf(of('سعد')), 'id');
  assert.equal(methodOf(of('ريم')), 'ask-name');
  assert.match(of('نايف').reasons[0], new RegExp(`برقم هوية مختلف \\(${id(77)}\\)`));
  assert.match(of('يوسف').reasons[0], /رقم الهوية غير موجود في الطرف الآخر، ولا يوجد اسم مشابه/);
  assert.ok(items.every((i) => i.reasons.length), 'nobody is left without a reason');
  assert.throws(() => checkComplete(items.slice(1), a.rows, b.rows), /lost rows/);
  assert.equal(methodOf(accept(items, [of('ريم').id]).find((i) => i.id === of('ريم').id)), 'manual');
});

test('the combined file: two exists columns; counts only when asked for', async () => {
  const { a, b, pairs, key } = people();
  const { items, types } = runComparison(a, b, pairs, key);
  const ctx = { a, b, pairs, types, names: { a: 'الموارد', b: 'التأمينات' } };
  const open = async (o) => readWorkbook(await writeWorkbook(buildSheets(items, ctx, { mode: 'merged', prefer: 'a', ...o }), ExcelJS), XLSX)[0].matrix;
  const plainFile = await open({});
  assert.deepEqual(plainFile[0].slice(0, 3), ['م', 'موجود في الموارد', 'موجود في التأمينات']);
  assert.deepEqual(plainFile.slice(1).map((r) => r.slice(1, 3).join('/')), ['موجود/موجود', 'موجود/موجود', 'موجود/يحتاج تأكيد', 'يحتاج تأكيد/موجود', 'غير موجود/موجود']);
  assert.ok(plainFile[1].some((x) => /4000 \(الموارد\) \/ 4500 \(التأمينات\)/.test(x)), 'both values of a difference are written');
  assert.ok(plainFile[1].includes('رقم الهوية'));
  assert.deepEqual((await open({ layout: [{ id: 'm:c1', on: true, label: 'الهوية' }, { id: 'm:c0', on: true }, ...['n', 'inA', 'inB', 'how', 'why', 'differs', 'm:c2', 'm:c3', 'm:c4'].map((id) => ({ id, on: false }))] }))[0], ['الهوية', 'الاسم'], 'only the chosen columns, in the chosen order');
  const counted = await open({ stats: true });
  assert.deepEqual(counted[0].slice(1, 3), ['موجود في الملفين', '2']);
  const again = buildTable(counted);
  assert.equal(again.rows.length, 5, 'the counts on top do not disturb reading the file again');
});

test('one file as it is, plus chosen columns and rows of the other', () => {
  const a = { ...table(['#', 'الاسم', 'رقم الهوية', 'القسم'], ['1', 'ريم فهد سالم المطيري', id(3), 'س'], ['2', 'سعد ناصر علي الشهري', id(1), 'ص'], ['3', 'يوسف ادم حسن بخيت', id(4), 'ع']), duplicates: [] };
  const b = table(['الاسم', 'رقم الهوية', 'القسم', 'الراتب'], ['سعد ناصر علي الشهري', id(1), 'x', '4000'], ['زيد عمر حمد السبيعي', id(9), 'y', '5000'], ['ريم فهد سالم المطيري', '', 'z', '6000']);
  const again = { id: 'r9', line: 9, v: { c0: '4', c1: 'سعد ناصر علي الشهري', c2: id(1), c3: 'مكرر' } };
  a.duplicates = [{ main: a.rows[1], others: [again] }];
  const pairs = suggestPairs(a, b);
  const { items, types } = runComparison(a, b, pairs, suggestKey(a, b, pairs));
  const ctx = { a, b, pairs, types, names: { a: 'الأصل', b: 'قوى' } };
  const layout = [{ id: 'b:c3', on: true }];
  const plain = buildSheets(items, ctx, { mode: 'plusB' })[0];
  assert.deepEqual(plain.header, ['#', 'الاسم', 'رقم الهوية', 'القسم', 'موجود في قوى'], 'untouched, nothing added unasked');
  assert.deepEqual(plain.rows.map((r) => r[0]), [1, 2, 3, 4], 'original order, the repeated person included');
  const own = plain.header.map((_, i) => plain.cols[i].id);
  const [one] = buildSheets(items, ctx, { mode: 'plusB', layout: [...own.map((x) => ({ id: x, on: true })), ...layout] });
  assert.equal(one.header.at(-1), 'الراتب');
  assert.deepEqual(one.rows.map((r) => r.at(-1)), ['', 4000, '', 4000], 'nothing is copied from somebody unconfirmed');
  assert.deepEqual(one.rows.map((r) => r[4]), ['يحتاج تأكيد', 'موجود', 'غير موجود', 'موجود']);
  const [more] = buildSheets(items, ctx, { mode: 'plusB', addRows: true });
  assert.equal(more.rows.length, 6);
  assert.deepEqual(more.rows.at(-1).slice(1), ['زيد عمر حمد السبيعي', id(9), 'y', 'غير موجود', 'موجود'].map((x) => x), 'a new person fills the columns the files share');
  const sheets = buildSheets(items, ctx, { mode: 'plusB', split: 'inB' });
  assert.deepEqual(sheets.map((s) => [s.name, s.rows.length]), [['يحتاج تأكيد', 1], ['موجود', 2], ['غير موجود', 1]]);
});

test('a filter saved in Excel is followed, and can be switched off', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('x');
  [['الاسم', 'رقم الهوية', 'الحالة'], ['سعد ناصر علي', id(1), 'ساري'], ['منى خالد عمر', id(2), 'منتهي'], ['ريم فهد سالم', id(3), 'ساري']].forEach((r) => ws.addRow(r));
  ws.autoFilter = 'A1:C4';
  ws.getRow(3).hidden = true;
  const sheets = readWorkbook(await wb.xlsx.writeBuffer(), XLSX);
  assert.deepEqual(sheets[0].hiddenRows, [2]);
  const source = { id: 'f', name: 'x', sheets, sheet: 0 };
  const seen = rawTable({ sources: [source] });
  assert.deepEqual([seen.rows.length, seen.info.hidden], [2, 1]);
  assert.equal(rawTable({ sources: [{ ...source, allRows: true }] }).rows.length, 3);
  assert.equal(rawTable({ sources: [source, { ...source, id: 'g' }] }).info.hidden, 2);
});

test('official file: mistyped ID numbers, full names and Hijri rounding are told apart', () => {
  const wrong = `${id(1).slice(0, 5)}${(Number(id(1)[5]) + 1) % 10}${id(1).slice(6)}`;
  const record = (n, name, number, extra) => ({ id: n, full_name: name, id_or_residency_number: number, status: 'active', branch_name: 'الرئيسي', date_of_birth_gregorian: '1990-05-10', work_start_date_gregorian: '2024-01-01', ...extra });
  const system = systemTable('employees', [record(1, 'سعد ناصر علي الشهري', wrong), record(2, 'بدر خالد عمر الحربى', id(2), { date_of_birth_gregorian: '1990-05-09' }), record(3, 'فاطمه سالم راشد المطير', id(3), { date_of_birth_gregorian: '1991-01-01' }), record(4, 'عمر زيد حمد السبيعي', id(4))]);
  const file = table(['الاسم', 'رقم الهوية', 'تاريخ الميلاد'], ['سعد ناصر علي الشهري', id(1), '1990-05-10'], ['بدر خالد عمر الحربي', id(2), '1990-05-10'], ['فاطمة سالم راشد المطيري', id(3), '1991-07-01'], ['هدى ماجد فواز البلوي', id(8), '1995-01-01'], ['علي حسن سعد القرني', id(9), '1995-01-01']);
  const pairs = suggestPairs(system, file);
  const { items } = runComparison(system, file, pairs, suggestKey(system, file, pairs));
  const at = { a: system, b: file, pairs, systemSide: 'a' };
  const kinds = (o) => suggestUpdates(items, { ...at, ...o }).map((f) => [f.employeeId, f.field, f.kind, f.value]);
  assert.deepEqual(kinds({ identity: true }), [[1, 'id_or_residency_number', 'number', id(1)], [2, 'date_of_birth_gregorian', 'shift', '1990-05-10'], [3, 'full_name', 'change', 'فاطمة سالم راشد المطيري'], [3, 'date_of_birth_gregorian', 'change', '1991-07-01']]);
  assert.equal(kinds({}).some((k) => k[1] === 'id_or_residency_number'), false, 'only head office corrects ID numbers');
  const gaps = peopleGaps(items, { ...at, archived: new Map([[id(8), 'استقالة']]), solved: new Set([1]) });
  assert.deepEqual(gaps.missing.map((m) => [m.id, m.state]), [[id(8), 'استقالة'], [id(9), '']]);
  assert.deepEqual([gaps.absent.map((m) => m.name), gaps.check.length], [['عمر زيد حمد السبيعي'], 0]);
  assert.deepEqual(nameParts('عبد الله محمد عبد الرحمن آل سعد الغامدي'), ['عبد الله', 'محمد', 'عبد الرحمن', 'آل سعد الغامدي']);
});
