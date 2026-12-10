// Turkish language layer: TİD sign vocabulary (AUTSL glosses) -> correct Turkish, morphology and sentence building.
// Types: n noun, a adjective/state, v verb (infinitive), p pronoun, q question word, x fixed expression, d time/adverb

export const TR_UPPER = s => s.toLocaleUpperCase('tr-TR');
export const TR_LOWER = s => s.toLocaleLowerCase('tr-TR');
export const capTR = s => s ? TR_UPPER(s.charAt(0)) + s.slice(1) : s;

// gloss: [text, type]
export const SIGNS = {
  abla: ['abla', 'n'], acele: ['acele', 'n'], acikmak: ['acıkmak', 'v'], afiyet_olsun: ['afiyet olsun', 'x'], agabey: ['ağabey', 'n'],
  agac: ['ağaç', 'n'], agir: ['ağır', 'a'], aglamak: ['ağlamak', 'v'], aile: ['aile', 'n'], akilli: ['akıllı', 'a'], akilsiz: ['akılsız', 'a'],
  akraba: ['akraba', 'n'], alisveris: ['alışveriş', 'n'], anahtar: ['anahtar', 'n'], anne: ['anne', 'n'], arkadas: ['arkadaş', 'n'],
  ataturk: ['Atatürk', 'n'], ayakkabi: ['ayakkabı', 'n'], ayna: ['ayna', 'n'], ayni: ['aynı', 'a'], baba: ['baba', 'n'], bahce: ['bahçe', 'n'],
  bakmak: ['bakmak', 'v'], bal: ['bal', 'n'], bardak: ['bardak', 'n'], bayrak: ['bayrak', 'n'], bayram: ['bayram', 'n'], bebek: ['bebek', 'n'],
  bekar: ['bekâr', 'a'], beklemek: ['beklemek', 'v'], ben: ['ben', 'p'], benzin: ['benzin', 'n'], beraber: ['beraber', 'd'],
  bilgi_vermek: ['bilgi vermek', 'v'], biz: ['biz', 'p'], calismak: ['çalışmak', 'v'], carsamba: ['çarşamba', 'd'], catal: ['çatal', 'n'],
  cay: ['çay', 'n'], caydanlik: ['çaydanlık', 'n'], cekic: ['çekiç', 'n'], cirkin: ['çirkin', 'a'], cocuk: ['çocuk', 'n'], corba: ['çorba', 'n'],
  cuma: ['cuma', 'd'], cumartesi: ['cumartesi', 'd'], cuzdan: ['cüzdan', 'n'], dakika: ['dakika', 'n'], dede: ['dede', 'n'],
  degistirmek: ['değiştirmek', 'v'], devirmek: ['devirmek', 'v'], devlet: ['devlet', 'n'], doktor: ['doktor', 'n'], dolu: ['dolu', 'a'],
  dugun: ['düğün', 'n'], dun: ['dün', 'd'], dusman: ['düşman', 'n'], duvar: ['duvar', 'n'], eczane: ['eczane', 'n'], eldiven: ['eldiven', 'n'],
  emek: ['emek', 'n'], emekli: ['emekli', 'a'], erkek: ['erkek', 'n'], et: ['et', 'n'], ev: ['ev', 'n'], evet: ['evet', 'x'], evli: ['evli', 'a'],
  ezberlemek: ['ezberlemek', 'v'], fil: ['fil', 'n'], fotograf: ['fotoğraf', 'n'], futbol: ['futbol', 'n'], gecmis: ['geçmiş', 'n'],
  gecmis_olsun: ['geçmiş olsun', 'x'], getirmek: ['getirmek', 'v'], gol: ['göl', 'n'], gomlek: ['gömlek', 'n'], gormek: ['görmek', 'v'],
  gostermek: ['göstermek', 'v'], gulmek: ['gülmek', 'v'], hafif: ['hafif', 'a'], hakli: ['haklı', 'a'], hali: ['halı', 'n'], hasta: ['hasta', 'a'],
  hastane: ['hastane', 'n'], hata: ['hata', 'n'], havlu: ['havlu', 'n'], hayir: ['hayır', 'x'], hayirli_olsun: ['hayırlı olsun', 'x'],
  hayvan: ['hayvan', 'n'], hediye: ['hediye', 'n'], helal: ['helal', 'a'], hep: ['hep', 'd'], hic: ['hiç', 'd'], hoscakal: ['hoşça kal', 'x'],
  icmek: ['içmek', 'v'], igne: ['iğne', 'n'], ilac: ['ilaç', 'n'], ilgilenmemek: ['ilgilenmemek', 'v'], isik: ['ışık', 'n'], itmek: ['itmek', 'v'],
  iyi: ['iyi', 'a'], kacmak: ['kaçmak', 'v'], kahvalti: ['kahvaltı', 'n'], kalem: ['kalem', 'n'], kalorifer: ['kalorifer', 'n'], kapi: ['kapı', 'n'],
  kardes: ['kardeş', 'n'], kavsak: ['kavşak', 'n'], kaza: ['kaza', 'n'], kemer: ['kemer', 'n'], keske: ['keşke', 'x'], kim: ['kim', 'q'],
  kimlik: ['kimlik', 'n'], kira: ['kira', 'n'], kitap: ['kitap', 'n'], kiyma: ['kıyma', 'n'], kiz: ['kız', 'n'], koku: ['koku', 'n'],
  kolonya: ['kolonya', 'n'], komur: ['kömür', 'n'], kopek: ['köpek', 'n'], kopru: ['köprü', 'n'], kotu: ['kötü', 'a'], kucak: ['kucak', 'n'],
  leke: ['leke', 'n'], maas: ['maaş', 'n'], makas: ['makas', 'n'], masa: ['maşa', 'n'], masallah: ['maşallah', 'x'], melek: ['melek', 'n'],
  memnun_olmak: ['memnun olmak', 'v'], mendil: ['mendil', 'n'], merdiven: ['merdiven', 'n'], misafir: ['misafir', 'n'], mudur: ['müdür', 'n'],
  musluk: ['musluk', 'n'], nasil: ['nasıl', 'q'], neden: ['neden', 'q'], nerede: ['nerede', 'q'], nine: ['nine', 'n'], ocak: ['ocak', 'n'],
  oda: ['oda', 'n'], odun: ['odun', 'n'], ogretmen: ['öğretmen', 'n'], okul: ['okul', 'n'], olimpiyat: ['olimpiyat', 'n'], olmaz: ['olmaz', 'x'],
  olur: ['olur', 'x'], onlar: ['onlar', 'p'], orman: ['orman', 'n'], oruc: ['oruç', 'n'], ozur_dilemek: ['özür dilemek', 'v'], pamuk: ['pamuk', 'n'],
  pantolon: ['pantolon', 'n'], para: ['para', 'n'], pastirma: ['pastırma', 'n'], patates: ['patates', 'n'], pazar: ['pazar', 'd'],
  pazartesi: ['pazartesi', 'd'], pencere: ['pencere', 'n'], persembe: ['perşembe', 'd'], piknik: ['piknik', 'n'], polis: ['polis', 'n'],
  psikoloji: ['psikoloji', 'n'], rica_etmek: ['rica etmek', 'v'], saat: ['saat', 'n'], sabun: ['sabun', 'n'], salca: ['salça', 'n'], sali: ['salı', 'd'],
  sampiyon: ['şampiyon', 'n'], sapka: ['şapka', 'n'], savas: ['savaş', 'n'], seker: ['şeker', 'n'], selam: ['selam', 'x'], semsiye: ['şemsiye', 'n'],
  sen: ['sen', 'p'], senet: ['senet', 'n'], serbest: ['serbest', 'a'], ses: ['ses', 'n'], sevmek: ['sevmek', 'v'], seytan: ['şeytan', 'n'],
  sinir: ['sınır', 'n'], siz: ['siz', 'p'], soylemek: ['söylemek', 'v'], soz: ['söz', 'n'], sut: ['süt', 'n'], tamam: ['tamam', 'x'], tarak: ['tarak', 'n'],
  tarih: ['tarih', 'n'], tatil: ['tatil', 'n'], tatli: ['tatlı', 'n'], tavan: ['tavan', 'n'], tehlike: ['tehlike', 'n'], telefon: ['telefon', 'n'],
  terazi: ['terazi', 'n'], terzi: ['terzi', 'n'], tesekkur: ['teşekkür', 'x'], tornavida: ['tornavida', 'n'], turkiye: ['Türkiye', 'n'],
  turuncu: ['turuncu', 'a'], tuvalet: ['tuvalet', 'n'], un: ['un', 'n'], uzak: ['uzak', 'a'], uzgun: ['üzgün', 'a'], var: ['var', 'x'],
  vergi: ['vergi', 'n'], yakin: ['yakın', 'a'], yalniz: ['yalnız', 'a'], yanlis: ['yanlış', 'a'], yapmak: ['yapmak', 'v'], yarabandi: ['yara bandı', 'n'],
  yardim: ['yardım', 'n'], yarin: ['yarın', 'd'], yasak: ['yasak', 'a'], yastik: ['yastık', 'n'], yatak: ['yatak', 'n'], yavas: ['yavaş', 'a'],
  yemek: ['yemek', 'v'], yemek_pisirmek: ['yemek pişirmek', 'v'], yildiz: ['yıldız', 'n'], yok: ['yok', 'x'], yol: ['yol', 'n'], yorgun: ['yorgun', 'a'],
  yumurta: ['yumurta', 'n'], zaman: ['zaman', 'n'], zor: ['zor', 'a'],
};

