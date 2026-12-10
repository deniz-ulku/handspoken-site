// Step-by-step start menu: one question at a time (language -> voice -> name -> how to start).
// Shared by the start page (site/builds/handspoken) and the app's own entry (web/index.html: invite links, direct visits),
// so both look and behave the same. Choices are kept in localStorage 'handspoken' (same keys the app reads).
//
//   const ob = mountOnboard(el, { kind: 'start' | 'guest', play: voiceId => Promise, go: action => void })
//   actions: 'camera' | 'call' | 'try' | 'join'      ob.error(text) shows a message on the last step

const KEY = 'handspoken';
const VOICES = [{ id: 'woman', label: 'Kadın' }, { id: 'man', label: 'Erkek' }];
const OLD = { girl: 'woman', olderwoman: 'woman', boy: 'man', olderman: 'man' };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const I = {
  back: '<path d="M12.5 15 7.5 10l5-5"/>',
  next: '<path d="M4 10h11m-4-4 4 4-4 4"/>',
  check: '<path d="m5 10.5 3.2 3L15 6.5"/>',
  wave: '<path d="M4 8.5v3M7.33 6v8M10.67 4v12M14 7v6M17.33 9v2"/>',
  cam: '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h7A1.5 1.5 0 0 1 13 6.5v7a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 3 13.5z"/><path d="m13 8.5 4-2v7l-4-2"/>',
  call: '<path d="M7.5 3.5h5M4.5 6.5h11a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1z"/><path d="M8.5 13.5c.4-1.2 1-1.8 1.5-1.8s1.1.6 1.5 1.8M10 10.2a1.2 1.2 0 1 0 0-.01"/>',
  hand: '<path d="M7 10V4.8a1.2 1.2 0 0 1 2.4 0V9m0-.5V3.7a1.2 1.2 0 0 1 2.4 0V9m0-.2V4.8a1.2 1.2 0 0 1 2.4 0v6.4c0 3.2-2.1 5.3-5 5.3-2.1 0-3.4-1.1-4.6-3l-1.4-2.3a1.2 1.2 0 0 1 2-1.3L7 11"/>',
};
const icon = (n, cls = 'ob-i') => `<svg class="${cls}" viewBox="0 0 20 20" aria-hidden="true">${I[n]}</svg>`;

function load() { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } }
function store(patch) { try { localStorage.setItem(KEY, JSON.stringify({ ...load(), ...patch })); } catch { /* private mode: the app asks again */ } }

