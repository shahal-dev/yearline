import '@fontsource-variable/overpass';
import './style.css';
import { makeFilm, nameOf, type Film } from './film.ts';
import { captionLine, dates, drawHud, stripBox } from './hud.ts';
import { findJourneys, type Journey, type Year } from './journeys.ts';
import { CREDIT, MapView, type ColorBy } from './mapview.ts';
import { namePlaces } from './places.ts';
import { roadPlan, traceRoads } from './roads.ts';
import { decode, TRACKS, trackUrl } from './music.ts';
import { canEncodeSmallest, canSave, SHAPES, saveVideo } from './save.ts';
import { build, emptyRaw, pickYear, readFile, years, type Timeline } from './timeline.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const stage = $('stage'), hud = $<HTMLCanvasElement>('hud'), ctx = hud.getContext('2d')!, scrub = $<HTMLInputElement>('scrub');
const view = (() => { try { return new MapView($('map')); } catch (e) { $('nomap').hidden = false; throw e; } })();
const LENGTHS: [string, number][] = [['1 minute', 60], ['2 minutes', 120], ['Every trip in full', 1e9]];
const ICON = { play: '<svg viewBox="0 0 16 16"><path d="M3 1l11 7-11 7z"/></svg>', pause: '<svg viewBox="0 0 16 16"><path d="M2 1h4v14H2zM10 1h4v14h-4z"/></svg>', again: '<svg viewBox="0 0 16 16"><path d="M8 3V0L3.5 4 8 8V5a4.5 4.5 0 1 1-4.5 4.5h-2A6.5 6.5 0 1 0 8 3z"/></svg>' };

let film: Film | null = null, year: Year | null = null, yearNo = 0, length = 120, timeline: Timeline | null = null, isSample = false;
let clear = 1, saving = false, t = 0, playing = false, last = 0, by: ColorBy = 0, ambient = true, idle = 0, abort: AbortController | null = null, ticket = 0;

$('credit').textContent = CREDIT; $('credit').dataset.short = 'Sentinel-2 cloudless 2024 by EOX (s2maps.eu), © OpenStreetMap contributors'; $('again').innerHTML = ICON.again;

function show(id: 'start' | 'setup' | 'names' | 'work' | 'ready' | null) {
  for (const s of ['start', 'setup', 'names', 'work', 'ready']) $(s).hidden = s !== id;
  $('howto').hidden = id !== 'start' && id !== 'setup'; $('controls').hidden = scrub.hidden = id !== null; $('list').hidden = true; $('listbtn').setAttribute('aria-expanded', 'false');
  document.body.classList.toggle('home', id !== null);
}
function setPlaying(p: boolean) {
  playing = p; last = 0; $('play').innerHTML = p ? ICON.pause : ICON.play; $('play').setAttribute('aria-label', p ? 'Pause' : 'Play'); wake();
}
function wake() { document.body.classList.remove('idle'); clearTimeout(idle); idle = window.setTimeout(() => { if (playing && $('list').hidden) document.body.classList.add('idle'); }, 2600); }
function fail(msg: string) { $('error').textContent = msg; $('error').hidden = false; show('start'); }

const box = () => ({ w: stage.clientWidth, h: stage.clientHeight });
async function mount() { if (year) { film = makeFilm(year, yearNo, box(), length); await view.setFilm(film); view.setColor(by); } }
function size() {
  const { w, h } = box(), r = Math.min(devicePixelRatio, 2); hud.width = w * r; hud.height = h * r; ctx.setTransform(r, 0, 0, r, 0, 0);
  const s = stripBox(w, h); Object.assign(scrub.style, { left: `${s.x}px`, width: `${s.w}px`, top: `${s.y - 26}px` });
}
let resizing = 0;
addEventListener('resize', () => { size(); clearTimeout(resizing); resizing = window.setTimeout(async () => { const f = film ? t / film.dur : 0; await mount(); if (film) t = f * film.dur; }, 250); });

