// THE JOB LIST'S OWN ARITHMETIC (2026-12-25, his desk layout of 2026-12-24): which jobs a set of filters leaves,
// in what order, under which columns, and the same list as an Excel file. The page draws what this answers, and
// scripts/check-desk-view.mjs holds it without a browser. A job here is one row of the desk's `list` answer.
import { storeZip } from './draft-export.js';

/** Every column the list can show, in the order it starts in. `of` is what it sorts by, `down` starts highest first. */
export const COLUMNS = [
  { id: 'fit', name: 'Fit', hint: 'The board’s fit score, 0 to 100', of: (j) => j.s || 0, down: true, fixed: true },
  { id: 'job', name: 'Job', hint: 'The title and the employer', of: (j) => `${j.t || ''} ${j.c || ''}`.toLowerCase(), fixed: true },
  { id: 'stands', name: 'Where it stands, and why', hint: 'Its step, and the reason it is there', of: (j, rank) => rank[j.at] ?? 99, fixed: true },
  { id: 'pay', name: 'Pay', hint: 'The pay as listed; it sorts by the low end', of: (j) => j.yn ?? -1, text: (j) => j.y || 'Not listed', cell: (j) => j.yn ?? '', down: true },
  { id: 'place', name: 'Place', hint: 'Where the posting says it is', of: (j) => (j.p || '').toLowerCase(), text: (j) => j.p || '' },
  { id: 'system', name: 'Job system', hint: 'The hiring system its link is on, which decides whether Scout can fill its form', of: (j) => (j.sy || '~').toLowerCase(), text: (j) => j.sy || 'Not read yet' },
  { id: 'seen', name: 'First seen', hint: 'The day the desk first filed it', of: (j) => j.f || '', text: (j) => j.f || '', down: true },
  { id: 'wait', name: 'Waiting', hint: 'How many days it has waited on you', of: (j) => j.wait ?? -1, text: (j) => (j.wait == null ? '' : waited(j.wait)), cell: (j) => j.wait ?? '', down: true },
  { id: 'gaps', name: 'Gaps and marks', hint: 'What it asks that your record does not show yet, and what its posting leaves out', of: (j) => (j.g || []).length + (j.mk || []).length, text: (j, words = {}) => [...(j.g || []), ...(j.mk || [])].map((k) => words[k] || k).join(' · '), down: true },
  { id: 'next', name: 'Next', hint: 'The one press that moves it on', of: (j) => j.go?.say || '', fixed: true },
];
const FIXED = COLUMNS.filter((c) => c.fixed).map((c) => c.id);
export const columnOf = (id) => COLUMNS.find((c) => c.id === id);
export const waited = (n) => (n < 1 ? 'today' : `waiting ${n} day${n === 1 ? '' : 's'}`);

const day = (n) => (j, today) => Boolean(j.f) && Date.parse(`${today}T12:00:00Z`) - Date.parse(`${j.f}T12:00:00Z`) < n * 86_400_000;
const placeKind = (p) => (/\bremote\b/i.test(p || '') ? 'remote' : /\bhybrid\b/i.test(p || '') ? 'hybrid' : !p || /unverified/i.test(p) ? 'unsaid' : 'site');
/** The filters that stack, each a list of [value, its words, the test]. The job system's choices come from the jobs themselves. */
export const FILTERS = {
  score: { name: 'Any score', hint: 'Only jobs that scored this well', choices: [['90', '90 and over', (j) => j.s >= 90], ['80', '80 and over', (j) => j.s >= 80], ['65', '65 and over', (j) => j.s >= 65], ['low', 'Under 65', (j) => (j.s || 0) < 65]] },
  pay: { name: 'Any pay', hint: 'Only jobs whose listed pay starts at this', choices: [['listed', 'Pay is listed', (j) => j.yn != null], ...[100, 125, 150, 175, 200].map((k) => [String(k), `$${k}k and over`, (j) => (j.yn ?? 0) >= k * 1000]), ['none', 'No pay listed', (j) => j.yn == null]] },
  place: { name: 'Any place', hint: 'Only jobs worked this way', choices: [['remote', 'Remote', (j) => placeKind(j.p) === 'remote'], ['hybrid', 'Hybrid', (j) => placeKind(j.p) === 'hybrid'], ['site', 'In person', (j) => placeKind(j.p) === 'site'], ['unsaid', 'Place not stated', (j) => placeKind(j.p) === 'unsaid']] },
  system: { name: 'Any job system', hint: 'Only jobs whose link is on this hiring system', choices: [] },
  seen: { name: 'Any day', hint: 'Only jobs first seen this lately', choices: [['1', 'Seen today', day(1)], ['3', 'Last 3 days', day(3)], ['7', 'Last 7 days', day(7)], ['30', 'Last 30 days', day(30)]] },
};
export const systemsOf = (jobs) => [...new Set(jobs.map((j) => j.sy).filter(Boolean))].sort((a, b) => a.localeCompare(b));