const EXPR = {
  selam: 'Selam!', tesekkur: 'Teşekkür ederim.', hoscakal: 'Hoşça kal.', afiyet_olsun: 'Afiyet olsun!', gecmis_olsun: 'Geçmiş olsun.',
  hayirli_olsun: 'Hayırlı olsun!', masallah: 'Maşallah!', keske: 'Keşke.', evet: 'Evet.', hayir: 'Hayır.', tamam: 'Tamam.', olur: 'Olur.',
  olmaz: 'Olmaz.', var: 'Var.', yok: 'Yok.',
};

// ---------------- morphology ----------------
const VOW = 'aıoueiöü', BACK = 'aıou', ROUND = 'ouöü';
// loanwords that take front-vowel suffixes despite a back last vowel (saatim, helalim, kalbim)
const FRONT_EX = new Set(['saat', 'helal', 'kalp', 'harf', 'hal', 'dikkat', 'alkol', 'rol', 'gol', 'hayal', 'kontrol', 'sembol']);
export function lastVowel(w) { w = TR_LOWER(w).replace('â', 'a'); if (FRONT_EX.has(w)) return 'e'; for (let i = w.length - 1; i >= 0; i--) if (VOW.includes(w[i])) return w[i]; return 'e'; }
export const h4 = w => { const v = lastVowel(w); return BACK.includes(v) ? (ROUND.includes(v) ? 'u' : 'ı') : (ROUND.includes(v) ? 'ü' : 'i'); };
export const h2 = w => BACK.includes(lastVowel(w)) ? 'a' : 'e';
const endsVowel = w => VOW.includes(TR_LOWER(w).slice(-1));

