/**
 * How likely two written names are the same person. A small logistic model: a handful of similarity measures
 * weighted by numbers learned from real pairs (the same ID number in different systems). No personal data is stored here.
 */
import { plain } from './text.js';

const LINKS = new Set(['بن', 'ابن', 'بنت', 'ابنه', 'bin', 'ibn', 'bint']);
const FIRST_HALF = new Set(['عبد', 'ابو', 'ام', 'ال', 'abd', 'abu', 'al', 'el', 'abdul']);
const SECOND_HALF = new Set(['الله', 'الدين', 'الرحمن', 'allah', 'uddin', 'eldin', 'aldin']);

/** "عبد الله بن محمد آل سعد" -> ["عبدالله", "محمد", "سعد"] */
export function nameTokens(value) {
  const words = plain(value).split(' ').filter((w) => w && !/^\d+$/.test(w));
  const out = [];
  for (let i = 0; i < words.length; i++) {
    let w = words[i];
    if (LINKS.has(w) && out.length) continue;
    while (FIRST_HALF.has(w) && i + 1 < words.length) { i += 1; w += words[i]; if (!FIRST_HALF.has(words[i])) break; }
    if (SECOND_HALF.has(w) && out.length) { out[out.length - 1] += w; continue; }
    out.push(w);
  }
  return out.map((w) => (w.length > 4 && w.startsWith('ال') ? w.slice(2) : w)).filter((w) => w.length > 1 || out.length === 1);
}

// Common first names. A typing mistake hardly ever turns one of them into another (أحمد / محمد, حسن / حسين), so two
// different ones are two people, however alike they look.
const COMMON = new Set(`محمد احمد محمود حمد حمود حامد حماد حميد عبدالله عبدالرحمن عبدالعزيز عبدالاله عبدالملك عبدالكريم عبدالمجيد عبدالحميد
 عبدالرحيم عبدالسلام عبدالهادي عبدالمحسن عبدالوهاب عبداللطيف سعد سعيد سعود مسعود اسعد مساعد سعاد سعيده خالد خلود خليل خلف خلفان علي عليا علياء
 عمر عمار عمرو عامر معمر حسن حسين حسان حسناء محسن احسان فهد فهيد فهده فيصل فواز فوزيه فوزي فايز فايزه سلطان سلمان سالم سليمان سليم سلمى سلوى سلوان
 سالمه سلام ناصر نصار نصر منصور نوره نور نورا نوف نواف نايف نايفه نوال نجلاء نجود ناديه نادر ندى بندر بدر بدريه بدور تركي ماجد مجد امجد ماجده صالح صالحه
 صلاح مصلح ابراهيم اسماعيل اسحاق يوسف يونس ياسر ياسين يحيى يزيد زيد زياد زايد زينب زين راشد رشيد رشا رائد رياض ريان رهف ريم ريما رنا رانيا رغد رحاب
 رزان روان راكان وليد خليفه مشعل مشاري مشاعل متعب مبارك بركه طلال طارق طلحه عادل عدنان عثمان عوض عواد عايض عايشه عائشه عبير عهود هند هدى هادي هاني هيا
 هيفاء هنوف هاجر هشام هاشم فاطمه مريم مرام منى منال مها مي مهند ماهر منيره مروان مروه مشهور ساره سمر سميره سمير سامي ساميه سمو سحر سهام سهى امل
 امال اماني امينه امين ايمان ايمن انس اسامه اسماء اميره امير اريج افنان الاء لينا لمى لطيفه ليلى لجين ليان جواهر جميله جمال جابر جاسر جمانه غاده غدير
 غازي غانم شهد شيماء شريفه شيخه ضاري ضيف عبدالرزاق تهاني حصه حنان حنين حليمه خديجه دلال دانه دانا دينا وفاء وجدان وسام وسيم ياسمين بشاير بشرى باسم بسام بسمه
 تغريد كريم كريمه كمال لؤي معاذ مازن مالك مصطفى موسى موضي هناء هيله`.split(/\s+/).flatMap((w) => nameTokens(w)));
/** Both are common first names, and not the same one. */
export const twoFirstNames = (a, b) => a !== b && COMMON.has(a) && COMMON.has(b);

const isLatin = (tokens) => tokens.length > 0 && /[a-z]/.test(tokens.join(''));

// Letters people swap when typing or hearing a name: a cheap edit
const TWINS = new Set(['ضظ', 'ظض', 'ذد', 'دذ', 'ذز', 'زذ', 'ثس', 'سث', 'ثت', 'تث', 'صس', 'سص', 'طت', 'تط', 'هح', 'حه', 'قغ', 'غق', 'جق', 'قج', 'كق', 'قك', 'هت', 'ته', 'يا', 'اي', 'وا', 'او', 'اه', 'ها',
  'ck', 'kc', 'kq', 'qk', 'ei', 'ie', 'eo', 'ou', 'uo', 'oe', 'sz', 'zs', 'yi', 'iy', 'ae', 'ea', 'ao', 'oa', 'ey', 'ye']);
const SOFT = /[اوييهaeiouyh]/;