function frame(now: number) {
  requestAnimationFrame(frame);
  if (!film || saving) return;
  if (playing) {
    if (last) t = Math.min(film.dur, t + Math.min(0.1, (now - last) / 1000)); last = now;
    if (t >= film.dur) setPlaying(false);
    view.warm(t + 0.8); view.warm(t + 1.8); view.warm(t + 3);
    if (!scrub.matches(':active')) scrub.value = String(Math.round((film.dateAt(t) - Date.UTC(yearNo, 0, 1)) / 864e5));
  }
  void view.seek(t);
  if (ambient) ctx.clearRect(0, 0, hud.width, hud.height); else {
    // slide the text clear of the buttons while they are showing
    const on = document.body.classList.contains('idle') ? 0 : 1, w = stage.clientWidth, h = stage.clientHeight; clear += (on - clear) * 0.16;
    const nav = $('controls').getBoundingClientRect(), below = nav.height > 0 && nav.top > h / 2;
    drawHud(ctx, w, h, film, t, view.map, by, false, { top: below || !nav.height ? 0 : 50 * clear, bottom: below ? Math.max(0, captionLine(w, h) - nav.top + 16) * clear : 0 });
  }
}

function open(tl: Timeline, sample: boolean) {
  timeline = tl; isSample = sample; const ys = years(tl);
  if (!ys.length) return fail('That file has no journeys in it. Check that Timeline was switched on in Google Maps, then export again.');
  $('years').innerHTML = ys.map((y, i) => `<label><input type="radio" name="year" value="${y.year}" ${i ? '' : 'checked'}><span>${y.year}</span></label>`).join('');
  $('error').hidden = true; describeTrace(); show('setup');
}
$('lengths').innerHTML = LENGTHS.map(([n, s], i) => `<label><input type="radio" name="len" value="${s}" ${i === 1 ? 'checked' : ''}><span>${n}</span></label>`).join('');
const chosen = (n: string) => +(document.querySelector<HTMLInputElement>(`input[name=${n}]:checked`)?.value ?? 0);
function currentYear() { const tl = pickYear(timeline!, chosen('year')), y = findJourneys(tl); return { tl, y, plan: roadPlan(y.legs, new Set(y.journeys.flatMap((j) => j.legs))) }; }
function describeTrace() {
  const { plan } = currentYear(), mins = Math.max(1, Math.ceil((plan.length * 1.7) / 60));
  $<HTMLInputElement>('trace').disabled = !plan.length;
  $('tracenote').textContent = plan.length ? `Follows real roads between the points Google saved. This sends the points of up to ${plan.length} drives, without dates, to the public OSRM routing server, which keeps logs. Takes about ${mins} min.` : 'There are no drives to trace in this year.';
}
$('years').addEventListener('change', describeTrace);

$<HTMLInputElement>('file').addEventListener('change', (e) => {
  const input = e.target as HTMLInputElement, files = [...(input.files ?? [])]; input.value = ''; if (files.length) load(files);
});
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => { e.preventDefault(); const f = [...(e.dataTransfer?.files ?? [])]; if (f.length && !$('start').hidden) load(f); });
function load(files: File[]) {
  $('worktitle').textContent = 'Reading your timeline'; $('worknote').textContent = 'Large files can take a few seconds.'; $('bar').removeAttribute('value'); $('skip').hidden = true; show('work');
  const w = new Worker(new URL('./reader.worker.ts', import.meta.url), { type: 'module' });
  w.onmessage = ({ data }) => {
    w.terminate();
    if (data.tl) open(data.tl, false);
    else fail(data.error === 'json' ? 'That file isn’t readable JSON. Export Timeline data again and choose the new file.' : data.error === 'not-timeline' ? 'That JSON isn’t a Google Timeline export. Choose the file named Timeline.json or location-history.json.' : data.error === 'empty' ? 'That file has no movement in it. Check that Timeline was switched on, then export again.' : 'That file couldn’t be read. Export Timeline data again and choose the new file.');
  };
  w.onerror = () => { w.terminate(); fail('That file is too large to read here. Try a desktop browser.'); };
  w.postMessage(files);
}