export const EVERY = { step: '', q: '', score: '', pay: '', place: '', system: '', seen: '', sort: '', back: false, cols: [...FIXED] };
/** A view read back from the browser, with anything it does not know dropped, so an old one can never break the page. */
export function asView(v) {
  const out = { ...EVERY, cols: [...EVERY.cols] };
  if (!v || typeof v !== 'object') return out;
  for (const k of ['step', 'q', 'system']) if (typeof v[k] === 'string') out[k] = v[k].slice(0, 120);
  for (const [k, f] of Object.entries(FILTERS)) if (k !== 'system' && f.choices.some(([id]) => id === v[k])) out[k] = v[k];
  if (columnOf(v.sort)) { out.sort = v.sort; out.back = v.back === true; }
  const cols = Array.isArray(v.cols) ? [...new Set(v.cols)].filter(columnOf) : [];
  if (FIXED.every((id) => cols.includes(id))) out.cols = cols;
  return out;
}
export const isNarrowed = (v) => Boolean(v.step || v.q || Object.keys(FILTERS).some((k) => v[k]));

/** The jobs a view leaves. Every filter set must hold, and every word searched for must be in the title, employer or place. */
export function narrow(jobs, view, today) {
  const words = view.q.toLowerCase().split(/\s+/).filter(Boolean);
  const tests = Object.entries(FILTERS).filter(([k]) => view[k]).map(([k, f]) => (k === 'system' ? (j) => j.sy === view.system : f.choices.find(([id]) => id === view[k])[2]));
  return jobs.filter((j) => (!view.step || j.at === view.step) && tests.every((t) => t(j, today))
    && (!words.length || words.every((w) => `${j.t} ${j.c} ${j.p}`.toLowerCase().includes(w))));
}

/** Each step's place in the list: his turn first and closed last, whatever order the desk names them in. */
export const rankOf = (steps) => Object.fromEntries([...steps.filter((s) => s !== 'closed'), 'closed'].map((s, i) => [s, i]));
/** The list in order: by the column he pressed, or by step. The best score leads wherever two are level. */
export function inOrder(jobs, view, rank) {
  const c = columnOf(view.sort) || columnOf('stands');
  const way = Boolean(c.down) !== view.back ? -1 : 1;
  const by = (a, b) => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b)));
  return [...jobs].sort((a, b) => way * by(c.of(a, rank), c.of(b, rank)) || (b.s || 0) - (a.s || 0) || String(a.t).localeCompare(String(b.t)));
}
/** The next view when a column's heading is pressed: its own order, then the reverse, then back to the list's own order. */
export const pressed = (view, id) => (view.sort !== id ? { ...view, sort: id, back: false } : view.back ? { ...view, sort: '', back: false } : { ...view, back: true });
/** A column shown, hidden, or moved one place earlier. The four the list needs stay. */
export function withColumn(view, id, what) {
  const cols = [...view.cols];
  const i = cols.indexOf(id);
  if (what === 'hide') return FIXED.includes(id) || i < 0 ? view : { ...view, cols: cols.filter((c) => c !== id) };
  if (what === 'show') { if (i < 0) cols.splice(cols.at(-1) === 'next' ? cols.length - 1 : cols.length, 0, id); return { ...view, cols }; }
  if (i > 0) [cols[i - 1], cols[i]] = [cols[i], cols[i - 1]];
  return { ...view, cols };
}

/** The six parts of a job's way to being sent, each reached or not. */
export const WAY = ['found', 'read', 'written', 'at Scout', 'your tap', 'sent'];
export function wayOf(entry, job, docs) {
  const sent = entry.at === 'sent';
  const there = sent || entry.bl === 'offered';
  return [entry.n !== 1, Boolean(job.reading?.evidence), docs?.resume?.length > 0 && docs?.cover?.length > 0, there && Boolean(entry.bl), sent || (there && entry.at === 'you'), sent];
}