export function mountOnboard(root, { kind = 'start', play = async () => {}, go = () => {} } = {}) {
  const saved = load();
  const st = { lang: 'tr', voice: OLD[saved.voice] || (VOICES.some(v => v.id === saved.voice) ? saved.voice : ''), name: saved.name || '', wantsVoice: false };
  const guest = kind === 'guest';
  const flow = () => guest ? (st.wantsVoice ? ['name', 'voice', 'join'] : ['name', 'join']) : ['lang', 'voice', 'name', 'go'];
  // always starts at step 1 (owner, 2026-12-10); earlier choices are pre-selected, so returning visitors just press Devam
  let at = 0, err = '', dir = 1;

  root.classList.add('ob');
  root.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.matches('input[type=text]')) { e.preventDefault(); next(); }
  });

  function next() { if (at < flow().length - 1) { at++; dir = 1; err = ''; render(true); } }
  function back() { if (at > 0) { at--; dir = -1; err = ''; render(true); } }
  function goTo(id) { const i = flow().indexOf(id); if (i >= 0) { dir = i > at ? 1 : -1; at = i; err = ''; render(true); } }

  const voiceLabel = () => VOICES.find(v => v.id === st.voice)?.label;
  const summary = () => [st.lang === 'tr' ? 'Türkçe' : '', st.voice ? `${voiceLabel()} sesi` : '', st.name].filter(Boolean).map(esc).join('<span aria-hidden="true"> · </span>');

  const STEPS = {
    lang: () => ({
      q: 'Hangi dilde işaret ediyorsun',
      body: `<div class="ob-opts" role="radiogroup" aria-label="Dil">
        <button type="button" class="ob-opt" role="radio" aria-checked="true" data-lang="tr">
          <span class="ob-opt__t">Türk İşaret Dili</span><span class="ob-opt__s">Türkçe yazı ve ses</span>${icon('check', 'ob-i ob-tick')}</button>
        <button type="button" class="ob-opt" role="radio" aria-checked="false" aria-disabled="true" disabled>
          <span class="ob-opt__t">Diğer diller</span><span class="ob-opt__s">Yakında</span></button>
      </div>`,
      next: 'Devam',
    }),
    voice: () => ({
      q: 'Sesin nasıl duyulsun',
      hint: 'Birine dokun, “Nasılsın?” desin',
      body: `<div class="ob-opts ob-opts--two" role="radiogroup" aria-label="Ses">${VOICES.map(v => `
        <button type="button" class="ob-opt ob-voice" role="radio" aria-checked="${st.voice === v.id}" data-voice="${v.id}">
          ${icon('wave', 'ob-i ob-wave')}<span class="ob-opt__t">${v.label}</span>${icon('check', 'ob-i ob-tick')}</button>`).join('')}</div>`,
      next: 'Devam', needs: () => !!st.voice,
    }),
    name: () => ({
      q: guest ? 'Görüşmede adın ne olsun' : 'Sana ne diyelim',
      hint: guest ? 'Karşı taraf söylediklerini bu adla görür' : 'Sohbette söylediklerinin yanında görünür: “Deniz: merhaba”',
      body: `<label class="ob-field"><span class="ob-sr">Adın</span>
        <input type="text" id="obName" maxlength="40" autocomplete="given-name" spellcheck="false" placeholder="Adın" value="${esc(st.name)}"></label>`,
      next: () => st.name ? 'Devam' : 'Adsız devam et',
    }),
    go: () => ({
      q: 'Nasıl başlayalım',
      top: `<p class="ob-sum"><span>${summary()}</span><button type="button" class="ob-link" data-act="change">Değiştir</button></p>`,
      body: `<div class="ob-acts">
        <button type="button" class="ob-act ob-act--main" data-go="camera" id="goCam">${icon('cam')}<span class="ob-act__t">Kamerayı aç</span><span class="ob-act__s">İşaret et, söylediklerin yazılsın ve sesli okunsun</span>${icon('next', 'ob-i ob-go')}</button>
        <button type="button" class="ob-act" data-go="call" id="goCall">${icon('call')}<span class="ob-act__t">Görüntülü görüşme</span><span class="ob-act__s">Bir bağlantı gönder, karşı taraf seni görsün ve duysun</span>${icon('next', 'ob-i ob-go')}</button>
        <button type="button" class="ob-act" data-go="try" id="goTry">${icon('hand')}<span class="ob-act__t">Önce dene</span><span class="ob-act__s">Rastgele işaretler, nasıl yapıldıklarıyla</span>${icon('next', 'ob-i ob-go')}</button>
      </div>`,
    }),
    join: () => ({
      q: 'Görüşmeye katıl',
      hint: 'Karşı tarafın işaretleri sana sesli okunur ve yazılır. Hiçbir şey kurulmaz',
      body: `<div class="ob-acts">
        <button type="button" class="ob-act ob-act--main" data-go="join" id="goJoin">${icon('cam')}<span class="ob-act__t">Kamerayı aç ve katıl</span><span class="ob-act__s">${st.name ? `${esc(st.name)} olarak` : 'Adsız olarak'}${st.voice ? ` · ${voiceLabel()} sesi` : ''}</span>${icon('next', 'ob-i ob-go')}</button>
        ${st.wantsVoice ? '' : `<button type="button" class="ob-act" data-act="wantvoice">${icon('hand')}<span class="ob-act__t">Ben de işaret ediyorum</span><span class="ob-act__s">Sesini seç, işaretlerin karşı tarafa sesli gitsin</span>${icon('next', 'ob-i ob-go')}</button>`}
      </div>`,
    }),
  };

  function render(animate = false) {
    const ids = flow(), id = ids[at], s = STEPS[id](), n = ids.length;
    const nextLabel = typeof s.next === 'function' ? s.next() : s.next;
    const ready = !s.needs || s.needs();
    root.innerHTML = `
      <div class="ob-head">
        <button type="button" class="ob-back" data-act="back" aria-label="Geri" ${at ? '' : 'hidden'}>${icon('back')}</button>
        <ol class="ob-dots" aria-label="Adım ${at + 1} / ${n}">${ids.map((_, i) => `<li class="${i < at ? 'done' : i === at ? 'now' : ''}"></li>`).join('')}</ol>
        <span class="ob-count">${at + 1} / ${n}</span>
      </div>
      <div class="ob-step${animate ? (dir > 0 ? ' ob-in' : ' ob-in-back') : ''}" data-step="${id}">
        ${s.top || ''}
        <h2 class="ob-q" tabindex="-1">${s.q}</h2>
        ${s.hint ? `<p class="ob-hint">${s.hint}</p>` : ''}
        ${s.body}
        ${nextLabel ? `<button type="button" class="ob-next" data-act="next" ${ready ? '' : 'disabled'}>${nextLabel}${icon('next')}</button>` : ''}
        <p class="ob-err" role="alert" ${err ? '' : 'hidden'}>${esc(err)}</p>
      </div>`;
    if (animate) root.querySelector(id === 'name' ? '#obName' : '.ob-q')?.focus({ preventScroll: true });
  }

  root.addEventListener('input', e => {
    if (e.target.id !== 'obName') return;
    st.name = e.target.value.trim(); store({ name: st.name });
    const b = root.querySelector('.ob-next'); if (b) b.firstChild.textContent = st.name ? 'Devam' : 'Adsız devam et';
  });
  root.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b || !root.contains(b) || b.disabled) return;
    const act = b.dataset.act;
    if (act === 'next') return next();
    if (act === 'back') return back();
    if (act === 'change') { at = 0; dir = -1; render(true); return; }
    if (act === 'wantvoice') { st.wantsVoice = true; return goTo('voice'); }
    if (b.dataset.voice) {
      st.voice = b.dataset.voice; store({ voice: st.voice, lang: 'tr' });
      root.querySelectorAll('.ob-voice').forEach(x => { x.setAttribute('aria-checked', String(x === b)); x.classList.remove('playing'); });
      const nb = root.querySelector('.ob-next'); if (nb) nb.disabled = false;
      b.classList.add('playing');
      try { await play(st.voice); } catch { /* sound blocked: the choice still counts */ }
      b.classList.remove('playing');
      return;
    }
    if (b.dataset.go) {
      store({ name: st.name, voice: st.voice || 'woman', lang: 'tr' });
      err = ''; root.querySelector('.ob-err')?.setAttribute('hidden', '');
      go(b.dataset.go);
    }
  });

  render();
  return {
    get state() { return { ...st }; },
    last() { at = flow().length - 1; dir = 1; render(); },
    error(text) { err = text; const p = root.querySelector('.ob-err'); if (p) { p.textContent = text; p.hidden = !text; } },
    busy(on) { root.querySelectorAll('.ob-act').forEach(b => { b.disabled = on; }); root.classList.toggle('ob-busy', on); },
  };
}