const PERSONS = { ben: 0, sen: 1, o: 2, biz: 3, siz: 4, onlar: 5 };

/** copula: "yorgun" + person -> yorgunum / yorgunsun / yorgun / yorgunuz / yorgunsunuz / yorgunlar */
export function copula(w, person) {
  const x = h4(w), y = endsVowel(w) ? 'y' : '';
  return [w + y + x + 'm', w + 's' + x + 'n', w, w + y + x + 'z', w + 's' + x + 'n' + x + 'z', w + 'l' + h2(w) + 'r'][person];
}

/** verb infinitive -> present continuous with person */
export function presentCont(inf, person) {
  const parts = inf.split(' ');
  let v = parts.pop();
  const pre = parts.length ? parts.join(' ') + ' ' : '';
  let stem = v.replace(/m[ae]k$/, '');
  let base;
  if (stem === 'ye') base = 'yiyor';
  else if (stem === 'de') base = 'diyor';
  else if (stem === 'et') base = 'ediyor';
  else if (stem === 'git') base = 'gidiyor';
  else if (endsVowel(stem)) {           // bekle -> bekliyor, ağla -> ağlıyor, söyle -> söylüyor, ilgilenme -> ilgilenmiyor
    const s = stem.slice(0, -1);
    base = s + h4(s) + 'yor';
  } else base = stem + h4(stem) + 'yor';
  return pre + base + ['um', 'sun', '', 'uz', 'sunuz', ''][person];   // "Onlar çalışıyor" (subject already plural)
}