/** 0..1, edit distance where look-alike letters and long vowels count half. */
export function wordLikeness(a, b) {
  if (a === b) return 1;
  if (!a || !b) return 0;
  const n = a.length; const m = b.length;
  if (Math.abs(n - m) > 3) return 0;
  let before = null;
  let prev = [0];
  for (let j = 1; j <= m; j++) prev[j] = prev[j - 1] + (SOFT.test(b[j - 1]) ? 0.5 : 1);
  for (let i = 1; i <= n; i++) {
    const drop = SOFT.test(a[i - 1]) ? 0.5 : 1;
    const row = [prev[0] + drop];
    for (let j = 1; j <= m; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : TWINS.has(a[i - 1] + b[j - 1]) ? 0.5 : 1;
      let best = Math.min(prev[j - 1] + same, prev[j] + drop, row[j - 1] + (SOFT.test(b[j - 1]) ? 0.5 : 1));
      if (before && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, before[j - 2] + 0.5);
      row[j] = best;
    }
    before = prev;
    prev = row;
  }
  return Math.max(0, 1 - prev[m] / Math.max(n, m));
}

// Arabic and Latin spellings of one name meet in their consonants: محمد / Mohammed -> mhmd
const AR_SOUND = { ب: 'b', ت: 't', ث: 's', ج: 'j', ح: 'h', خ: 'k', د: 'd', ذ: 'd', ر: 'r', ز: 'z', س: 's', ش: 's', ص: 's', ض: 'd', ط: 't', ظ: 'z', غ: 'g', ف: 'f', ق: 'k', ك: 'k', ل: 'l', م: 'm', ن: 'n', ه: 'h' };
function sound(token) {
  const s = /[a-z]/.test(token)
    ? token.replace(/kh/g, 'k').replace(/sh|th/g, 's').replace(/gh/g, 'g').replace(/ph/g, 'f').replace(/dh/g, 'd').replace(/ch/g, 's')
      .replace(/[qc]/g, 'k').replace(/p/g, 'b').replace(/v/g, 'f').replace(/x/g, 'ks').replace(/g/g, 'j').replace(/[aeiouwy']/g, '')
    : [...token].map((c) => AR_SOUND[c] || '').join('').replace(/g/g, 'j');
  return s.replace(/(.)\1+/g, '$1').replace(/h$/, '') || token[0];
}

function align(a, b, like) {
  // Best partner for each word of the shorter name, keeping the word order
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  const score = Array.from({ length: s.length + 1 }, () => new Float64Array(l.length + 1));
  const sim = s.map((x) => l.map((y) => like(x, y)));
  for (let i = 1; i <= s.length; i++) {
    for (let j = 1; j <= l.length; j++) {
      score[i][j] = Math.max(score[i - 1][j], score[i][j - 1], score[i - 1][j - 1] + sim[i - 1][j - 1]);
    }
  }
  const pairs = [];
  let i = s.length; let j = l.length;
  while (i && j) {
    if (score[i][j] === score[i - 1][j]) i -= 1;
    else if (score[i][j] === score[i][j - 1]) j -= 1;
    else { pairs.push([i - 1, j - 1, sim[i - 1][j - 1]]); i -= 1; j -= 1; }
  }
  return { total: score[s.length][l.length], pairs, short: s, long: l };
}

/** Measures for the model. `weight(token)` is higher for a rare word (a shared rare family name says more). */
export function nameFeatures(a, b, weight = () => 1) {
  const cross = isLatin(a) !== isLatin(b);
  const [x, y] = cross ? [a.map(sound), b.map(sound)] : [a, b];
  const { total, pairs, short } = align(x, y, wordLikeness);
  const original = short === x ? a : b;
  let shared = 0; let all = 0;
  const partner = new Map(pairs.map(([i, , s]) => [i, s]));
  original.forEach((token, i) => { const w = weight(token); all += w; const s = partner.get(i) || 0; shared += w * (s > 0.7 ? s : 0); });
  const joined = wordLikeness(x.join(''), y.join(''));
  return {
    cross,
    first: wordLikeness(x[0] || '', y[0] || ''),
    covered: short.length ? total / short.length : 0,
    rare: all ? shared / all : 0,
    joined,
    short: short.length < 3,
  };
}

export const FEATURES = ['first', 'covered', 'rare', 'joined'];
// Learned on 26 Dec 2026 from 972 pairs of the same person and 3492 pairs of different people with shared family
// names. On pairs kept aside: 93% of what it suggests is right and it finds 99% (0.5); at 0.9, 97% and 96%.
export const WEIGHTS = { bias: -13.86, first: 3.81, covered: 7.13, rare: 7.61, joined: 0.32 };

export function nameLogit(features) {
  let z = WEIGHTS.bias;
  for (const f of FEATURES) z += WEIGHTS[f] * features[f];
  return features.short ? z - 2 : z; // one or two words are too few to be sure of
}
export const sigmoid = (z) => 1 / (1 + Math.exp(-z));

/** How much each word tells: rare words more. Built from all the names of both files. */
export function wordWeights(lists) {
  const seen = new Map();
  for (const tokens of lists) for (const t of new Set(tokens)) seen.set(t, (seen.get(t) || 0) + 1);
  const n = Math.max(lists.length, 1);
  return (token) => Math.log(1 + n / (seen.get(token) || 0.5));
}
