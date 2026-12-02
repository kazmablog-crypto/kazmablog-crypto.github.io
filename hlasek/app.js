// Hlásek – vyfoť stránku z knížky a nech si ji přečíst vlastním hlasem.
// Vše běží v prohlížeči: OCR přes Tesseract.js (lokálně), hlas a čtení přes ElevenLabs API (klíč uživatele).
'use strict';

const API = 'https://api.elevenlabs.io/v1';
const $ = (s) => document.querySelector(s);

// ---------- nastavení (localStorage) ----------
const cfg = {
  get(k, d) { try { const v = localStorage.getItem('hlasek.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('hlasek.' + k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem('hlasek.' + k); } catch {} },
};
const hasKey = () => !!cfg.get('apiKey', '');
const hasVoice = () => hasKey() && !!cfg.get('voiceId', '');

// ---------- IndexedDB: knížky a nahrané úseky ----------
const db = (() => {
  let opening;
  const open = () => opening ||= new Promise((res, rej) => {
    const r = indexedDB.open('hlasek', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('books', { keyPath: 'id' }); r.result.createObjectStore('audio'); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  const run = async (store, mode, fn) => {
    const d = await open();
    return new Promise((res, rej) => {
      const t = d.transaction(store, mode);
      const req = fn(t.objectStore(store));
      t.oncomplete = () => res(req ? req.result : undefined);
      t.onerror = () => rej(t.error);
    });
  };
  return {
    put: (s, v, k) => run(s, 'readwrite', (o) => o.put(v, k)),
    get: (s, k) => run(s, 'readonly', (o) => o.get(k)),
    all: (s) => run(s, 'readonly', (o) => o.getAll()),
    del: (s, k) => run(s, 'readwrite', (o) => o.delete(k)),
    delPrefix: (s, p) => run(s, 'readwrite', (o) => o.delete(IDBKeyRange.bound(p, p + '￿'))),
    clear: (s) => run(s, 'readwrite', (o) => o.clear()),
  };
})();

// ---------- drobnosti UI ----------
let toastTimer;
function toast(msg, err = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.toggle('err', err);
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), err ? 6000 : 3000);
}

function show(id) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('on', s.id === id));
  window.scrollTo(0, 0);
  if (id === 'home') renderHome();
  if (id === 'voice') renderVoice();
  if (id === 'settings') renderSettings();
}
document.addEventListener('click', (e) => {
  const go = e.target.closest('[data-go]');
  if (go) { e.preventDefault(); show(go.dataset.go); }
});

(function stars() {
  const box = $('#stars');
  for (let i = 0; i < 60; i++) {
    const s = document.createElement('i');
    const z = Math.random() * 2 + 1;
    s.style.cssText = `left:${Math.random() * 100}%;top:${Math.random() * 100}%;width:${z}px;height:${z}px;animation-delay:${Math.random() * 3}s;animation-duration:${2 + Math.random() * 3}s`;
    box.appendChild(s);
  }
})();

const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const BOOK_COLORS = ['#ffb4a2', '#9be7c4', '#c9b6ff', '#ffe08a', '#9ad1ff', '#ffc6e0'];

// ---------- ElevenLabs ----------
async function api(path, opts = {}) {
  const r = await fetch(API + path, { ...opts, headers: { 'xi-api-key': cfg.get('apiKey', ''), ...(opts.headers || {}) } });
  if (!r.ok) {
    let detail = '';
    try { const j = await r.json(); detail = j.detail?.message || j.detail?.status || (typeof j.detail === 'string' ? j.detail : ''); } catch {}
    const msg = r.status === 401 ? 'Klíč ElevenLabs nesedí nebo nemá potřebná oprávnění.'
      : r.status === 402 || /quota|credits/i.test(detail) ? 'Došly kredity ElevenLabs.'
      : r.status === 429 ? 'ElevenLabs je přetížený, zkus to za chvilku.'
      : detail || `Chyba ElevenLabs (${r.status}).`;
    const e = new Error(msg); e.status = r.status; e.detail = detail; throw e;
  }
  return r;
}

// ---------- DOMŮ ----------
async function renderHome() {
  const key = hasKey(), voice = hasVoice();
  const books = (await db.all('books').catch(() => [])).sort((a, b) => b.created - a.created);
  $('#st-key').classList.toggle('done', key);
  $('#st-voice').classList.toggle('done', voice);
  $('#st-book').classList.toggle('done', books.length > 0);
  $('#setup').classList.toggle('hidden', key && voice && books.length > 0);
  $('#voiceState').innerHTML = voice ? `${escapeHtml(cfg.get('voiceName', 'Můj hlas'))} <span class="check">✓ připraven</span>`
    : key ? 'Ještě nenahraný' : 'Bez klíče čte zkušební hlas';

  const box = $('#books');
  box.innerHTML = '';
  $('#noBooks').classList.toggle('hidden', books.length > 0);
  books.forEach((b, i) => {
    const el = document.createElement('div');
    el.className = 'book';
    el.setAttribute('role', 'button');
    el.tabIndex = 0;
    el.style.background = BOOK_COLORS[i % BOOK_COLORS.length];
    const mins = Math.max(1, Math.round(b.text.length / 900));
    el.innerHTML = `<b>${escapeHtml(b.title)}</b><span>≈ ${mins} min${b.pos ? ' · rozečteno' : ''}</span><button class="x" aria-label="Smazat">✕</button>`;
    el.addEventListener('click', (e) => {
      if (e.target.closest('.x')) {
        e.stopPropagation();
        if (confirm(`Smazat „${b.title}“?`)) { db.del('books', b.id).then(() => db.delPrefix('audio', b.id + '|')).then(renderHome); }
        return;
      }
      openPlayer(b.id);
    });
    box.appendChild(el);
  });
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

// ---------- MŮJ HLAS ----------
const rec = { mr: null, stream: null, chunks: [], blob: null, ext: 'webm', t0: 0, timer: null, ctx: null, analyser: null };

function renderVoice() {
  $('#voiceNeedKey').classList.toggle('hidden', hasKey());
  $('#voiceBody').classList.toggle('hidden', !hasKey());
  $('#voiceName').value = cfg.get('voiceName', '');
}

$('#recBtn').addEventListener('click', async () => {
  if (rec.mr && rec.mr.state === 'recording') return stopRec();
  try {
    rec.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
  } catch {
    return toast('Nemám přístup k mikrofonu. Povol ho v prohlížeči.', true);
  }
  const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((m) => window.MediaRecorder?.isTypeSupported?.(m)) || '';
  rec.ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
  rec.chunks = [];
  rec.mr = new MediaRecorder(rec.stream, mime ? { mimeType: mime } : undefined);
  rec.mr.ondataavailable = (e) => e.data.size && rec.chunks.push(e.data);
  rec.mr.onstop = () => {
    rec.blob = new Blob(rec.chunks, { type: rec.mr.mimeType || 'audio/webm' });
    rec.stream.getTracks().forEach((t) => t.stop());
    rec.ctx?.close();
    $('#recPlayback').src = URL.createObjectURL(rec.blob);
    $('#recDone').classList.remove('hidden');
  };
  rec.mr.start(1000);
  rec.t0 = Date.now();
  $('#recBtn').classList.add('on');
  $('#recLabel').textContent = 'Hotovo';
  $('#recDone').classList.add('hidden');
  // úroveň hlasitosti
  try {
    rec.ctx = new AudioContext();
    rec.analyser = rec.ctx.createAnalyser();
    rec.ctx.createMediaStreamSource(rec.stream).connect(rec.analyser);
  } catch { rec.analyser = null; }
  const buf = new Uint8Array(256);
  rec.timer = setInterval(() => {
    const s = (Date.now() - rec.t0) / 1000;
    $('#recTime').textContent = fmtTime(s);
    $('#recHint').textContent = s < 30 ? 'Ještě chvilku… (aspoň 30 vteřin)' : s < 60 ? 'Dobré! Ideální je ještě pokračovat' : 'Výborně, můžeš skončit';
    if (rec.analyser) {
      rec.analyser.getByteTimeDomainData(buf);
      let peak = 0; for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
      $('#recMeter').style.width = Math.min(100, peak * 1.6) + '%';
    }
    if (s >= 180) stopRec();
  }, 150);
});

function stopRec() {
  clearInterval(rec.timer);
  const s = (Date.now() - rec.t0) / 1000;
  rec.mr.stop();
  $('#recBtn').classList.remove('on');
  $('#recLabel').textContent = 'Nahrávat';
  $('#recMeter').style.width = '0';
  if (s < 20) toast('Nahrávka je krátká. Pro věrný hlas nahraj aspoň 30 vteřin, ideálně minutu.', true);
}

$('#recAgain').addEventListener('click', () => { $('#recDone').classList.add('hidden'); $('#recTime').textContent = '0:00'; rec.blob = null; });

$('#voiceFile').addEventListener('change', (e) => {
  const f = e.target.files[0];
  if (!f) return;
  rec.blob = f;
  rec.ext = (f.name.split('.').pop() || 'mp3').toLowerCase();
  $('#recPlayback').src = URL.createObjectURL(f);
  $('#recDone').classList.remove('hidden');
  e.target.value = '';
});

$('#cloneBtn').addEventListener('click', async () => {
  if (!rec.blob) return toast('Nejdřív nahraj svůj hlas.', true);
  if (!$('#consent').checked) return toast('Potvrď prosím, že je to tvůj vlastní hlas.', true);
  const name = $('#voiceName').value.trim() || 'Můj hlas';
  const btn = $('#cloneBtn');
  btn.disabled = true; btn.textContent = 'Učím se tvůj hlas…';
  try {
    const fd = new FormData();
    fd.append('name', `Hlásek – ${name}`);
    fd.append('description', 'Hlas pro předčítání knížek (Hlásek)');
    fd.append('remove_background_noise', 'true');
    fd.append('files', rec.blob, `hlas.${rec.ext}`);
    const j = await (await api('/voices/add', { method: 'POST', body: fd })).json();
    const old = cfg.get('voiceId', '');
    if (old && old !== j.voice_id) api(`/voices/${old}`, { method: 'DELETE' }).catch(() => {});
    cfg.set('voiceId', j.voice_id);
    cfg.set('voiceName', name);
    toast('Hotovo! Hlásek teď čte tvým hlasem ✨');
    show('home');
  } catch (e) {
    toast(e.message, true);
  } finally {
    btn.disabled = false; btn.textContent = 'Naučit Hláska můj hlas ✨';
  }
});

// ---------- NOVÁ KNÍŽKA (fotky → text) ----------
let photos = [];

function addPhotos(files) {
  for (const f of files) if (f.type.startsWith('image/')) photos.push({ file: f, url: URL.createObjectURL(f) });
  renderThumbs();
}
$('#camInput').addEventListener('change', (e) => { addPhotos(e.target.files); e.target.value = ''; });
$('#galInput').addEventListener('change', (e) => { addPhotos(e.target.files); e.target.value = ''; });

function renderThumbs() {
  const box = $('#thumbs');
  box.innerHTML = '';
  photos.forEach((p, i) => {
    const d = document.createElement('div');
    d.className = 'thumb';
    d.innerHTML = `<img src="${p.url}" alt="Stránka ${i + 1}"><span class="n">${i + 1}</span><button class="x" aria-label="Odebrat">✕</button>`;
    d.querySelector('.x').onclick = () => { URL.revokeObjectURL(p.url); photos.splice(i, 1); renderThumbs(); };
    box.appendChild(d);
  });
  $('#ocrBtn').classList.toggle('hidden', !photos.length);
  $('#ocrCount').textContent = photos.length === 1 ? '1 stránka' : photos.length < 5 ? `${photos.length} stránky` : `${photos.length} stránek`;
}

let ocrWorker = null, ocrProgress = () => {};
async function getOcr() {
  if (!ocrWorker) {
    if (!window.Tesseract) throw new Error('Čtečka textu se nenačetla, zkus obnovit stránku.');
    ocrWorker = await Tesseract.createWorker('ces', 1, {
      workerPath: 'lib/worker.min.js', corePath: 'lib/core', langPath: 'lib/lang',
      logger: (m) => ocrProgress(m),
    });
  }
  return ocrWorker;
}

// zmenší velké fotky (rychlejší OCR, stačí ~2400 px na delší straně)
async function prepImage(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
  if (!bmp) return file;
  const k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const g = c.getContext('2d');
  g.filter = 'grayscale(1) contrast(1.15)';
  g.drawImage(bmp, 0, 0, c.width, c.height);
  return c;
}

$('#ocrBtn').addEventListener('click', async () => {
  $('#ocrBtn').classList.add('hidden');
  $('#ocrProg').classList.remove('hidden');
  const texts = [];
  try {
    $('#ocrText').textContent = 'Připravuji čtečku textu…';
    const w = await getOcr();
    for (let i = 0; i < photos.length; i++) {
      ocrProgress = (m) => {
        if (m.status === 'recognizing text') {
          $('#ocrMeter').style.width = ((i + m.progress) / photos.length) * 100 + '%';
          $('#ocrText').textContent = `Čtu stránku ${i + 1} z ${photos.length}…`;
        }
      };
      const { data } = await w.recognize(await prepImage(photos[i].file), {}, { text: true, blocks: true });
      // odstavce podle rozložení stránky; v data.text je Tesseract odděluje jen jedním řádkem
      const lines = (data.blocks || []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines));
      texts.push(lines.length ? linesToText(lines) : data.text);
    }
    $('#ocrMeter').style.width = '100%';
    openEditor(cleanText(texts.join('\n\n')));
  } catch (e) {
    console.error(e);
    toast(e.message || 'Text se nepodařilo přečíst.', true);
    $('#ocrBtn').classList.remove('hidden');
  } finally {
    $('#ocrProg').classList.add('hidden');
    $('#ocrMeter').style.width = '0';
  }
});

// odstavce podle geometrie řádků: větší mezera, odsazení, nebo krátký řádek zakončený větou
function linesToText(lines) {
  const left = Math.min(...lines.map((l) => l.bbox.x0));
  const right = Math.max(...lines.map((l) => l.bbox.x1));
  const width = right - left || 1;
  const gaps = lines.slice(1).map((l, i) => l.bbox.y0 - lines[i].bbox.y1).sort((a, b) => a - b);
  const median = gaps[Math.floor(gaps.length / 2)] || 0;
  let out = '';
  lines.forEach((l, i) => {
    const t = l.text.trim();
    if (!t) return;
    if (i > 0) {
      const prev = lines[i - 1];
      const gap = l.bbox.y0 - prev.bbox.y1;
      const prevShort = prev.bbox.x1 - left < width * 0.8;
      const indented = l.bbox.x0 - left > width * 0.03;
      const brk = gap > median * 1.5 + 4 || indented || (prevShort && /[.!?…:"“”»«)]$/.test(prev.text.trim()))
        || prev.bbox.x0 - left > width * 0.15; // vystředěný nadpis
      out += brk ? '\n\n' : '\n';
    }
    out += t;
  });
  return out;
}

// spojí rozdělená slova a řádky do odstavců, vyhodí čísla stránek
function cleanText(t) {
  return t.replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/(\p{L})[-­‐]\n\s*(\p{Ll})/gu, '$1$2')
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s*\n\s*/g, ' ').replace(/\s{2,}/g, ' ').trim())
    .filter((p) => p.length > 2 && !/^[\d\s\-–—.]+$/.test(p))
    .join('\n\n');
}

function openEditor(text) {
  $('#scanPick').classList.add('hidden');
  $('#scanEdit').classList.remove('hidden');
  $('#bookText').value = text;
  if (!$('#bookTitle').value) {
    const first = (text.split('\n')[0] || '').trim();
    $('#bookTitle').value = first.length > 0 && first.length <= 60 ? first : `Knížka ${new Date().toLocaleDateString('cs-CZ')}`;
  }
  updateStats();
  if (!text) $('#bookText').focus();
}
function updateStats() {
  const n = $('#bookText').value.trim().length;
  const mins = Math.max(1, Math.round(n / 900));
  const credits = cfg.get('model', 'eleven_multilingual_v2').includes('flash') ? Math.ceil(n / 2) : n;
  $('#bookStats').textContent = n ? `${n.toLocaleString('cs-CZ')} znaků · asi ${mins} min poslechu${hasVoice() ? ` · ≈ ${credits.toLocaleString('cs-CZ')} kreditů ElevenLabs (jen poprvé)` : ''}` : '';
}
$('#bookText').addEventListener('input', updateStats);
$('#manualText').addEventListener('click', (e) => { e.preventDefault(); openEditor(''); });
$('#editBack').addEventListener('click', () => { $('#scanEdit').classList.add('hidden'); $('#scanPick').classList.remove('hidden'); });

$('#saveBook').addEventListener('click', async () => {
  const text = $('#bookText').value.trim();
  if (text.length < 3) return toast('Text je prázdný.', true);
  const book = { id: 'b' + Date.now().toString(36), title: $('#bookTitle').value.trim() || 'Bez názvu', text, created: Date.now(), pos: 0 };
  await db.put('books', book);
  photos.forEach((p) => URL.revokeObjectURL(p.url));
  photos = []; renderThumbs();
  $('#bookTitle').value = ''; $('#bookText').value = '';
  $('#scanEdit').classList.add('hidden'); $('#scanPick').classList.remove('hidden');
  openPlayer(book.id, true);
});

// ---------- PŘEHRÁVAČ ----------
// text dělíme na úseky do ~800 znaků (po odstavcích, dlouhé po větách)
function chunkText(text, max = 800) {
  const out = [];
  for (const p of text.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean)) {
    if (p.length <= max) { out.push(p); continue; }
    const sents = p.match(/[^.!?…]+[.!?…]+["“”»«)]*\s*|[^.!?…]+$/g) || [p];
    let cur = '';
    for (const s of sents) {
      if (cur && (cur + s).length > max) { out.push(cur.trim()); cur = ''; }
      cur += s;
    }
    if (cur.trim()) out.push(cur.trim());
  }
  return out;
}

const P = { book: null, parts: [], i: 0, playing: false, audio: new Audio(), pending: new Map(), session: 0, sleepAt: 0, sleepIdx: 0, fading: false };
const SLEEP = [0, 10, 20, 30, 45];

async function openPlayer(id, autoplay = false) {
  const book = await db.get('books', id);
  if (!book) return toast('Knížka nenalezena.', true);
  stopPlayback();
  $('#goodnight').classList.remove('on');
  P.book = book;
  P.parts = chunkText(book.text);
  P.i = Math.min(book.pos || 0, P.parts.length - 1);
  P.pending.clear();
  $('#pTitle').textContent = book.title;
  const box = $('#pText');
  box.innerHTML = '';
  P.parts.forEach((t, i) => {
    const p = document.createElement('p');
    p.textContent = t;
    p.onclick = () => { jump(i); };
    box.appendChild(p);
  });
  setStatus(hasVoice() ? `Čte ${cfg.get('voiceName', 'tvůj hlas')}` : 'Zkušební hlas telefonu – nahraj svůj v „Můj hlas“');
  markCurrent();
  show('player');
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: book.title, artist: hasVoice() ? cfg.get('voiceName', 'Hlásek') : 'Hlásek', album: 'Hlásek' });
    navigator.mediaSession.setActionHandler('play', () => play());
    navigator.mediaSession.setActionHandler('pause', () => pause());
    navigator.mediaSession.setActionHandler('previoustrack', () => jump(P.i - 1));
    navigator.mediaSession.setActionHandler('nexttrack', () => jump(P.i + 1));
  }
  if (autoplay) play();
}