// Journey names are kept in this browser only, keyed by when each journey began
const NAMES = 'yearline-names';
const savedNames = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem(NAMES) ?? '{}'); } catch { return {}; } };
function askNames(y: Year, done: string): Promise<boolean> {
  const before = new Map(y.journeys.map((j) => [j, j.title]));
  const big = [...y.journeys].sort((a, b) => b.km - a.km).slice(0, 12).filter((j, i) => i < 3 || j.farKm > 70), rest = y.journeys.filter((j) => !big.includes(j));
  const row = (j: Journey) => {
    const l = document.createElement('label'), n = document.createElement('input'), s = document.createElement('small'); n.type = 'text'; n.maxLength = 40; n.value = j.title ?? ''; n.placeholder = nameOf({ ...j, title: '' }, y.homeName); n.autocomplete = 'off';
    s.textContent = `${dates(j.start, j.end)}, ${j.far.name}, ${Math.round(j.km).toLocaleString('en-GB')} km`; n.oninput = () => { j.title = n.value.trim(); }; l.append(s, n); return l;
  };
  $('namelist').replaceChildren(...y.journeys.filter((j) => big.includes(j)).map(row)); $('shortlist').replaceChildren(...rest.map(row)); $('shorter').hidden = !rest.length; $('namesgo').textContent = done; show('names'); $('names').scrollTop = 0;
  return new Promise((ok) => { $('namesform').onsubmit = (e) => {
    e.preventDefault(); const all = savedNames(); for (const j of y.journeys) if (j.title) all[j.start] = j.title; else delete all[j.start];
    try { localStorage.setItem(NAMES, JSON.stringify(all)); } catch { /* private browsing: names last for this film */ } ok(true);
  }; $('namesback').onclick = () => { for (const [j, n] of before) j.title = n; ok(false); }; });
}
// The invented sample traveller's trips, by month
const SAMPLE_NAMES: Record<number, string> = { 0: 'Winter by the sea', 2: 'Tea country', 3: 'Himalaya expedition', 5: 'Monsoon at Kuakata', 7: 'Above the clouds in Sajek', 9: 'North Bengal loop', 10: 'The far north', 11: 'Edge of the Sundarbans' };
async function make(trace: boolean) {
  const id = ++ticket; length = chosen('len') || 120; yearNo = chosen('year');
  let { tl, y, plan } = currentYear(); $('skip').hidden = true;
  const work = (title: string) => { $('worktitle').textContent = title; $('worknote').textContent = ''; $('bar').removeAttribute('value'); show('work'); };
  work('Finding your journeys'); await namePlaces(y); if (id !== ticket) return;
  if (isSample) for (const j of y.journeys) j.title = SAMPLE_NAMES[new Date(j.start).getUTCMonth()];
  if (!isSample && y.journeys.length) { const old = savedNames(); for (const j of y.journeys) j.title = old[j.start]; const go = await askNames(y, 'Make the film'); if (id !== ticket) return; if (!go) return show('setup'); }
  if (trace && plan.length) {
    abort = new AbortController(); work('Tracing your roads'); $('skip').textContent = 'Skip the rest'; $('skip').hidden = false;
    const step = (d: number, n: number) => { $<HTMLProgressElement>('bar').value = d / n; $('worknote').textContent = `${d} of ${n} drives. Your film still plays in date order.`; };
    step(0, plan.length); await traceRoads(plan, step, abort.signal); abort = null; $('skip').hidden = true;
    work('Putting it together'); // traced roads change the distances, so measure the journeys again
    const titles = new Map(y.journeys.map((j) => [j.start, j.title])); y = findJourneys(tl); for (const j of y.journeys) j.title = titles.get(j.start); await namePlaces(y); if (id !== ticket) return;
  }
  year = y; unsaved = false; $('lastvideo').hidden = true; await mount(); ambient = false; t = 0; fillList(); show(null); setPlaying(true); stage.focus();
}
$('make').onclick = () => make($<HTMLInputElement>('trace').checked);
$('skip').onclick = () => abort?.abort();
$('back').onclick = () => show('start');
const sampleData = fetch('/sample-year.json').then((r) => r.json()).then((j) => { const raw = emptyRaw(); readFile(j, raw); return build(raw); });
sampleData.catch(() => {});
$('sample').onclick = async () => { try { open(await sampleData, true); length = 120; await make(false); } catch { fail('The sample year didn’t load. Check your connection and reload the page.'); } };