/** past tense (-DI) with person: acıkmak -> acıktım */
export function past(inf, person) {
  const parts = inf.split(' '); let v = parts.pop(); const pre = parts.length ? parts.join(' ') + ' ' : '';
  const stem = v.replace(/m[ae]k$/, '');
  const hard = 'çfhkpsştÇFHKPSŞT'.includes(stem.slice(-1));
  const x = h4(stem), d = (hard ? 't' : 'd') + x;
  return pre + stem + d + ['m', 'n', '', 'k', 'n' + x + 'z', 'l' + h2(stem) + 'r'][person];
}

const SPECIAL_VERB = {
  acikmak: p => past('acıkmak', p),
  ozur_dilemek: p => ['özür dilerim', 'özür dilersin', 'özür diler', 'özür dileriz', 'özür dilersiniz', 'özür dilerler'][p],
  rica_etmek: p => ['rica ederim', 'rica edersin', 'rica eder', 'rica ederiz', 'rica edersiniz', 'rica ederler'][p],
  memnun_olmak: p => ['memnun oldum', 'memnun oldun', 'memnun oldu', 'memnun olduk', 'memnun oldunuz', 'memnun oldular'][p],
};
export function conjugate(gloss, person) {
  if (SPECIAL_VERB[gloss]) return SPECIAL_VERB[gloss](person);
  return presentCont(SIGNS[gloss][0], person);
}

/** possessive: ben + para -> param, sen + para -> paran */
export function possessive(noun, person) {
  if (person > 1) return noun;
  if (endsVowel(noun)) return noun + (person ? 'n' : 'm');
  return soften(noun) + h4(noun) + (person ? 'n' : 'm');
}
// consonant softening before a vowel suffix: çocuk -> çocuğ-, kitap -> kitab-, ağaç -> ağac-
const NO_SOFTEN = new Set(['et', 'saat', 'ses', 'süt', 'top', 'ok', 'at', 'ip', 'sap', 'hap']);
export function soften(w) {
  if (NO_SOFTEN.has(w) || w.includes(' ')) return w;
  const sylls = (w.match(/[aıoueiöü]/g) || []).length;
  if (sylls < 2) return w;
  const c = w.slice(-1);
  if (c === 'k') return w.slice(0, -1) + (/[nr]k$/.test(w) ? 'g' : 'ğ');
  if (c === 'p') return w.slice(0, -1) + 'b';
  if (c === 'ç') return w.slice(0, -1) + 'c';
  return w;
}
const ACC = { sen: 'seni', siz: 'sizi', ben: 'beni', biz: 'bizi', onlar: 'onları' };

// ---------------- sentence building ----------------
export function tokenText(t) { return t.type === 'spell' ? t.text : (SIGNS[t.gloss]?.[0] ?? t.gloss); }