// ── the list as an Excel file ───────────────────────────────────────────────────────────────────
// Every word goes in as text, never as a formula, so nothing an employer wrote can run in his workbook. The one
// formula is the desk's own link, whose key is twenty letters and digits.
const xml = (s) => String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const letter = (i) => (i < 26 ? String.fromCharCode(65 + i) : letter(Math.floor(i / 26) - 1) + letter(i % 26));
/** `head` is [name, width] a column; `rows` hold numbers, text, or { url, text } for a link. */
export function toXlsx(sheet, head, rows) {
  const cell = (v, at, style = '') => (typeof v === 'number' ? `<c r="${at}"${style}><v>${v}</v></c>`
    : v?.url ? `<c r="${at}" s="2" t="str"><f>HYPERLINK("${xml(v.url)}","${xml(v.text)}")</f><v>${xml(v.text)}</v></c>`
    : `<c r="${at}"${style} t="inlineStr"><is><t xml:space="preserve">${xml(v ?? '')}</t></is></c>`);
  const line = (cells, n, style) => `<row r="${n}">${cells.map((v, i) => cell(v, `${letter(i)}${n}`, style)).join('')}</row>`;
  const span = `A1:${letter(head.length - 1)}${rows.length + 1}`;
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const pack = 'http://schemas.openxmlformats.org/package/2006';
  const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  const files = {
    '[Content_Types].xml': `<Types xmlns="${pack}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${type}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/></Types>`,
    '_rels/.rels': `<Relationships xmlns="${pack}/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="${xml(sheet)}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${pack}/relationships"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${rel}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': `<styleSheet xmlns="${main}"><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><u/><sz val="11"/><color theme="10"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf/><xf fontId="1" applyFont="1"/><xf fontId="2" applyFont="1"/></cellXfs></styleSheet>`,
    'xl/worksheets/sheet1.xml': `<worksheet xmlns="${main}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${head.map(([, w], i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${line(head.map(([n]) => n), 1, ' s="1"')}${rows.map((r, i) => line(r, i + 2)).join('')}</sheetData><autoFilter ref="${span}"/></worksheet>`,
  };
  const enc = new TextEncoder();
  return storeZip(Object.entries(files).map(([name, body]) => ({ name, data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${body}`) })));
}
/** The jobs on screen as that file: every column, whether shown or not, and a link that opens each job on the desk. */
export function jobsToXlsx(jobs, { steps, words, link }) {
  const extra = COLUMNS.filter((c) => c.text);
  const head = [['Fit', 6], ['Title', 44], ['Employer', 28], ['Where it stands', 24], ['Why', 60], ['Next step', 20], ...extra.map((c) => [c.name, c.id === 'gaps' ? 44 : c.id === 'place' ? 30 : 14]), ['On the desk', 14]];
  return toXlsx('Jobs', head, jobs.map((j) => [j.s || 0, j.t || '', j.c || '', steps[j.at]?.name || j.at, j.why || '', j.go?.say || '', ...extra.map((c) => (c.cell ? c.cell(j) : c.text(j, words))), { url: link(j.key), text: 'Open it' }]));
}

// ── every function of the desk, by name ─────────────────────────────────────────────────────────
// The find box lists these, and the browser walk holds them to the list he signed (scripts/desk-functions.json).
// `more` names the part of the More panel it is in, `tab` the part of the job's file, and `mark` the control itself.
const at = (mark) => `[data-desk="${mark}"]`;
export const FUNCTIONS = [
  { id: 'waiting', name: 'See what waits on you, with the days it has waited', words: 'your turn today cards', mark: at('turn') },
  { id: 'next', name: 'Each job’s next step as one button', words: 'action do', mark: at('next-step') },
  { id: 'funnel', name: 'Last night’s funnel, and where every strong job stands now', words: 'counts came in cut scored steps', mark: at('night') },
  { id: 'why', name: 'Why each strong job is not on its way', words: 'reason stuck stands', mark: at('row-why') },
  { id: 'release', name: 'Release a held job', words: 'apply anyway override hold', mark: at('apply-anyway'), step: 'held' },
  { id: 'soft', name: 'What the posting asks beyond your record, beside each filled form', words: 'preference soft lines gaps', tab: 'asks', mark: at('soft') },
  { id: 'file', name: 'Open a job’s whole file', words: 'read job details', mark: at('job-row') },
  { id: 'search', name: 'Search every job by title, employer or place', words: 'find look', mark: at('search') },
  { id: 'filter', name: 'Filters that stack: step, score, pay, place, system, date', words: 'narrow only show salary remote', mark: at('filters') },
  { id: 'sort', name: 'Sort by any column', words: 'order rank highest', mark: at('sort') },
  { id: 'private', name: 'Your private list', words: 'near miss missing something', mark: at('step-private') },
  { id: 'alerts', name: 'Alert jobs whose posting nobody could read', words: 'linkedin indeed mail unread', more: 'alerts', mark: at('alerts') },
  { id: 'paste', name: 'Score a posting you found', words: 'paste judge add job', mark: at('score-open') },
  { id: 'link', name: 'Give a job its employer link when the search missed it', words: 'url address not found', tab: 'posting', mark: at('link-box') },
  { id: 'stage', name: 'Move a job to any stage, or mark it applied', words: 'status interview offer rejected', mark: at('move') },
  { id: 'close', name: 'Close or reopen a job', words: 'dismiss archive', mark: at('close') },
  { id: 'bulk', name: 'Act on several jobs at once', words: 'many select tick bulk', more: 'several', mark: at('several') },
  { id: 'undo', name: 'Undo the last change', words: 'take back mistake', more: 'menu', mark: at('undo') },
  { id: 'send', name: 'Send a job to Scout yourself', words: 'hand over bot', mark: at('send-to-scout') },
  { id: 'card', name: 'Open its card in Scout', words: 'bot chat form', mark: at('open-in-scout') },
  { id: 'verdict', name: 'Teach the scorer: great fit, or not for me and why', words: 'verdict learn', tab: 'score', mark: at('verdict') },
  { id: 'reading', name: 'The reading of the posting, line by line', words: 'requirements must have evidence', tab: 'asks', mark: at('reading') },
  { id: 'trail', name: 'How the score was made', words: 'trail explain', tab: 'score', mark: at('trail') },
  { id: 'docs', name: 'Read, edit and download the résumé and letter, with every version', words: 'resume cover letter word pdf', tab: 'docs', mark: at('docs') },
  { id: 'write', name: 'Write any document now, or the whole set', words: 'draft proof answers gap sheet', tab: 'docs', mark: at('writer') },
  { id: 'brief', name: 'The employer brief and its sources', words: 'company research', tab: 'docs', mark: at('brief') },
  { id: 'posting', name: 'The posting as it was saved, and a place to paste a fuller one', words: 'job description text', tab: 'posting', mark: at('posting') },
  { id: 'sent', name: 'The exact page you approved, kept after it is sent', words: 'record proof form', tab: 'past', mark: at('sent-page') },
  { id: 'nudge', name: 'A nudge after two weeks with no reply', words: 'follow up email', tab: 'notes', mark: at('nudge') },
  { id: 'interview', name: 'An interview brief when the employer’s mail books one', words: 'prepare call', tab: 'notes', mark: at('interview-brief') },
  { id: 'notes', name: 'Your own notes, contacts and dates on a job', words: 'reminder people recruiter', tab: 'notes', mark: at('notes') },
  { id: 'past', name: 'Every change to a job, who made it and when', words: 'history stages log', tab: 'past', mark: at('stages') },
  { id: 'compare', name: 'Two jobs side by side', words: 'compare versus', more: 'compare', mark: at('compare') },
  { id: 'belt', name: 'Switch the belt on or off', words: 'pause stop start application', mark: at('belt') },
  { id: 'run', name: 'Run the hourly job now, or preview it', words: 'tonight now refresh', more: 'menu', mark: at('run') },
  { id: 'money', name: 'What the desk and Scout have spent of their limits', words: 'cost budget month', mark: at('money') },
  { id: 'health', name: 'The last run, last email, last check and mail read', words: 'status working clock', more: 'health', mark: at('health') },
  { id: 'trend', name: 'The funnel over the last 14 nights', words: 'history nights lost', more: 'trend', mark: at('trend') },
  { id: 'settings', name: 'Jobs a day, monthly cap and your standing directions', words: 'options limit direction', more: 'settings', mark: at('settings') },
  { id: 'export', name: 'Take the list out to Excel', words: 'download spreadsheet xlsx', more: 'menu', mark: at('export') },
  { id: 'copy', name: 'Copy a link that opens one job', words: 'share address', tab: 'posting', mark: at('copy-link') },
  { id: 'cols', name: 'Show, hide and order columns', words: 'table layout', more: 'cols', mark: at('cols') },
  { id: 'views', name: 'Saved views, and the last one reopened', words: 'remember filters', more: 'views', mark: at('views') },
  { id: 'findbox', name: 'Find anything (Ctrl K)', words: 'command box', mark: at('find-open') },
  { id: 'keys', name: 'Keyboard: next job, open, take its next step', words: 'shortcuts', more: 'keys', mark: at('keys') },
  { id: 'phone', name: 'Every part at phone width', words: 'mobile small screen', mark: at('jobs') },
  { id: 'hints', name: 'A hover hint on every control', words: 'help tooltip', mark: at('jobs') },
  { id: 'page90', name: 'The 90-second page and the handbook', words: 'help manual how it works', more: 'menu', mark: at('page90') },
];
/** What the find box shows for some typed words: every word must be in an entry's name or its other words, and names that open with them lead. */
export function findIn(entries, typed) {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return entries;
  const hits = entries.filter((e) => { const hay = `${e.name} ${e.words || ''}`.toLowerCase(); return words.every((w) => hay.includes(w)); });
  const lead = (e) => (e.name.toLowerCase().startsWith(words[0]) ? 0 : words.every((w) => e.name.toLowerCase().includes(w)) ? 1 : 2);
  return hits.sort((a, b) => lead(a) - lead(b));
}