function setStatus(t) { $('#pStatus').textContent = t; }
function markCurrent() {
  [...$('#pText').children].forEach((p, i) => { p.classList.toggle('cur', i === P.i); p.classList.toggle('done', i < P.i); });
  const cur = $('#pText').children[P.i];
  if (cur) $('#pText').scrollTop = cur.offsetTop - $('#pText').offsetTop - 40;
}
function setPlaying(on) {
  P.playing = on;
  $('#playBtn').textContent = on ? '⏸' : '▶';
  $('#playBtn').setAttribute('aria-label', on ? 'Pozastavit' : 'Přehrát');
  $('#moonwrap').classList.toggle('talk', on);
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = on ? 'playing' : 'paused';
}
function savePos() { if (P.book) { P.book.pos = P.i; db.put('books', P.book).catch(() => {}); } }

const voiceKey = () => `${cfg.get('voiceId', '')}~${cfg.get('model', 'eleven_multilingual_v2')}~${cfg.get('speed', 0.95)}`;

// vrátí nahrávku úseku (z mezipaměti, nebo ji nechá vygenerovat)
function partAudio(i) {
  const key = `${P.book.id}|${voiceKey()}|${i}`;
  if (P.pending.has(key)) return P.pending.get(key);
  const pr = (async () => {
    const cached = await db.get('audio', key).catch(() => null);
    if (cached) return cached;
    const model = cfg.get('model', 'eleven_multilingual_v2');
    const r = await api(`/text-to-speech/${cfg.get('voiceId', '')}?output_format=mp3_44100_128`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body: JSON.stringify({
        text: P.parts[i],
        model_id: model,
        previous_text: P.parts[i - 1] || undefined,
        next_text: P.parts[i + 1] || undefined,
        voice_settings: { stability: 0.55, similarity_boost: 0.85, style: 0.1, use_speaker_boost: true, speed: Number(cfg.get('speed', 0.95)) },
      }),
    });
    const blob = await r.blob();
    db.put('audio', blob, key).catch(() => {});
    return blob;
  })();
  pr.catch(() => P.pending.delete(key));
  P.pending.set(key, pr);
  return pr;
}