/** tokens [{type:'word',gloss}|{type:'spell',text}] -> natural Turkish */
export function composeTR(tokens) {
  if (!tokens.length) return '';
  const g = tokens.map(t => t.type === 'word' ? t.gloss : null);
  const type = i => i >= tokens.length ? null : tokens[i].type === 'spell' ? 's' : (SIGNS[g[i]]?.[1] ?? 'n');
  const out = [];
  let i = 0;
  const push = (s, end) => out.push({ s, end });
  while (i < tokens.length) {
    const rest = g.slice(i);
    // fixed expressions
    if (g[i] && EXPR[g[i]] && !(g[i] === 'var' || g[i] === 'yok') ) {
      if (g[i] === 'tesekkur' && g[i + 1] === 'sen') { push('Teşekkür ederim.', ''); i += 2; continue; }
      push(EXPR[g[i]], ''); i++; continue;
    }
    // "sen/siz nasıl" , "nasıl"
    if ((g[i] === 'sen' || g[i] === 'siz') && g[i + 1] === 'nasil') { push(g[i] === 'sen' ? 'Nasılsın?' : 'Nasılsınız?', ''); i += 2; continue; }
    if (g[i] === 'nasil' && (g[i + 1] === 'sen' || g[i + 1] === 'siz')) { push(g[i + 1] === 'sen' ? 'Nasılsın?' : 'Nasılsınız?', ''); i += 2; continue; }
    if (g[i] === 'nasil' && i === tokens.length - 1) { push('Nasılsın?', ''); i++; continue; }
    // "sen/siz kim"
    if ((g[i] === 'sen' || g[i] === 'siz') && g[i + 1] === 'kim') { push(g[i] === 'sen' ? 'Sen kimsin?' : 'Siz kimsiniz?', ''); i += 2; continue; }
    // "X nerede" / "nerede X"
    if (i + 1 < tokens.length && g[i + 1] === 'nerede' && (type(i) === 'n' || type(i) === 's')) { push(capTR(tokenText(tokens[i])) + ' nerede?', ''); i += 2; continue; }
    if (g[i] === 'nerede' && i + 1 < tokens.length && (type(i + 1) === 'n' || type(i + 1) === 's')) { push(capTR(tokenText(tokens[i + 1])) + ' nerede?', ''); i += 2; continue; }
    // help
    if (g[i] === 'ben' && g[i + 1] === 'yardim') { push('Yardıma ihtiyacım var.', ''); i += 2; continue; }
    if (g[i] === 'yardim' && i === tokens.length - 1) { push('Yardım edin!', ''); i++; continue; }
    // pronoun-led clause
    if (g[i] && PERSONS[g[i]] !== undefined) {
      const person = PERSONS[g[i]];
      // ben + spelled name => "Ben Deniz."
      if (type(i + 1) === 's' && i + 2 === tokens.length) { push(capTR(tokenText(tokens[i])) + ' ' + tokenText(tokens[i + 1]) + '.', ''); i += 2; continue; }
      // ben + adjective => yorgunum
      if (i + 1 < tokens.length && type(i + 1) === 'a') { push(capTR(copula(tokenText(tokens[i + 1]), person)) + '.', ''); i += 2; continue; }
      // ben + noun + var/yok => param var
      if (i + 2 < tokens.length && type(i + 1) === 'n' && (g[i + 2] === 'var' || g[i + 2] === 'yok')) {
        push(capTR(possessive(tokenText(tokens[i + 1]), person)) + ' ' + g[i + 2] + '.', ''); i += 3; continue;
      }
      // pronoun ... verb (verb ends the clause)
      let j = i + 1;
      while (j < tokens.length && type(j) !== 'v' && !(g[j] && EXPR[g[j]]) && type(j) !== 'q') j++;
      if (j < tokens.length && type(j) === 'v') {
        const mid = [];
        for (let k = i + 1; k < j; k++) mid.push(g[k] && ACC[g[k]] ? ACC[g[k]] : tokenText(tokens[k]));
        const subj = person === 5 ? tokenText(tokens[i]) + ' ' : '';   // Turkish drops ben/sen/biz/siz
        push(capTR((subj + mid.concat(conjugate(g[j], person)).join(' ')).trim()) + '.', '');
        i = j + 1; continue;
      }
    }
    // verb with no subject => first person ("Seviyorum.")
    if (type(i) === 'v') { push(capTR(conjugate(g[i], 0)) + '.', ''); i++; continue; }
    // collect free words until a clause boundary
    const free = [];
    while (i < tokens.length) {
      const t = type(i);
      if (free.length && (t === 'p' || (g[i] && EXPR[g[i]] && g[i] !== 'var' && g[i] !== 'yok'))) break;
      free.push(tokens[i]);
      i++;
      if (t === 'v') break;
    }
    const q = free.some((t, k) => t.type === 'word' && SIGNS[t.gloss]?.[1] === 'q');
    let words = free.map((t, k) => t.type === 'word' && SIGNS[t.gloss]?.[1] === 'v' ? conjugate(t.gloss, 0) : tokenText(t));
    push(capTR(words.join(' ')) + (q ? '?' : '.'), '');
  }
  return out.map(o => o.s).join(' ');
}