function fillList() {
  const d = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }), el = $('list'); el.replaceChildren();
  for (const j of year!.journeys) {
    const b = document.createElement('button'), a = document.createElement('span'), k = document.createElement('span'), s = document.createElement('small');
    a.textContent = j.title || j.far.name; k.textContent = `${Math.round(j.km).toLocaleString('en-GB')} km`; s.textContent = d(j.start) === d(j.end) ? d(j.start) : `${d(j.start)} to ${d(j.end)}`; b.append(a, k, s);
    b.onclick = () => { t = film!.beats.find((q) => q.journey === j)?.t0 ?? film!.timeOfDate(j.start); $('list').hidden = true; $('listbtn').setAttribute('aria-expanded', 'false'); setPlaying(true); }; el.append(b);
  }
  if (year!.journeys.length) { const r = document.createElement('button'); r.textContent = 'Rename journeys'; r.className = 'rename'; r.onclick = async () => { const at = t; setPlaying(false); if (await askNames(year!, 'Done')) { await mount(); fillList(); } t = at; show(null); }; el.append(r); }
  if (!year!.journeys.length) { const p = document.createElement('p'); p.textContent = 'No trips beyond 35 km from home this year.'; el.append(p); }
}
$('listbtn').onclick = () => { const h = ($('list').hidden = !$('list').hidden); $('listbtn').setAttribute('aria-expanded', String(!h)); wake(); };
const toggle = () => { if (film && t >= film.dur) t = 0; setPlaying(!playing); };
$('play').onclick = toggle; $('again').onclick = () => { t = 0; setPlaying(true); };
$('stage').addEventListener('click', (e) => { if (e.target !== scrub && !ambient && $('start').hidden && $('setup').hidden && $('names').hidden && $('work').hidden && $('ready').hidden) toggle(); });
$('color').onchange = (e) => { by = +(e.target as HTMLSelectElement).value as ColorBy; view.setColor(by); };
scrub.oninput = () => { if (film) { t = film.timeOfDate(Date.UTC(yearNo, 0, 1) + +scrub.value * 864e5); wake(); } };
$('close').onclick = () => { setPlaying(false); show(isSample ? 'start' : 'setup'); };
for (const e of ['pointermove', 'pointerdown', 'keydown']) addEventListener(e, wake);
addEventListener('keydown', (e) => {
  if ($('controls').hidden || !film || /INPUT|SELECT|BUTTON/.test((e.target as HTMLElement).tagName) || $<HTMLDialogElement>('savebox').open) return;
  if (e.key === ' ') { e.preventDefault(); toggle(); } if (e.key === 'ArrowRight') t = Math.min(film.dur, t + 2); if (e.key === 'ArrowLeft') t = Math.max(0, t - 2);
});