async function play() {
  if (!P.book) return;
  if (P.i >= P.parts.length) P.i = 0;
  const session = ++P.session;
  setPlaying(true);
  markCurrent();
  if (!hasVoice()) return playDemo(session);
  try {
    // pokračování pozastaveného úseku
    if (P.audio.src && P.audio.dataset.idx == P.i && P.audio.paused && P.audio.currentTime > 0 && !P.audio.ended) {
      await P.audio.play();
      return;
    }
    if (!(await db.get('audio', `${P.book.id}|${voiceKey()}|${P.i}`).catch(() => null))) setStatus('Hlásek se nadechuje…');
    const blob = await partAudio(P.i);
    if (session !== P.session) return;
    if (P.audio.src) URL.revokeObjectURL(P.audio.src);
    P.audio.src = URL.createObjectURL(blob);
    P.audio.dataset.idx = P.i;
    P.audio.volume = 1;
    await P.audio.play();
    setStatus(`Čte ${cfg.get('voiceName', 'tvůj hlas')}`);
    if (P.i + 1 < P.parts.length) partAudio(P.i + 1).catch(() => {});
  } catch (e) {
    if (session !== P.session) return;
    setPlaying(false);
    setStatus('');
    if (e.name === 'NotAllowedError') toast('Ťukni na ▶ pro spuštění.');
    else toast(e.message || 'Přehrávání selhalo.', true);
  }
}

P.audio.addEventListener('ended', () => {
  if (!P.playing) return;
  advance();
});

function advance() {
  if (checkSleep()) return;
  P.i++;
  savePos();
  if (P.i >= P.parts.length) return finished();
  play();
}

function finished() {
  setPlaying(false);
  P.i = 0;
  savePos();
  markCurrent();
  setStatus('');
  $('#goodnight').classList.add('on');
}

// zkušební režim bez ElevenLabs: hlas telefonu
function playDemo(session) {
  const synth = window.speechSynthesis;
  if (!synth) { setPlaying(false); return toast('Tento prohlížeč neumí číst nahlas. Vlož klíč ElevenLabs.', true); }
  synth.cancel();
  const u = new SpeechSynthesisUtterance(P.parts[P.i]);
  u.lang = 'cs-CZ';
  const cz = synth.getVoices().find((v) => v.lang?.toLowerCase().startsWith('cs'));
  if (cz) u.voice = cz;
  u.rate = Math.max(0.7, Number(cfg.get('speed', 0.95)) * 0.95);
  u.onend = () => { if (session === P.session && P.playing) advance(); };
  u.onerror = (e) => { if (session === P.session && e.error !== 'interrupted' && e.error !== 'canceled') { setPlaying(false); toast('Čtení selhalo.', true); } };
  synth.speak(u);
}