// Phones block downloads that start by themselves after a long wait, so the finished video waits here for a tap
let debugRange: [number, number] | undefined, readyUrl = '', unsaved = false;
addEventListener('beforeunload', (e) => { if (saving || unsaved) e.preventDefault(); });
function showReady({ blob, ext }: { blob: Blob; ext: string }) {
  URL.revokeObjectURL(readyUrl); readyUrl = URL.createObjectURL(blob);
  const name = `yearline-${yearNo}.${ext}`, file = new File([blob], name, { type: blob.type }), link = $<HTMLAnchorElement>('keep'), film = $<HTMLVideoElement>('preview');
  film.src = readyUrl; link.href = readyUrl; link.download = name; link.textContent = 'Save to this device';
  $('readynote').textContent = `${name}, ${blob.size < 1e6 ? '1' : Math.round(blob.size / 1e6)} MB`; $('keephelp').textContent = 'It isn’t saved yet. Leaving this page or making a new film discards it.';
  $('share').hidden = !navigator.canShare?.({ files: [file] });
  $('share').onclick = () => navigator.share({ files: [file] }).then(() => { unsaved = false; }).catch((e) => { if (e.name !== 'AbortError') $('keephelp').textContent = 'Sharing didn’t work here. Save the video, then share it from your gallery.'; });
  unsaved = true; $('lastvideo').hidden = false;
  link.onclick = () => { unsaved = false; link.textContent = 'Save again'; $('keephelp').textContent = 'Saving to your downloads folder. On a phone, look in Files or your gallery.'; };
  show('ready'); $('ready').scrollTop = 0;
}
$('readyback').onclick = () => { $<HTMLVideoElement>('preview').pause(); show(null); };
$('shapes').innerHTML = Object.entries(SHAPES).map(([k, s], i) => `<label><input type="radio" name="shape" value="${k}" ${i ? '' : 'checked'}><span>${s.name}</span></label>`).join('');
// Music: four built-in songs or a file of your own, with a listen button for each
let own: AudioBuffer | null = null, ownUrl = '', heard = ''; const player = new Audio();
const songRow = (id: string, title: string, note: string, listen: boolean) => `<div class="song"><label><input type="radio" name="song" value="${id}" ${id === TRACKS[0].id ? 'checked' : ''}><span><b>${title}</b><small>${note}</small></span></label>${listen ? `<button type="button" class="hear" data-id="${id}" aria-label="Listen to ${title}">${ICON.play}</button>` : ''}</div>`;
$('songs').innerHTML = TRACKS.map((s) => songRow(s.id, s.title, `${s.mood}, by ${s.by}`, true)).join('') + songRow('own', 'Your own music', 'Choose an audio file', true) + songRow('none', 'No music', '', false);
const hush = () => { player.pause(); heard = ''; document.querySelectorAll('.hear').forEach((b) => (b.innerHTML = ICON.play)); };
player.onended = hush;
$('songs').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('.hear'); if (!b) return;
  const id = b.dataset.id!, again = heard === id; hush(); if (again) return;
  if (id === 'own' && !own) return $('ownfile').click();
  player.src = id === 'own' ? ownUrl : trackUrl(id); heard = id; b.innerHTML = ICON.pause; player.play().catch(() => { if (heard === id) hush(); });
});
const pickSong = (id: string) => (document.querySelector<HTMLInputElement>(`input[name=song][value=${id}]`)!.checked = true);
$('songs').addEventListener('change', () => { if (document.querySelector<HTMLInputElement>('input[name=song]:checked')!.value === 'own' && !own) $('ownfile').click(); });
$('ownfile').addEventListener('cancel', () => { if (!own) pickSong(TRACKS[0].id); });
$<HTMLInputElement>('ownfile').onchange = async (e) => {
  const input = e.target as HTMLInputElement, f = input.files?.[0], note = $('ownnote'), label = document.querySelector('input[value=own] + span small')!; if (!f) return;
  note.hidden = true; hush();
  try { own = await decode(await f.arrayBuffer()); URL.revokeObjectURL(ownUrl); ownUrl = URL.createObjectURL(f); label.textContent = f.name; pickSong('own'); note.textContent = 'Use music you have the right to share. YouTube and other sites may mute or claim commercial songs.'; }
  catch { own = null; label.textContent = 'Choose an audio file'; pickSong(TRACKS[0].id); note.textContent = 'This browser can’t read that audio file. Try an MP3, M4A or WAV.'; }
  note.hidden = false; input.value = '';
};

// The export guide opens on the phone you're holding
const guide = $<HTMLDialogElement>('guide');
const phone = (p: string) => { $('android').hidden = p !== 'android'; $('iphone').hidden = p !== 'iphone'; document.querySelector<HTMLInputElement>(`input[name=phone][value=${p}]`)!.checked = true; };
phone(/iPhone|iPad/.test(navigator.userAgent) ? 'iphone' : 'android');
guide.addEventListener('change', (e) => phone((e.target as HTMLInputElement).value));
$('howto').onclick = () => guide.showModal(); $('guideclose').onclick = () => guide.close();
$('guidepick').onclick = () => { guide.close(); $('file').click(); };
guide.addEventListener('close', () => $<HTMLVideoElement>('lesson').pause());
guide.addEventListener('click', (e) => { if (e.target === guide) guide.close(); });