function pause() {
  P.session++;
  setPlaying(false);
  P.audio.pause();
  window.speechSynthesis?.cancel();
  savePos();
}
function stopPlayback() {
  pause();
  P.audio.removeAttribute('src');
  delete P.audio.dataset.idx;
  clearSleep();
}
function jump(i) {
  if (!P.book) return;
  pause();
  P.audio.removeAttribute('src');
  P.i = Math.max(0, Math.min(P.parts.length - 1, i));
  markCurrent();
  savePos();
  play();
}

$('#playBtn').addEventListener('click', () => (P.playing ? pause() : play()));
$('#prevBtn').addEventListener('click', () => jump(P.i - 1));
$('#nextBtn').addEventListener('click', () => jump(P.i + 1));
$('#playerBack').addEventListener('click', () => { stopPlayback(); show('home'); });
$('#gnClose').addEventListener('click', () => $('#goodnight').classList.remove('on'));

// usínání: po nastavené době dočte odstavec a ztiší se
$('#sleepBtn').addEventListener('click', () => {
  P.sleepIdx = (P.sleepIdx + 1) % SLEEP.length;
  const m = SLEEP[P.sleepIdx];
  P.sleepAt = m ? Date.now() + m * 60000 : 0;
  $('#sleepBtn').textContent = m ? `⏰ Usínání: ${m} min` : '⏰ Usínání: vyp.';
  if (m) toast(`Za ${m} minut Hlásek dočte odstavec a potichu skončí.`);
});
function clearSleep() { P.sleepIdx = 0; P.sleepAt = 0; $('#sleepBtn').textContent = '⏰ Usínání: vyp.'; }
function checkSleep() {
  if (!P.sleepAt || Date.now() < P.sleepAt) return false;
  P.i++;
  savePos();
  setPlaying(false);
  clearSleep();
  setStatus('Dobrou noc 🌙');
  return true;
}
// v posledních 20 s před usnutím plynule ztišuj
setInterval(() => {
  if (!P.sleepAt || !P.playing) return;
  const left = P.sleepAt - Date.now();
  P.audio.volume = left < 20000 ? Math.max(0.15, left / 20000) : 1;
}, 500);

// zhasnutí obrazovky (čte dál)
$('#dimBtn').addEventListener('click', () => $('#dim').classList.add('on'));
$('#dim').addEventListener('click', () => $('#dim').classList.remove('on'));

// ---------- NASTAVENÍ ----------
function renderSettings() {
  $('#apiKey').value = cfg.get('apiKey', '');
  $('#speed').value = String(cfg.get('speed', 0.95));
  $('#model').value = cfg.get('model', 'eleven_multilingual_v2');
  $('#keyInfo').textContent = hasKey() ? 'Klíč je uložený.' : '';
}
$('#saveKey').addEventListener('click', async () => {
  const k = $('#apiKey').value.trim();
  if (!k) { cfg.del('apiKey'); $('#keyInfo').textContent = 'Klíč smazán.'; return; }
  cfg.set('apiKey', k);
  $('#keyInfo').textContent = 'Ověřuji…';
  try {
    const u = await (await api('/user/subscription')).json();
    const left = (u.character_limit || 0) - (u.character_count || 0);
    $('#keyInfo').textContent = `✓ Funguje. Zbývá ${left.toLocaleString('cs-CZ')} kreditů (tarif ${u.tier}).`;
    if (u.can_use_instant_voice_cloning === false) toast('Tvůj tarif ElevenLabs neumí klonovat hlas. Stačí Starter.', true);
  } catch (e) {
    $('#keyInfo').textContent = e.status === 401 && /permission/i.test(e.detail) ? 'Klíč uložen (nemá právo číst účet, to nevadí).' : e.message;
  }
});
$('#speed').addEventListener('change', (e) => cfg.set('speed', Number(e.target.value)));
$('#model').addEventListener('change', (e) => cfg.set('model', e.target.value));
$('#delVoice').addEventListener('click', async () => {
  const id = cfg.get('voiceId', '');
  if (!id) return toast('Žádný hlas uložený není.');
  if (!confirm('Smazat tvůj hlas z Hláska i z ElevenLabs?')) return;
  await api(`/voices/${id}`, { method: 'DELETE' }).catch(() => {});
  cfg.del('voiceId'); cfg.del('voiceName');
  toast('Hlas smazán.');
});
$('#delAll').addEventListener('click', async () => {
  if (!confirm('Smazat všechny knížky a nahrávky?')) return;
  await db.clear('books'); await db.clear('audio');
  toast('Smazáno.');
});

// ---------- start ----------
if (window.speechSynthesis) speechSynthesis.getVoices();
renderHome();