$('filetype').addEventListener('change', () => ($('filenote').hidden = !document.querySelector<HTMLInputElement>('input[name=file][value=small]')!.checked));
if ('VideoEncoder' in window) void canEncodeSmallest('wide').then((ok) => ($('filetype').hidden = !ok));
$('save').onclick = () => { setPlaying(false); $<HTMLDialogElement>('savebox').returnValue = ''; $<HTMLDialogElement>('savebox').showModal(); };
$('savebox').addEventListener('close', async () => {
  hush();
  if ($<HTMLDialogElement>('savebox').returnValue === 'last') return show('ready');
  if ($<HTMLDialogElement>('savebox').returnValue !== 'go' || !film) return;
  const shape = document.querySelector<HTMLInputElement>('input[name=shape]:checked')!.value as keyof typeof SHAPES;
  const pick = document.querySelector<HTMLInputElement>('input[name=song]:checked')!.value;
  abort = new AbortController(); $('worktitle').textContent = 'Saving your video'; $('skip').textContent = 'Cancel'; $('skip').hidden = false; $('bar').setAttribute('value', '0'); $('worknote').textContent = 'Loading the map'; show('work');
  const t0 = Date.now(); let note = '', finished: { blob: Blob; ext: string } | null = null;
  // a phone that goes to sleep stops rendering
  let awake: WakeLockSentinel | null | undefined; saving = true;
  const stayAwake = async () => { if (!document.hidden) awake = await navigator.wakeLock?.request('screen').catch(() => null); };
  await stayAwake(); document.addEventListener('visibilitychange', stayAwake); // the browser drops the lock whenever you switch apps
  try {
    if (!(await canSave(shape))) throw new Error('no-encoder');
    let song: AudioBuffer | null = null; const cancelled = new Promise<null>((ok) => abort!.signal.addEventListener('abort', () => ok(null)));
    if (pick !== 'none') { try { song = pick === 'own' ? own : await Promise.race([cancelled, fetch(trackUrl(pick), { signal: abort.signal }).then((r) => r.arrayBuffer()).then(decode)]); } catch { if (!abort.signal.aborted) throw new Error('music'); } }
    const r = abort.signal.aborted ? null : await saveVideo(film, length, by, shape, (f) => { $<HTMLProgressElement>('bar').value = f; const left = ((Date.now() - t0) / f) * (1 - f) / 60e3; $('worknote').textContent = f > 0.03 ? `${Math.round(f * 100)}%, about ${Math.max(1, Math.ceil(left))} min left` : 'Starting'; }, abort.signal, 30, debugRange, song, document.querySelector<HTMLInputElement>('input[name=file][value=small]')!.checked);
    if (r) finished = r;
  } catch (x) { note = (x as Error).message === 'music' ? 'The music didn’t load. Check your connection, or save without music.' : (x as Error).message === 'no-encoder' ? 'This browser can’t make video files. Open Yearline in a current version of Chrome, Edge or Safari.' : 'The video stopped before it finished. Close other heavy tabs and try again.'; console.error(x); }
  abort = null; saving = false; document.removeEventListener('visibilitychange', stayAwake); void awake?.release(); if (finished) return showReady(finished); if (note) { $('worktitle').textContent = 'Video not saved'; $('worknote').textContent = note; $('bar').setAttribute('value', '0'); $('skip').textContent = 'Back to the film'; $('skip').onclick = () => { $('skip').onclick = () => abort?.abort(); show(null); }; } else show(null);
});

// Behind the start screen: the sample year, finished
size(); show('start'); requestAnimationFrame(frame);
sampleData.then(async (tl) => { if (ticket) return; const n = years(tl)[0].year, f = makeFilm(findJourneys(pickYear(tl, n)), n, box(), 60); await view.setFilm(f); if (!ticket) { film = f; t = f.dur - 0.5; } });
void document.fonts.load('600 20px "Overpass Variable"');
if (import.meta.env.DEV || location.hash === '#debug') Object.assign(window, { yl: { get film() { return film; }, get t() { return t; }, set t(v: number) { t = v; }, view, saveVideo, setPlaying, pause: (v: boolean) => (saving = v), cut: (r?: [number, number]) => (debugRange = r) } });
