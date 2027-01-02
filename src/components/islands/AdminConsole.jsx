import { Fragment, useState, useEffect, useRef } from 'react';
import { copyFormatted, mdToPlain } from '../../lib/md-clipboard.js';
import { mdToDocx, printHtml, printPage, keywordCoverage } from '../../lib/draft-export.js';
import { WHOLE_POSTING_FROM, trustedSite } from '../../lib/posting-from.js';
import { STAGES, stageOf, isEnded } from '../../lib/desk-stages.js';
import { DESK_URL, deskLink, jobFromHash } from '../../lib/desk-links.js';
import { readFile, ACCEPT, MAX_FILES } from '../../lib/file-import.js';
import { etDay, etDayOf } from '../../../scripts/lib/et-day.mjs';
import { COLUMNS, EVERY, FILTERS, FUNCTIONS, WAY, asView, columnOf, findIn, inOrder, isNarrowed, jobsToXlsx, narrow, pressed, rankOf, systemsOf, waited, wayOf, withColumn } from '../../lib/desk-view.js';

/* ============================================================================
   AdminConsole — the private owner console (mounted on /admin). It opens on Jobs: the private job desk
   (/api/admin/desk, D93, D161), with the paste scorer behind its button. The Writer writes a résumé, cover
   letter, Upwork proposal or LinkedIn post and saves every version privately (/api/admin/resume/generate).
   Content holds the publish tabs (each an AI-assisted fetch → review → publish flow, e.g. Blog →
   /api/admin/blog/analyze → /api/admin/blog). Every group and tab mounts the first time it is opened and
   then stays mounted, hidden, so nothing typed is lost on a switch.
   Same-origin fetches, so Cloudflare Access's CF_Authorization cookie rides along
   automatically — the client never handles a token. The Worker validates,
   firewall-scans, and commits the markdown to src/content/*; CI + the safe-export
   gate do the rest (~1 min to live). Every tab has a "fill it in manually" escape,
   so publishing works even when AI drafting is unconfigured or unavailable.
   ============================================================================ */

const boxCls =
  'rounded-lg border border-line bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-faint transition-colors focus:border-line-2 focus:outline-none focus:ring-2 focus:ring-accent/40';
const inputCls = `w-full ${boxCls}`;

// Kept in sync with BLOG_SOURCES in src/data/blog.ts.
const SOURCES = [
  ['authored', 'Written here — gets its own /blog/… page'],
  ['linkedin', 'LinkedIn — syndicated (needs original URL)'],
  ['x', 'X — syndicated (needs original URL)'],
  ['press', 'Press — syndicated (needs original URL)'],
  ['external', 'External — syndicated (needs original URL)'],
];

// Kept in sync with FAVORITE_CATEGORIES + CATEGORY_META in src/data/favorites.ts.
const FAV_CATEGORIES = [
  ['ai', 'AI'],
  ['dev-tools', 'Dev tools'],
  ['docs', 'Docs & references'],
  ['infra', 'Infrastructure'],
  ['design', 'Design'],
  ['supply-chain', 'Supply chain'],
  ['reading', 'Reading'],
  ['inspiration', 'Inspiration'],
];

// Kept in sync with TIP_CATEGORIES + CATEGORY_META in src/data/tips.ts.
const TIP_CATEGORIES = [
  ['optimization', 'Optimization'],
  ['workflow', 'Workflow'],
  ['tooling', 'Tooling'],
  ['ai', 'AI'],
  ['ops', 'Ops'],
];

// Kept in sync with GLOSSARY_CATEGORIES + CATEGORY_META in src/data/glossary.ts
// (Glossary and Learn share this vocabulary).
const GLOSSARY_CAT_OPTIONS = [
  ['ai', 'AI & Machine Learning'],
  ['software', 'Software Development'],
  ['web', 'Web & Frontend'],
  ['data', 'Data & Databases'],
  ['infra', 'Infrastructure & DevOps'],
  ['security', 'Security'],
  ['systems', 'Systems & Networking'],
  ['supply-chain', 'Supply Chain & Operations'],
];

// POST JSON and normalize the outcome. Every outcome carries data.error when it failed, so a caller
// shows r.data.error and never needs to know which way it failed.
//
// A LAPSED SIGN-IN (Mistake-class: a-lapsed-sign-in-read-as-a-network-error). Cloudflare Access answers
// a signed-out request with a redirect to its own sign-in host, which sends no CORS header, so a
// followed fetch THREW and the console said "Network error" (2026-11-01, his revise of "add grunts to
// projects"). With redirect: 'manual' the redirect comes back as an opaque answer instead, and
// X-Requested-With asks Access for a plain 401 instead of the redirect; either is read as signed out.
// The page then shows one sign-in link that opens in a new tab, so nothing on screen is lost.
const SIGNED_OUT = 'admin:signed-out';
const SIGNED_IN = 'admin:signed-in';
const SIGNED_OUT_SAYS = 'Your sign-in has lapsed, so this was not sent. Use “Sign in again” at the top of the page, then press the button again. Everything on this page is kept.';
const say = (name) => { try { window.dispatchEvent(new Event(name)); } catch { /* no window in a test */ } };
async function postJson(endpoint, payload, { onProgress } = {}) {
  let res;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify(payload),
    });
  } catch {
    return { networkError: true, data: { error: 'The request did not reach the site: the connection failed. Check the connection and press the button again.' } };
  }
  if (res.type === 'opaqueredirect' || (res.status === 401 && /cloudflare-access/i.test(res.headers.get('www-authenticate') || ''))) {
    say(SIGNED_OUT);
    return { sessionExpired: true, status: res.status, data: { error: SIGNED_OUT_SAYS } };
  }
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/x-ndjson')) { say(SIGNED_IN); return readProgress(res, onProgress); }
  if (!ct.includes('application/json')) {
    return { unexpected: true, status: res.status, data: { error: `The server sent an unexpected reply (${res.status}). Try again; if it repeats, reload the page.` } };
  }
  say(SIGNED_IN);
  let data = {};
  try { data = await res.json(); } catch { return { status: res.status, data: { error: `The server's answer could not be read (${res.status}). Try again.` } }; }
  return { ok: res.ok, status: res.status, data };
}

// The writer's progress stream: one JSON object a line, progress lines while the model works, then
// one result line with the status and body a plain answer would have had.
async function readProgress(res, onProgress) {
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  let last = null;
  const take = (line) => {
    if (!line.trim()) return;
    let o;
    try { o = JSON.parse(line); } catch { return; }
    if (o.progress) onProgress?.(o.progress);
    else if ('result' in o) last = o;
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (value) buf += value;
      let cut;
      while ((cut = buf.indexOf('\n')) >= 0) { take(buf.slice(0, cut)); buf = buf.slice(cut + 1); }
      if (done) break;
    }
    take(buf);
  } catch {
    return { networkError: true, data: { error: 'The connection dropped while the writer was working, so this run was lost. Press the button again.' } };
  }
  if (!last) return { unexpected: true, status: res.status, data: { error: 'The writer stopped answering before it finished. Press the button again.' } };
  return { ok: last.status < 400, status: last.status, data: last.result || {} };
}
// "Revising… 1:42 · writing, 2,310 characters" from one progress line.
function progressSays(verb, p) {
  if (!p) return `${verb}…`;
  const s = Number(p.seconds) || 0;
  const clock = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const what = p.phase === 'writing' ? `writing, ${Number(p.chars || 0).toLocaleString()} characters` : p.phase === 'thinking' ? 'thinking' : 'starting';
  // A run of several calls names its step (D137), such as "reading the posting" or "second read".
  const step = p.step && !(p.step === 'writing' && p.phase === 'writing') ? ` · ${p.step}` : '';
  return `${verb}… ${clock}${step} · ${what}`;
}

// The one sign-in link, shown at the top of the console while a request has found the sign-in lapsed.
// It opens in a NEW tab: signing in there renews the cookie this page uses, and this page keeps every
// draft, edit and box exactly as it was.
function SignInAgain({ onDismiss }) {
  return (
    <div className="sticky top-2 z-10 mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-down/40 bg-canvas p-3 text-sm text-down shadow-sm" role="alert" data-admin="signed-out">
      <span>Your sign-in has lapsed. Nothing on this page is lost.</span>
      <a href="/admin/" target="_blank" rel="noopener" className="btn btn-primary" data-admin="sign-in-again"
        title="Opens the sign-in in a new tab. Sign in there, come back to this tab, and press your button again; this page keeps your work.">
        Sign in again
      </a>
      <button onClick={onDismiss} className="text-xs text-cyan-deep" title="Hides this notice; it comes back if the next request also finds you signed out">Hide</button>
    </div>
  );
}

function Field({ label, hint, children }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="mono-label">
        {label}
        {hint && <span className="ml-1.5 normal-case tracking-normal text-ink-faint">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

function Counter({ value, min, max }) {
  const n = (value || '').length;
  const ok = n >= (min || 0) && n <= max;
  return (
    <span className={`text-xs ${ok ? 'text-ink-faint' : 'text-down'}`}>
      {n}
      {min ? `/${min}–${max}` : `/${max}`}
    </span>
  );
}

function Warnings({ items }) {
  if (!items || items.length === 0) return null;
  return (
    <ul className="rounded-lg border border-down/40 bg-down/5 p-3 text-xs text-down">
      {items.map((w, i) => <li key={i}>• {w}</li>)}
    </ul>
  );
}

function Result({ result, onReset }) {
  if (result.ok) {
    return (
      <div className="panel flex flex-col items-start gap-3 p-6" role="status" aria-live="polite">
        <span className="mono-label text-up">Committed</span>
        <p className="text-sm text-ink-muted">
          <strong className="text-ink">{result.data.deployNote}</strong>{' '}
          {result.data.draft ? '(saved as a draft — hidden in production until you unset draft.) ' : ''}
          <code className="text-xs text-ink-faint">{result.data.path}</code>
        </p>
        {result.data.commitUrl && (
          <a href={result.data.commitUrl} target="_blank" rel="noopener" className="text-sm font-medium text-cyan-deep">
            View commit → watch the deploy
          </a>
        )}
        <button onClick={onReset} className="btn btn-secondary mt-1">Publish another</button>
      </div>
    );
  }
  return (
    <div className="panel p-6" role="alert">
      <p className="mono-label text-down">Not published</p>
      <p className="mt-2 text-sm text-ink-muted">
        {result.data?.error || `Something went wrong (${result.status}).`}
      </p>
      <button onClick={onReset} className="btn btn-secondary mt-3">Back</button>
    </div>
  );
}

/* ── Blog tab ───────────────────────────────────────────────────────────────
   Two-mode intake: "From a link" drafts an ORIGINAL post that cites the source;
   "My own words" keeps your body verbatim and only fills the metadata. Both
   publish via POST /api/admin/blog. Every entry gets its own /blog/… page. */
function emptyPost() {
  return { title: '', description: '', bodyText: '', source: 'authored', sourceUrl: '', tags: '', slug: '', publishedAt: '', draft: false };
}
function BlogTab() {
  const [phase, setPhase] = useState('input'); // input | analyzing | draft | publishing | done
  const [mode, setMode] = useState('source');  // source | own
  const [src, setSrc] = useState({ url: '', text: '' });
  const [draft, setDraft] = useState(emptyPost());
  const [warnings, setWarnings] = useState([]);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [dragOver, setDragOver] = useState(false);
  const setD = (k) => (e) => setDraft((s) => ({ ...s, [k]: e.target?.type === 'checkbox' ? e.target.checked : e.target.value }));

  const analyze = async () => {
    setError('');
    if (mode === 'source' && !src.url.trim() && !src.text.trim()) { setError('Paste a URL to draft from, or paste the source text.'); return; }
    if (mode === 'own' && !src.text.trim()) { setError('Paste your post text.'); return; }
    setPhase('analyzing');
    const r = await postJson('/api/admin/blog/analyze', { url: src.url.trim(), text: src.text.trim(), mode });
    if (!r.ok) { setError(r.data?.error || 'Drafting failed.'); setPhase('input'); return; }
    const d = r.data.draft;
    setDraft({
      title: d.title || '', description: d.description || '', bodyText: d.bodyText || '',
      source: d.source || 'authored', sourceUrl: d.sourceUrl || '',
      tags: (d.tags || []).join(', '), slug: r.data.suggestedSlug || '', publishedAt: '', draft: false,
    });
    setWarnings(r.data.warnings || []);
    setPhase('draft');
  };

  const startManual = () => {
    setError('');
    setDraft({ ...emptyPost(), sourceUrl: src.url.trim(), bodyText: src.text.trim() });
    setWarnings([]);
    setPhase('draft');
  };

  const onDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (!file || !/\.(md|markdown|txt)$/i.test(file.name)) return;
    const reader = new FileReader();
    reader.onload = () => setDraft((s) => ({ ...s, bodyText: String(reader.result || '') }));
    reader.readAsText(file);
  };

  const publish = async () => {
    setError('');
    setPhase('publishing');
    const payload = {
      title: draft.title, description: draft.description, bodyText: draft.bodyText,
      source: draft.source, sourceUrl: draft.sourceUrl.trim(),
      tags: draft.tags.split(',').map((t) => t.trim()).filter(Boolean),
      slug: draft.slug.trim(), publishedAt: draft.publishedAt.trim(), draft: draft.draft,
    };
    const r = await postJson('/api/admin/blog', payload);
    if (r.ok) { setResult(r); setPhase('done'); return; }
    setError(r.data?.error || `Publish failed${r.status ? ` (${r.status})` : ''}.`);
    setPhase('draft');
  };

  const reset = () => { setPhase('input'); setMode('source'); setSrc({ url: '', text: '' }); setDraft(emptyPost()); setWarnings([]); setError(''); setResult(null); };

  if (phase === 'done') return <Result result={result} onReset={reset} />;

  if (phase === 'input' || phase === 'analyzing') {
    return (
      <div className="flex flex-col gap-6">
        <div className="flex gap-2" role="tablist" aria-label="Draft mode">
          {[['source', 'From a link'], ['own', 'My own words']].map(([k, label]) => (
            <button
              key={k}
              role="tab"
              aria-selected={mode === k}
              onClick={() => setMode(k)}
              className={`rounded-lg border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                mode === k ? 'border-accent bg-accent/10 text-ink' : 'border-line bg-surface text-ink-muted hover:border-line-2'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <p className="text-sm leading-relaxed text-ink-muted">
          {mode === 'source'
            ? 'Paste a link to something you found. It gets fetched and drafted into an original post in your voice — citing the source, never copying it — for you to edit before it publishes.'
            : 'Paste your own post (a LinkedIn or X note). Your words stay verbatim; the AI just fills in a title, excerpt, and tags. Add the original URL to link the card out to it.'}
        </p>

        <Field label={mode === 'source' ? 'Source URL' : 'Original URL'} hint={mode === 'own' ? '(optional — the post you’re linking out to)' : undefined}>
          <input value={src.url} onChange={(e) => setSrc((s) => ({ ...s, url: e.target.value }))} placeholder="https://…" className={inputCls} />
        </Field>
        <Field
          label={mode === 'source' ? 'Or paste the source text' : 'Your post text'}
          hint={mode === 'source' ? '(fallback for paywalled / bot-walled pages)' : undefined}
        >
          <textarea rows={6} value={src.text} onChange={(e) => setSrc((s) => ({ ...s, text: e.target.value }))} className={inputCls} />
        </Field>

        {error && <p className="text-sm text-down" role="alert">{error}</p>}

        <div className="flex items-center gap-4">
          <button onClick={analyze} disabled={phase === 'analyzing'} className="btn btn-primary disabled:opacity-60">
            {phase === 'analyzing' ? 'Working…' : mode === 'source' ? 'Draft with AI' : 'Generate fields'}
          </button>
          <button type="button" onClick={startManual} className="text-xs text-cyan-deep">or fill it in manually →</button>
        </div>
      </div>
    );
  }

  // draft | publishing
  const syndicated = draft.source !== 'authored';
  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <p className="mono-label text-up">Review the post</p>
        <button onClick={() => setPhase('input')} className="text-xs text-cyan-deep">← start over</button>
      </div>

      <Warnings items={warnings} />

      <Field label={<>Title <Counter value={draft.title} max={100} /></>}>
        <input value={draft.title} onChange={setD('title')} className={inputCls} />
      </Field>

      <Field label={<>Excerpt / meta description <Counter value={draft.description} max={200} /></>}>
        <textarea rows={2} value={draft.description} onChange={setD('description')} className={inputCls} />
      </Field>

      <Field label="Body" hint="(markdown — drag a .md/.txt file onto the box to replace)">
        <textarea
          rows={12}
          value={draft.bodyText}
          onChange={setD('bodyText')}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
          className={`${inputCls} font-mono ${dragOver ? 'ring-2 ring-accent/60' : ''}`}
        />
      </Field>

      <Field label="Source">
        <select value={draft.source} onChange={setD('source')} className={inputCls}>
          {SOURCES.map(([k, label]) => (
            <option key={k} value={k}>{label}</option>
          ))}
        </select>
      </Field>

      <Field label="Original URL" hint={syndicated ? '(required for a syndicated post)' : '(optional)'}>
        <input value={draft.sourceUrl} onChange={setD('sourceUrl')} placeholder="https://www.linkedin.com/posts/…" className={inputCls} />
      </Field>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Tags" hint="(comma-separated)">
          <input value={draft.tags} onChange={setD('tags')} placeholder="mrp, building-in-public" className={inputCls} />
        </Field>
        <Field label="Slug" hint="(optional — defaults to a slug of the title)">
          <input value={draft.slug} onChange={setD('slug')} placeholder="lowercase-with-hyphens" className={inputCls} />
        </Field>
      </div>

      <Field label="Published at" hint="(optional — defaults to now, ET)">
        <input value={draft.publishedAt} onChange={setD('publishedAt')} placeholder="2026-07-07T14:32:00-04:00" className={inputCls} />
      </Field>

      <label className="flex items-center gap-2.5 text-sm text-ink-muted">
        <input type="checkbox" checked={draft.draft} onChange={setD('draft')} className="h-4 w-4 rounded border-line" />
        Save as draft (commits, but hidden in production until you unset it)
      </label>

      {error && <p className="text-sm text-down" role="alert">{error}</p>}

      <div className="flex items-center gap-4">
        <button onClick={publish} disabled={phase === 'publishing'} className="btn btn-primary disabled:opacity-60">
          {phase === 'publishing' ? 'Publishing…' : 'Publish post'}
        </button>
        <span className="text-xs text-ink-faint">Firewall-checked, then committed. Live ~1 min after.</span>
      </div>
    </div>
  );
}

/* ── Tips & Tricks tab ───────────────────────────────────────────────────────
   Same two-mode intake as Blog, but a category (not a source) and no link-out
   URL. Defaults to "My own words" — most tips are Ian's. Publishes via POST
   /api/admin/tips; every tip gets its own /tips/… page. */
function emptyTip() {
  return { title: '', description: '', bodyText: '', category: 'workflow', tags: '', slug: '', publishedAt: '', draft: false };
}
function TipsTab() {
  const [phase, setPhase] = useState('input'); // input | analyzing | draft | publishing | done
  const [mode, setMode] = useState('own');     // own | source
  const [src, setSrc] = useState({ url: '', text: '' });
  const [draft, setDraft] = useState(emptyTip());
  const [warnings, setWarnings] = useState([]);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [dragOver, setDragOver] = useState(false);
  const setD = (k) => (e) => setDraft((s) => ({ ...s, [k]: e.target?.type === 'checkbox' ? e.target.checked : e.target.value }));

  const analyze = async () => {
    setError('');
    if (mode === 'source' && !src.url.trim() && !src.text.trim()) { setError('Paste a URL to draft from, or paste the source text.'); return; }
    if (mode === 'own' && !src.text.trim()) { setError('Paste your tip text.'); return; }
    setPhase('analyzing');
    const r = await postJson('/api/admin/tips/analyze', { url: src.url.trim(), text: src.text.trim(), mode });
    if (!r.ok) { setError(r.data?.error || 'Drafting failed.'); setPhase('input'); return; }
    const d = r.data.draft;
    setDraft({
      title: d.title || '', description: d.description || '', bodyText: d.bodyText || '',
      category: d.category || 'workflow', tags: (d.tags || []).join(', '),
      slug: r.data.suggestedSlug || '', publishedAt: '', draft: false,
    });
    setWarnings(r.data.warnings || []);
    setPhase('draft');
  };

  const startManual = () => {
    setError('');
    setDraft({ ...emptyTip(), bodyText: src.text.trim() });
    setWarnings([]);
    setPhase('draft');
  };

  const onDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (!file || !/\.(md|markdown|txt)$/i.test(file.name)) return;
    const reader = new FileReader();
    reader.onload = () => setDraft((s) => ({ ...s, bodyText: String(reader.result || '') }));
    reader.readAsText(file);
  };

  const publish = async () => {
    setError('');
    setPhase('publishing');
    const payload = {
      title: draft.title, description: draft.description, bodyText: draft.bodyText, category: draft.category,
      tags: draft.tags.split(',').map((t) => t.trim()).filter(Boolean),
      slug: draft.slug.trim(), publishedAt: draft.publishedAt.trim(), draft: draft.draft,
    };
    const r = await postJson('/api/admin/tips', payload);
    if (r.ok) { setResult(r); setPhase('done'); return; }
    setError(r.data?.error || `Publish failed${r.status ? ` (${r.status})` : ''}.`);
    setPhase('draft');
  };

  const reset = () => { setPhase('input'); setMode('own'); setSrc({ url: '', text: '' }); setDraft(emptyTip()); setWarnings([]); setError(''); setResult(null); };

  if (phase === 'done') return <Result result={result} onReset={reset} />;

  if (phase === 'input' || phase === 'analyzing') {
    return (
      <div className="flex flex-col gap-6">
        <div className="flex gap-2" role="tablist" aria-label="Draft mode">
          {[['own', 'My own words'], ['source', 'From a link']].map(([k, label]) => (
            <button
              key={k}
              role="tab"
              aria-selected={mode === k}
              onClick={() => setMode(k)}
              className={`rounded-lg border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                mode === k ? 'border-accent bg-accent/10 text-ink' : 'border-line bg-surface text-ink-muted hover:border-line-2'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <p className="text-sm leading-relaxed text-ink-muted">
          {mode === 'own'
            ? 'Write the tip in your own words. Your text stays verbatim; the AI just fills in a title, excerpt, category, and tags.'
            : 'Paste a link to something you found. It gets fetched and distilled into one actionable tip in your voice — citing the source, never copying it — for you to edit before it publishes.'}
        </p>

        {mode === 'source' && (
          <Field label="Source URL">
            <input value={src.url} onChange={(e) => setSrc((s) => ({ ...s, url: e.target.value }))} placeholder="https://…" className={inputCls} />
          </Field>
        )}
        <Field
          label={mode === 'own' ? 'Your tip text' : 'Or paste the source text'}
          hint={mode === 'source' ? '(fallback for paywalled / bot-walled pages)' : undefined}
        >
          <textarea rows={6} value={src.text} onChange={(e) => setSrc((s) => ({ ...s, text: e.target.value }))} className={inputCls} />
        </Field>

        {error && <p className="text-sm text-down" role="alert">{error}</p>}

        <div className="flex items-center gap-4">
          <button onClick={analyze} disabled={phase === 'analyzing'} className="btn btn-primary disabled:opacity-60">
            {phase === 'analyzing' ? 'Working…' : mode === 'own' ? 'Generate fields' : 'Draft with AI'}
          </button>
          <button type="button" onClick={startManual} className="text-xs text-cyan-deep">or fill it in manually →</button>
        </div>
      </div>
    );
  }

  // draft | publishing
  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <p className="mono-label text-up">Review the tip</p>
        <button onClick={() => setPhase('input')} className="text-xs text-cyan-deep">← start over</button>
      </div>

      <Warnings items={warnings} />

      <Field label={<>Title <Counter value={draft.title} max={100} /></>}>
        <input value={draft.title} onChange={setD('title')} className={inputCls} />
      </Field>

      <Field label={<>Excerpt / meta description <Counter value={draft.description} max={200} /></>}>
        <textarea rows={2} value={draft.description} onChange={setD('description')} className={inputCls} />
      </Field>

      <Field label="Body" hint="(markdown — drag a .md/.txt file onto the box to replace)">
        <textarea
          rows={12}
          value={draft.bodyText}
          onChange={setD('bodyText')}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
          className={`${inputCls} font-mono ${dragOver ? 'ring-2 ring-accent/60' : ''}`}
        />
      </Field>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Category">
          <select value={draft.category} onChange={setD('category')} className={inputCls}>
            {TIP_CATEGORIES.map(([k, label]) => (
              <option key={k} value={k}>{label}</option>
            ))}
          </select>
        </Field>
        <Field label="Tags" hint="(comma-separated)">
          <input value={draft.tags} onChange={setD('tags')} placeholder="ai, cost, safety" className={inputCls} />
        </Field>
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Slug" hint="(optional — defaults to a slug of the title)">
          <input value={draft.slug} onChange={setD('slug')} placeholder="lowercase-with-hyphens" className={inputCls} />
        </Field>
        <Field label="Published at" hint="(optional — defaults to now, ET)">
          <input value={draft.publishedAt} onChange={setD('publishedAt')} placeholder="2026-07-07T14:32:00-04:00" className={inputCls} />
        </Field>
      </div>

      <label className="flex items-center gap-2.5 text-sm text-ink-muted">
        <input type="checkbox" checked={draft.draft} onChange={setD('draft')} className="h-4 w-4 rounded border-line" />
        Save as draft (commits, but hidden in production until you unset it)
      </label>

      {error && <p className="text-sm text-down" role="alert">{error}</p>}

      <div className="flex items-center gap-4">
        <button onClick={publish} disabled={phase === 'publishing'} className="btn btn-primary disabled:opacity-60">
          {phase === 'publishing' ? 'Publishing…' : 'Publish tip'}
        </button>
        <span className="text-xs text-ink-faint">Firewall-checked, then committed. Live ~1 min after.</span>
      </div>
    </div>
  );
}

/* ── Signal tab ─────────────────────────────────────────────────────────────
   A curated link + a why-it-matters note. Paste a URL (or the article text) → AI
   drafts a headline + note → review → publish via POST /api/admin/news/publish. */
function emptySignal() {
  return { title: '', url: '', source: '', summary: '', tags: '', image: '', slug: '', pinnedAt: '', pinned: false };
}
function SignalTab() {
  const [phase, setPhase] = useState('input');
  const [src, setSrc] = useState({ url: '', text: '' });
  const [draft, setDraft] = useState(emptySignal());
  const [warnings, setWarnings] = useState([]);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const setD = (k) => (e) => setDraft((s) => ({ ...s, [k]: e.target?.type === 'checkbox' ? e.target.checked : e.target.value }));

  const analyze = async () => {
    setError('');
    if (!src.url.trim() && !src.text.trim()) { setError('Paste a URL or the article text.'); return; }
    setPhase('analyzing');
    const r = await postJson('/api/admin/news/analyze', { url: src.url.trim(), text: src.text.trim() });
    if (!r.ok) { setError(r.data?.error || 'Analysis failed.'); setPhase('input'); return; }
    const d = r.data.draft;
    setDraft({
      title: d.title || '', url: d.url || src.url.trim(), source: d.source || '', summary: d.summary || '',
      tags: (d.tags || []).join(', '), image: '', slug: r.data.suggestedSlug || '', pinnedAt: '', pinned: false,
    });
    setWarnings(r.data.warnings || []);
    setPhase('draft');
  };

  const startManual = () => {
    setError('');
    setDraft({ ...emptySignal(), url: src.url.trim() });
    setWarnings([]);
    setPhase('draft');
  };

  const publish = async () => {
    setError('');
    setPhase('publishing');
    const payload = {
      title: draft.title, url: draft.url.trim(), source: draft.source.trim(), summary: draft.summary,
      tags: draft.tags.split(',').map((t) => t.trim()).filter(Boolean),
      image: draft.image.trim(), slug: draft.slug.trim(), pinnedAt: draft.pinnedAt.trim(), pinned: draft.pinned,
    };
    const r = await postJson('/api/admin/news/publish', payload);
    if (r.ok) { setResult(r); setPhase('done'); return; }
    setError(r.data?.error || `Publish failed${r.status ? ` (${r.status})` : ''}.`);
    setPhase('draft');
  };

  const reset = () => { setPhase('input'); setSrc({ url: '', text: '' }); setDraft(emptySignal()); setWarnings([]); setError(''); setResult(null); };

  if (phase === 'done') return <Result result={result} onReset={reset} />;

  if (phase === 'input' || phase === 'analyzing') {
    return (
      <div className="flex flex-col gap-6">
        <p className="text-sm leading-relaxed text-ink-muted">
          Paste a link to an article worth keeping. It gets fetched and drafted into a headline plus a
          short note on why it matters — for you to review and edit before it lands on the Signal board.
        </p>
        <Field label="Article URL">
          <input value={src.url} onChange={(e) => setSrc((s) => ({ ...s, url: e.target.value }))} placeholder="https://…" className={inputCls} />
        </Field>
        <Field label="Or paste the article text" hint="(fallback for paywalled / bot-walled pages)">
          <textarea rows={6} value={src.text} onChange={(e) => setSrc((s) => ({ ...s, text: e.target.value }))} className={inputCls} />
        </Field>
        {error && <p className="text-sm text-down" role="alert">{error}</p>}
        <div className="flex items-center gap-4">
          <button onClick={analyze} disabled={phase === 'analyzing'} className="btn btn-primary disabled:opacity-60">
            {phase === 'analyzing' ? 'Analyzing…' : 'Draft with AI'}
          </button>
          <button type="button" onClick={startManual} className="text-xs text-cyan-deep">or fill it in manually →</button>
        </div>
      </div>
    );
  }

  // draft | publishing
  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <p className="mono-label text-up">Review the entry</p>
        <button onClick={() => setPhase('input')} className="text-xs text-cyan-deep">← start over</button>
      </div>

      <Warnings items={warnings} />

      <Field label="Article URL" hint="(the link the card opens)">
        <input value={draft.url} onChange={setD('url')} placeholder="https://…" className={inputCls} />
      </Field>
      <Field label={<>Title <Counter value={draft.title} min={6} max={140} /></>}>
        <input value={draft.title} onChange={setD('title')} className={inputCls} />
      </Field>
      <Field label={<>Why it matters <Counter value={draft.summary} min={20} max={600} /></>}>
        <textarea rows={4} value={draft.summary} onChange={setD('summary')} className={inputCls} />
      </Field>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Source" hint="(optional — falls back to the URL host)">
          <input value={draft.source} onChange={setD('source')} placeholder="Anthropic" className={inputCls} />
        </Field>
        <Field label="Tags" hint="(comma-separated)">
          <input value={draft.tags} onChange={setD('tags')} placeholder="ai, agents" className={inputCls} />
        </Field>
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Image URL" hint="(optional thumbnail)">
          <input value={draft.image} onChange={setD('image')} placeholder="https://…" className={inputCls} />
        </Field>
        <Field label="Slug" hint="(optional — defaults to a slug of the title)">
          <input value={draft.slug} onChange={setD('slug')} placeholder="lowercase-with-hyphens" className={inputCls} />
        </Field>
      </div>

      <Field label="Pinned at" hint="(optional — defaults to now, ET)">
        <input value={draft.pinnedAt} onChange={setD('pinnedAt')} placeholder="2026-07-07T14:32:00-04:00" className={inputCls} />
      </Field>

      <label className="flex items-center gap-2.5 text-sm text-ink-muted">
        <input type="checkbox" checked={draft.pinned} onChange={setD('pinned')} className="h-4 w-4 rounded border-line" />
        Pin to the top of the board
      </label>

      {error && <p className="text-sm text-down" role="alert">{error}</p>}

      <div className="flex items-center gap-4">
        <button onClick={publish} disabled={phase === 'publishing'} className="btn btn-primary disabled:opacity-60">
          {phase === 'publishing' ? 'Publishing…' : 'Publish to Signal'}
        </button>
        <span className="text-xs text-ink-faint">Firewall-checked, then committed. Live ~1 min after.</span>
      </div>
    </div>
  );
}

/* ── Favorites tab ──────────────────────────────────────────────────────────
   A bookmark on the visual board. Paste a URL → AI suggests a title, category,
   note, tags + a favicon → review → publish via POST /api/admin/favorites/publish. */
function emptyFav() {
  return { title: '', url: '', category: 'dev-tools', group: '', description: '', tags: '', favicon: '', order: '0', slug: '' };
}
function FavoritesTab() {
  const [phase, setPhase] = useState('input');
  const [src, setSrc] = useState({ url: '', text: '' });
  const [draft, setDraft] = useState(emptyFav());
  const [warnings, setWarnings] = useState([]);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const setD = (k) => (e) => setDraft((s) => ({ ...s, [k]: e.target?.type === 'checkbox' ? e.target.checked : e.target.value }));

  const analyze = async () => {
    setError('');
    if (!src.url.trim() && !src.text.trim()) { setError('Paste a URL or the page text.'); return; }
    setPhase('analyzing');
    const r = await postJson('/api/admin/favorites/analyze', { url: src.url.trim(), text: src.text.trim() });
    if (!r.ok) { setError(r.data?.error || 'Analysis failed.'); setPhase('input'); return; }
    const d = r.data.draft;
    setDraft({
      title: d.title || '', url: d.url || src.url.trim(), category: d.category || 'dev-tools',
      group: d.group || '', description: d.description || '', tags: (d.tags || []).join(', '),
      favicon: d.favicon || '', order: '0', slug: r.data.suggestedSlug || '',
    });
    setWarnings(r.data.warnings || []);
    setPhase('draft');
  };

  const startManual = () => {
    setError('');
    setDraft({ ...emptyFav(), url: src.url.trim() });
    setWarnings([]);
    setPhase('draft');
  };

  const publish = async () => {
    setError('');
    setPhase('publishing');
    const payload = {
      title: draft.title, url: draft.url.trim(), category: draft.category,
      group: draft.group.trim(), description: draft.description,
      tags: draft.tags.split(',').map((t) => t.trim()).filter(Boolean),
      favicon: draft.favicon.trim(), order: Number(draft.order) || 0, slug: draft.slug.trim(),
    };
    const r = await postJson('/api/admin/favorites/publish', payload);
    if (r.ok) { setResult(r); setPhase('done'); return; }
    setError(r.data?.error || `Publish failed${r.status ? ` (${r.status})` : ''}.`);
    setPhase('draft');
  };

  const reset = () => { setPhase('input'); setSrc({ url: '', text: '' }); setDraft(emptyFav()); setWarnings([]); setError(''); setResult(null); };

  if (phase === 'done') return <Result result={result} onReset={reset} />;

  if (phase === 'input' || phase === 'analyzing') {
    return (
      <div className="flex flex-col gap-6">
        <p className="text-sm leading-relaxed text-ink-muted">
          Paste a link to a tool, doc, or site worth keeping. It gets fetched and drafted into a board
          entry — a title, a category, and a short note on why it’s a favorite — for you to edit before it lands.
        </p>
        <Field label="Page URL">
          <input value={src.url} onChange={(e) => setSrc((s) => ({ ...s, url: e.target.value }))} placeholder="https://…" className={inputCls} />
        </Field>
        <Field label="Or paste the page text" hint="(fallback for paywalled / bot-walled pages)">
          <textarea rows={5} value={src.text} onChange={(e) => setSrc((s) => ({ ...s, text: e.target.value }))} className={inputCls} />
        </Field>
        {error && <p className="text-sm text-down" role="alert">{error}</p>}
        <div className="flex items-center gap-4">
          <button onClick={analyze} disabled={phase === 'analyzing'} className="btn btn-primary disabled:opacity-60">
            {phase === 'analyzing' ? 'Analyzing…' : 'Draft with AI'}
          </button>
          <button type="button" onClick={startManual} className="text-xs text-cyan-deep">or fill it in manually →</button>
        </div>
      </div>
    );
  }

  // draft | publishing
  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <p className="mono-label text-up">Review the favorite</p>
        <button onClick={() => setPhase('input')} className="text-xs text-cyan-deep">← start over</button>
      </div>

      <Warnings items={warnings} />

      <Field label="URL" hint="(the link the card opens)">
        <input value={draft.url} onChange={setD('url')} placeholder="https://…" className={inputCls} />
      </Field>
      <Field label={<>Title <Counter value={draft.title} max={80} /></>}>
        <input value={draft.title} onChange={setD('title')} className={inputCls} />
      </Field>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Category">
          <select value={draft.category} onChange={setD('category')} className={inputCls}>
            {FAV_CATEGORIES.map(([k, label]) => (
              <option key={k} value={k}>{label}</option>
            ))}
          </select>
        </Field>
        <Field label="Group" hint="(optional sub-cluster)">
          <input value={draft.group} onChange={setD('group')} placeholder="e.g. frameworks" className={inputCls} />
        </Field>
      </div>

      <Field label={<>Why it’s a favorite <Counter value={draft.description} max={240} /></>} hint="(optional)">
        <textarea rows={3} value={draft.description} onChange={setD('description')} className={inputCls} />
      </Field>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Tags" hint="(comma-separated)">
          <input value={draft.tags} onChange={setD('tags')} placeholder="framework" className={inputCls} />
        </Field>
        <Field label="Favicon URL" hint="(optional — auto-suggested)">
          <input value={draft.favicon} onChange={setD('favicon')} placeholder="https://…" className={inputCls} />
        </Field>
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Order" hint="(sort within the category — lower first)">
          <input type="number" value={draft.order} onChange={setD('order')} className={inputCls} />
        </Field>
        <Field label="Slug" hint="(optional — defaults to a slug of the title)">
          <input value={draft.slug} onChange={setD('slug')} placeholder="lowercase-with-hyphens" className={inputCls} />
        </Field>
      </div>

      {error && <p className="text-sm text-down" role="alert">{error}</p>}

      <div className="flex items-center gap-4">
        <button onClick={publish} disabled={phase === 'publishing'} className="btn btn-primary disabled:opacity-60">
          {phase === 'publishing' ? 'Publishing…' : 'Publish favorite'}
        </button>
        <span className="text-xs text-ink-faint">Firewall-checked, then committed. Live ~1 min after.</span>
      </div>
    </div>
  );
}

/* ── Glossary tab ─────────────────────────────────────────────────────────────
   Adds ONE term to the glossary content collection (merged with the bulk JSON at
   build). AI drafts the definition; you can always fill it in by hand. */
function emptyGloss() {
  return { term: '', definition: '', category: 'software', aliases: '', tags: '', slug: '' };
}
function GlossaryTab() {
  const [phase, setPhase] = useState('input');
  const [src, setSrc] = useState({ term: '', url: '', text: '' });
  const [draft, setDraft] = useState(emptyGloss());
  const [warnings, setWarnings] = useState([]);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const setD = (k) => (e) => setDraft((s) => ({ ...s, [k]: e.target.value }));

  const analyze = async () => {
    setError('');
    if (!src.term.trim() && !src.text.trim()) { setError('Enter a term, or paste source text.'); return; }
    setPhase('analyzing');
    const r = await postJson('/api/admin/glossary/analyze', { term: src.term.trim(), url: src.url.trim(), text: src.text.trim() });
    if (!r.ok) { setError(r.data?.error || 'Analysis failed.'); setPhase('input'); return; }
    const d = r.data.draft;
    setDraft({
      term: d.term || src.term.trim(), definition: d.definition || '', category: d.category || 'software',
      aliases: (d.aliases || []).join(', '), tags: (d.tags || []).join(', '), slug: r.data.suggestedSlug || '',
    });
    setWarnings(r.data.warnings || []);
    setPhase('draft');
  };

  const startManual = () => { setError(''); setDraft({ ...emptyGloss(), term: src.term.trim() }); setWarnings([]); setPhase('draft'); };

  const publish = async () => {
    setError('');
    setPhase('publishing');
    const payload = {
      term: draft.term.trim(), definition: draft.definition.trim(), category: draft.category,
      aliases: draft.aliases.split(',').map((t) => t.trim()).filter(Boolean),
      tags: draft.tags.split(',').map((t) => t.trim()).filter(Boolean),
      slug: draft.slug.trim(),
    };
    const r = await postJson('/api/admin/glossary/publish', payload);
    if (r.ok) { setResult(r); setPhase('done'); return; }
    setError(r.data?.error || `Publish failed${r.status ? ` (${r.status})` : ''}.`);
    setPhase('draft');
  };

  const reset = () => { setPhase('input'); setSrc({ term: '', url: '', text: '' }); setDraft(emptyGloss()); setWarnings([]); setError(''); setResult(null); };

  if (phase === 'done') return <Result result={result} onReset={reset} />;

  if (phase === 'input' || phase === 'analyzing') {
    return (
      <div className="flex flex-col gap-6">
        <p className="text-sm leading-relaxed text-ink-muted">
          Add one term to the glossary. Enter the term and let AI draft a plain, public-safe definition — or
          paste a source to ground it — then edit before it lands. The bulk of the dictionary is authored
          offline; this adds a single entry.
        </p>
        <Field label="Term">
          <input value={src.term} onChange={(e) => setSrc((s) => ({ ...s, term: e.target.value }))} placeholder="e.g. Idempotency" className={inputCls} />
        </Field>
        <Field label="Source URL" hint="(optional — ground the definition in a page)">
          <input value={src.url} onChange={(e) => setSrc((s) => ({ ...s, url: e.target.value }))} placeholder="https://…" className={inputCls} />
        </Field>
        <Field label="Or paste source text" hint="(optional)">
          <textarea rows={4} value={src.text} onChange={(e) => setSrc((s) => ({ ...s, text: e.target.value }))} className={inputCls} />
        </Field>
        {error && <p className="text-sm text-down" role="alert">{error}</p>}
        <div className="flex items-center gap-4">
          <button onClick={analyze} disabled={phase === 'analyzing'} className="btn btn-primary disabled:opacity-60">
            {phase === 'analyzing' ? 'Drafting…' : 'Draft with AI'}
          </button>
          <button type="button" onClick={startManual} className="text-xs text-cyan-deep">or fill it in manually →</button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <p className="mono-label text-up">Review the term</p>
        <button onClick={() => setPhase('input')} className="text-xs text-cyan-deep">← start over</button>
      </div>
      <Warnings items={warnings} />
      <Field label={<>Term <Counter value={draft.term} max={80} /></>}>
        <input value={draft.term} onChange={setD('term')} className={inputCls} />
      </Field>
      <Field label={<>Definition <Counter value={draft.definition} max={400} /></>} hint="(1–3 plain sentences)">
        <textarea rows={4} value={draft.definition} onChange={setD('definition')} className={inputCls} />
      </Field>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Category">
          <select value={draft.category} onChange={setD('category')} className={inputCls}>
            {GLOSSARY_CAT_OPTIONS.map(([k, label]) => (<option key={k} value={k}>{label}</option>))}
          </select>
        </Field>
        <Field label="Slug" hint="(optional — defaults to a slug of the term)">
          <input value={draft.slug} onChange={setD('slug')} placeholder="lowercase-with-hyphens" className={inputCls} />
        </Field>
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Aliases" hint="(comma-separated — abbreviations/synonyms)">
          <input value={draft.aliases} onChange={setD('aliases')} placeholder="e.g. ML" className={inputCls} />
        </Field>
        <Field label="Tags" hint="(comma-separated)">
          <input value={draft.tags} onChange={setD('tags')} placeholder="fundamentals" className={inputCls} />
        </Field>
      </div>
      {error && <p className="text-sm text-down" role="alert">{error}</p>}
      <div className="flex items-center gap-4">
        <button onClick={publish} disabled={phase === 'publishing'} className="btn btn-primary disabled:opacity-60">
          {phase === 'publishing' ? 'Publishing…' : 'Publish term'}
        </button>
        <span className="text-xs text-ink-faint">Firewall-checked, then committed. Live ~1 min after.</span>
      </div>
    </div>
  );
}

/* ── Learn tab ────────────────────────────────────────────────────────────────
   Adds ONE leveled crash-course topic. AI drafts the tagline + three primers;
   you supply the resource links (label | url | note, one per line) — AI never
   writes a URL. */
function emptyLearn() {
  return {
    title: '', category: 'software', tagline: '', related: '',
    b_primer: '', b_res: '', i_primer: '', i_res: '', a_primer: '', a_res: '', slug: '',
  };
}
const LEARN_LEVELS = [
  ['b', 'Beginner'],
  ['i', 'Intermediate'],
  ['a', 'Advanced'],
];
function LearnTab() {
  const [phase, setPhase] = useState('input');
  const [src, setSrc] = useState({ title: '', category: '', notes: '' });
  const [draft, setDraft] = useState(emptyLearn());
  const [warnings, setWarnings] = useState([]);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const setD = (k) => (e) => setDraft((s) => ({ ...s, [k]: e.target.value }));

  const analyze = async () => {
    setError('');
    if (src.title.trim().length < 3) { setError('Enter the topic title to draft.'); return; }
    setPhase('analyzing');
    const r = await postJson('/api/admin/learn/analyze', { title: src.title.trim(), category: src.category.trim(), notes: src.notes.trim() });
    if (!r.ok) { setError(r.data?.error || 'Analysis failed.'); setPhase('input'); return; }
    const d = r.data.draft;
    const L = d.levels || {};
    setDraft({
      title: d.title || src.title.trim(), category: d.category || 'software', tagline: d.tagline || '', related: '',
      b_primer: L.beginner?.primer || '', b_res: '',
      i_primer: L.intermediate?.primer || '', i_res: '',
      a_primer: L.advanced?.primer || '', a_res: '',
      slug: r.data.suggestedSlug || '',
    });
    setWarnings(r.data.warnings || []);
    setPhase('draft');
  };

  const startManual = () => {
    setError('');
    setDraft({ ...emptyLearn(), title: src.title.trim(), category: src.category.trim() || 'software' });
    setWarnings([]);
    setPhase('draft');
  };

  const publish = async () => {
    setError('');
    setPhase('publishing');
    const payload = {
      title: draft.title.trim(), category: draft.category, tagline: draft.tagline.trim(),
      related: draft.related.split(',').map((t) => t.trim()).filter(Boolean),
      slug: draft.slug.trim(),
      levels: {
        beginner: { primer: draft.b_primer.trim(), resources: draft.b_res },
        intermediate: { primer: draft.i_primer.trim(), resources: draft.i_res },
        advanced: { primer: draft.a_primer.trim(), resources: draft.a_res },
      },
    };
    const r = await postJson('/api/admin/learn/publish', payload);
    if (r.ok) { setResult(r); setPhase('done'); return; }
    setError(r.data?.error || `Publish failed${r.status ? ` (${r.status})` : ''}.`);
    setPhase('draft');
  };

  const reset = () => { setPhase('input'); setSrc({ title: '', category: '', notes: '' }); setDraft(emptyLearn()); setWarnings([]); setError(''); setResult(null); };

  if (phase === 'done') return <Result result={result} onReset={reset} />;

  if (phase === 'input' || phase === 'analyzing') {
    return (
      <div className="flex flex-col gap-6">
        <p className="text-sm leading-relaxed text-ink-muted">
          Add one leveled crash course. AI drafts the tagline and the three primers (beginner / intermediate /
          advanced) from your title; you add the resource links yourself. The bulk of Learn is authored offline.
        </p>
        <Field label="Topic title">
          <input value={src.title} onChange={(e) => setSrc((s) => ({ ...s, title: e.target.value }))} placeholder="e.g. GraphQL from scratch" className={inputCls} />
        </Field>
        <Field label="Category" hint="(optional — AI picks if blank)">
          <select value={src.category} onChange={(e) => setSrc((s) => ({ ...s, category: e.target.value }))} className={inputCls}>
            <option value="">— let AI choose —</option>
            {GLOSSARY_CAT_OPTIONS.map(([k, label]) => (<option key={k} value={k}>{label}</option>))}
          </select>
        </Field>
        <Field label="Notes for the drafter" hint="(optional — angle, scope, what to emphasize)">
          <textarea rows={3} value={src.notes} onChange={(e) => setSrc((s) => ({ ...s, notes: e.target.value }))} className={inputCls} />
        </Field>
        {error && <p className="text-sm text-down" role="alert">{error}</p>}
        <div className="flex items-center gap-4">
          <button onClick={analyze} disabled={phase === 'analyzing'} className="btn btn-primary disabled:opacity-60">
            {phase === 'analyzing' ? 'Drafting…' : 'Draft with AI'}
          </button>
          <button type="button" onClick={startManual} className="text-xs text-cyan-deep">or fill it in manually →</button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <p className="mono-label text-up">Review the topic</p>
        <button onClick={() => setPhase('input')} className="text-xs text-cyan-deep">← start over</button>
      </div>
      <Warnings items={warnings} />
      <Field label={<>Title <Counter value={draft.title} max={120} /></>}>
        <input value={draft.title} onChange={setD('title')} className={inputCls} />
      </Field>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Category">
          <select value={draft.category} onChange={setD('category')} className={inputCls}>
            {GLOSSARY_CAT_OPTIONS.map(([k, label]) => (<option key={k} value={k}>{label}</option>))}
          </select>
        </Field>
        <Field label="Slug" hint="(optional — defaults to a slug of the title)">
          <input value={draft.slug} onChange={setD('slug')} placeholder="lowercase-with-hyphens" className={inputCls} />
        </Field>
      </div>
      <Field label={<>Tagline <Counter value={draft.tagline} max={200} /></>} hint="(one line)">
        <input value={draft.tagline} onChange={setD('tagline')} className={inputCls} />
      </Field>
      <Field label="Related glossary terms" hint="(optional — comma-separated slugs, e.g. big-o-notation)">
        <input value={draft.related} onChange={setD('related')} placeholder="term-slug, another-slug" className={inputCls} />
      </Field>

      {LEARN_LEVELS.map(([p, label]) => (
        <div key={p} className="rounded-lg border border-line bg-surface p-4">
          <p className="mono-label mb-3">{label}</p>
          <div className="flex flex-col gap-4">
            <Field label={<>Primer <Counter value={draft[`${p}_primer`]} max={600} /></>}>
              <textarea rows={3} value={draft[`${p}_primer`]} onChange={setD(`${p}_primer`)} className={inputCls} />
            </Field>
            <Field label="Resources" hint="(one per line: label | https://… | optional note)">
              <textarea rows={3} value={draft[`${p}_res`]} onChange={setD(`${p}_res`)} placeholder={'The Rust Book | https://doc.rust-lang.org/book/ | official'} className={inputCls} />
            </Field>
          </div>
        </div>
      ))}

      {error && <p className="text-sm text-down" role="alert">{error}</p>}
      <div className="flex items-center gap-4">
        <button onClick={publish} disabled={phase === 'publishing'} className="btn btn-primary disabled:opacity-60">
          {phase === 'publishing' ? 'Publishing…' : 'Publish topic'}
        </button>
        <span className="text-xs text-ink-faint">Firewall-checked, then committed. Live ~1 min after.</span>
      </div>
    </div>
  );
}

/* ── The document editor (D93) ───────────────────────────────────────────────
   One editor for every generated document — a résumé, letter, Upwork proposal or
   LinkedIn post, on a desk job or on its own. Every result the Worker writes is
   saved as a version in private KV (never the repo), so Undo walks back through
   versions, Save keeps a hand edit, and History counts them. Revise edits the
   draft on screen (hand edits included); Regenerate starts over with the
   instruction folded into the direction. */
const NOUN = { resume: 'Résumé', cover: 'Cover letter', upwork: 'Upwork proposal', linkedin: 'LinkedIn post', proof: 'Proof piece', answers: 'Application answers', gaps: 'Gap sheet' };
const FILE_BASE = { resume: 'Ian-Provencher-Resume', cover: 'Ian-Provencher-Cover-Letter', upwork: 'Upwork-Proposal', linkedin: 'LinkedIn-Post', proof: 'Ian-Provencher-Proof-Piece', answers: 'Application-Answers', gaps: 'Gap-Sheet-Private' };
// Every line of the second read starts with this, as reportLines in worker/lib/screen.mjs writes it.
const SECOND_READ = 'Second read:';
const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/* The writer's reading of the posting (D113), saved with each résumé version: the dial between AI and
   supply-chain work, the posting's terms the draft carries, and each must-have with its evidence or gap. */
function FitPanel({ analysis, markdown }) {
  if (!analysis) return null;
  const w = analysis.aiWeight;
  const { found, missing } = keywordCoverage(analysis.keywords, markdown);
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line bg-surface/60 p-3 text-sm">
      <p className="mono-label text-ink-faint">How the writer read this posting</p>
      {(analysis.roleKind || analysis.level) && <p className="text-ink">{[analysis.roleKind, analysis.level].filter(Boolean).join(' · ')}</p>}
      {w != null && (
        <div title="How much of this role is AI work against supply-chain work, read from its duties. It decides which half leads. Type a dial in Direction (for example “dial 80”) to set it yourself.">
          <div className="flex justify-between font-mono text-xs text-ink-muted"><span>AI {w}</span><span>Supply chain {100 - w}</span></div>
          <div className="mt-1 flex h-2 overflow-hidden rounded-full bg-line">
            <div className="bg-accent" style={{ width: `${w}%` }} />
          </div>
        </div>
      )}
      {analysis.keywords.length > 0 && (
        <p className="text-ink-muted" title="Applicant-tracking systems match the posting's own words. A term left out may be one the knowledge base cannot prove; the must-haves below say which.">
          {found.length} of {analysis.keywords.length} of the posting’s terms are in the draft.
          {missing.length > 0 && <span className="text-warn"> Not in it: {missing.join(', ')}.</span>}
        </p>
      )}
      {analysis.evidence.length > 0 && (
        <ul className="flex flex-col gap-1 text-ink-muted">
          {analysis.evidence.map((e, i) => (
            <li key={i}>
              <span className="text-ink">{e.requirement}</span>
              {e.entries.length > 0 && <span className="font-mono text-xs"> — {e.entries.join(', ')}</span>}
              {e.gap && <span className="text-warn"> — gap: {e.gap}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* Each fact an attached file and the knowledge base disagree on (D122), with both versions. The draft
   keeps the base's until he presses "Your file is right"; a claim his rules keep out gets no button. */
function Disagreements({ items, busy, canRule, onRule }) {
  if (!items?.length) return null;
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line bg-surface/60 p-3 text-sm" data-doc="disagreements">
      <p className="mono-label text-ink-faint" title="Only you know which is right. Your file is right puts your file's version into this draft and into every later résumé, letter and proposal, and Sunday's knowledge draft offers it as a correction to your base">Your file and your base disagree</p>
      <ul className="flex flex-col gap-2">
        {items.map((d, i) => (
          <li key={i} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-ink-muted" data-disagree={i}>
            <span className="text-ink">{d.about}:</span>
            {d.held ? (
              <>
                {d.file_says && <span>your file says “{d.file_says}”</span>}
                <span className="text-warn" data-disagree-held title="Chapter 00 or your Held list keep this out of every document, so it cannot be ruled right here">· Left out by your rules</span>
              </>
            ) : d.file_says ? (
              <>
                <span>Your file says “{d.file_says}” · your base says “{d.base_says}” · the draft uses {d.ruled ? 'your file' : 'your base'}</span>
                {d.ruled
                  ? <span className="text-xs text-ink-faint" data-disagree-ruled title="You ruled your file right; withdraw it in Your rulings on the Writer tab">· you ruled your file right</span>
                  : (
                    <button onClick={() => onRule(i)} disabled={busy || !canRule} className="btn btn-secondary px-2 py-0.5 text-xs disabled:opacity-50" data-disagree-rule
                      title={canRule ? "Records your ruling, puts your file's version into this draft and saves it. Every later résumé, letter and proposal uses it until Sunday's draft adds it to your base" : 'Ruling needs this version saved in the desk storage'}>
                      {busy === 'rule' ? 'Ruling…' : 'Your file is right'}
                    </button>
                  )}
              </>
            ) : <span title="This disagreement was reported in one line, so there is nothing to swap; ask for the change in Adjust it">reported without both versions</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

// A version as the console holds it: the server's own record when it saved one, else one built from
// the answer. Each carries its warnings, reading and meta, so Undo shows what that version showed.
function versionFrom(d, by) {
  if (d.version) return d.version;
  const m = d.meta || {};
  return { at: new Date().toISOString(), by, markdown: d.markdown || '', analysis: d.analysis || null, warnings: d.warnings || [], model: m.model, effort: m.effort, usage: m.usage, cost: m.cost };
}
const BY_SAYS = { overnight: 'drafted overnight', edit: 'your edit', revise: 'revised', regenerate: 'regenerated', import: 'opened from a file', ruling: 'your ruling' };

// One document with its history. `versions` may grow from outside (a job file read again after an
// overnight draft landed); new ones are merged in by time and unsaved edits are never touched.
// `fromSummary` and `direction` are what the document was written from, sent again on every redraft.
function DocEditor({ kind, jobKey = '', docId: firstDocId = null, versions: firstVersions = [], total: firstTotal = 0, jobDescription = '', fromSummary = false, notes = '', questions = '', direction = '', material = [], testEffort = {}, onBusyChange, onRuled }) {
  const [versions, setVersions] = useState(firstVersions);
  const [idx, setIdx] = useState(firstVersions.length - 1);
  const [markdown, setMarkdown] = useState(firstVersions[firstVersions.length - 1]?.markdown || '');
  const [docId, setDocId] = useState(firstDocId);
  const [total, setTotal] = useState(Math.max(firstTotal, firstVersions.length));
  const [instruction, setInstruction] = useState('');
  const [busy, setBusy] = useState('');
  const [progress, setProgress] = useState(null);
  const [saveSaid, setSaveSaid] = useState([]);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');
  const [undoArmed, setUndoArmed] = useState(false);
  const v = versions[idx];
  const edited = markdown !== (v?.markdown || '');
  useEffect(() => { onBusyChange?.(!!busy); }, [busy]);
  // An editor taken off screen mid-run must not leave its tab marked busy for good.
  useEffect(() => () => onBusyChange?.(false), []);
  useEffect(() => { setUndoArmed(false); }, [markdown, idx]);
  const fromOutside = firstVersions.map((x) => x.at).join('|');
  useEffect(() => {
    const have = new Set(versions.map((x) => x.at));
    const add = firstVersions.filter((x) => !have.has(x.at));
    if (!add.length) return;
    const next = [...versions, ...add].sort((a, b) => String(a.at).localeCompare(String(b.at)));
    setVersions(next);
    setTotal((t) => Math.max(t, next.length));
    if (!edited && !busy && idx === versions.length - 1) { setIdx(next.length - 1); setMarkdown(next[next.length - 1].markdown); }
    else setIdx(next.indexOf(versions[idx]));
  }, [fromOutside]);

  const redraft = async (how) => {
    if (!instruction.trim() || busy) return;
    if (how === 'revise' && !markdown.trim()) { setError('There is no draft to revise: the box above is empty. Use Regenerate to write a fresh one.'); return; }
    setError(''); setSaveSaid([]);
    setBusy(how);
    setProgress(null);
    const ask = instruction.trim();
    const r = await postJson('/api/admin/resume/generate', {
      kind, jobDescription, notes: kind === 'cover' ? notes : '', jobKey, docId, direction, fromSummary,
      ...(kind === 'answers' ? { questions } : {}),
      ...(how === 'revise' ? { draft: markdown, instruction: ask } : { regenerate: ask }),
      ...(material.length ? { material } : {}),
      ...testEffort,
    }, { onProgress: setProgress });
    setBusy('');
    setProgress(null);
    if (!r.ok) { setError(r.data?.error || `Redraft failed${r.status ? ` (${r.status})` : ''}.`); return; }
    // The desk keeps only its newest versions, so the list here is cut to the count it reports.
    const next = [...versions, versionFrom(r.data, how)].slice(-(r.data.versions || Infinity));
    setVersions(next);
    setIdx(next.length - 1);
    setMarkdown(r.data.markdown || '');
    setTotal(r.data.versions || next.length);
    if (r.data.docId) setDocId(r.data.docId);
    setInstruction('');
  };
  const undo = () => {
    if (idx <= 0) return;
    // Undo used to drop unsaved hand edits without a word. Now the first press says so.
    if (edited && !undoArmed) { setUndoArmed(true); return; }
    setUndoArmed(false);
    setSaveSaid([]);
    setIdx(idx - 1);
    setMarkdown(versions[idx - 1].markdown);
  };
  const save = async () => {
    if (!docId || !edited || busy) return;
    setError(''); setSaveSaid([]);
    setBusy('save');
    const r = await postJson('/api/admin/desk', { action: 'save-doc', docId, markdown, basedOn: v?.at });
    setBusy('');
    if (!r.ok) { setError(r.data?.error || 'Not saved — try again.'); return; }
    const next = [...versions, r.data.version || { at: new Date().toISOString(), by: 'edit', markdown, analysis: v?.analysis || null, warnings: r.data.warnings || [] }].slice(-(r.data.versions || Infinity));
    setVersions(next);
    setIdx(next.length - 1);
    setTotal(r.data.versions || next.length);
    setSaveSaid(['Saved.']);
  };
  // "Your file is right" (D122): the ruling is recorded from the saved version, each sentence the writer
  // named is swapped where it still stands, and the result is saved as a version. A sentence changed since
  // is never guessed at: the request box is filled for a Revise instead.
  const ruleIt = async (i) => {
    const d = v?.disagreements?.[i];
    if (!d || d.held || d.ruled || !docId || busy) return;
    setError(''); setSaveSaid([]);
    setBusy('rule');
    const r = await postJson('/api/admin/desk', { action: 'rule', docId, basedOn: v.at, index: i });
    if (!r.ok) { setBusy(''); setError(r.data?.error || 'Your ruling was not recorded. Try again.'); return; }
    let text = markdown;
    let missing = 0;
    for (const e of d.edits || []) {
      if (text.includes(e.now)) text = text.replace(e.now, () => e.file_version);
      else missing++;
    }
    const s = await postJson('/api/admin/desk', { action: 'save-doc', docId, markdown: text, basedOn: v.at, by: 'ruling', ruling: { id: r.data.ruling.id, index: i } });
    setBusy('');
    onRuled?.();
    if (!s.ok) { setMarkdown(text); setError(`Your ruling is recorded and binds the next write, but this draft was not saved: ${s.data?.error || 'try Save'}.`); return; }
    const next = [...versions, s.data.version].slice(-(s.data.versions || Infinity));
    setVersions(next);
    setIdx(next.length - 1);
    setMarkdown(text);
    setTotal(s.data.versions || next.length);
    if (missing || !(d.edits || []).length) {
      setInstruction(`Use my file's version of ${d.about}: ${d.file_says}.`);
      setSaveSaid([`Ruled and saved. ${missing ? 'A sentence the writer named has changed since' : 'The writer named no sentence to change'}, so the box below asks for it: press Revise.`]);
    } else setSaveSaid(["Ruled: your file's version is in the draft and saved. Every later résumé, letter and proposal uses it."]);
  };
  const saveFile = (data, type, ext) => {
    const url = URL.createObjectURL(new Blob([data], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${FILE_BASE[kind] || 'document'}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const download = () => saveFile(markdown, 'text/markdown;charset=utf-8', 'md');
  const plainFile = () => saveFile(mdToPlain(markdown), 'text/plain;charset=utf-8', 'txt');
  // The Word file and the print page refuse a draft they cannot render faithfully, and say which line.
  const wordFile = () => {
    setError('');
    try { saveFile(mdToDocx(markdown, { kind, title: `${NOUN[kind]}, Ian Provencher`, author: 'Ian Provencher' }), DOCX_TYPE, 'docx'); }
    catch (e) { setError(`No Word file made. ${e.message}`); }
  };
  const printPdf = () => {
    setError('');
    let html;
    try { html = printHtml(markdown, { kind, title: FILE_BASE[kind] }); } catch (e) { setError(`Nothing printed. ${e.message}`); return; }
    printInFrame(html);
  };
  const flash = (k) => { setCopied(k); setTimeout(() => setCopied(''), 1500); };
  const copyFailed = () => setError('Copy failed: the browser blocked the clipboard. Select the text above and copy it by hand.');
  const copy = async () => { try { await navigator.clipboard.writeText(markdown); flash('raw'); } catch { copyFailed(); } };
  const copyRich = async () => { try { flash(await copyFormatted(markdown)); } catch { copyFailed(); } };
  const paper = kind === 'resume' || kind === 'cover';
  const noDraft = !markdown.trim();
  // The second read (D137) is drawn under the document in the Worker's own words; other warnings stay above.
  const readLines = (v?.warnings || []).filter((l) => l.startsWith(SECOND_READ)).map((l) => l.slice(SECOND_READ.length).trim()).map((l) => l.charAt(0).toUpperCase() + l.slice(1));
  const otherLines = (v?.warnings || []).filter((l) => !l.startsWith(SECOND_READ));

  return (
    <div className="flex flex-col gap-3" data-doc={kind}>
      <div data-doc="warnings"><Warnings items={otherLines} /></div>
      <Disagreements items={v?.disagreements} busy={busy} canRule={!!docId} onRule={ruleIt} />
      {kind === 'resume' && <FitPanel analysis={v?.analysis} markdown={markdown} />}
      <p className="font-mono text-xs text-ink-faint" data-doc="meta" title="Which version is on screen, who wrote it, and what it cost. Undo steps back through the versions on this page; the desk keeps the rest">
        Version {idx + 1} of {versions.length}{total > versions.length ? ` here · ${total} saved in all` : ''}
        {v?.by ? ` · ${BY_SAYS[v.by] || 'written'}` : ''}
        {v?.from || v?.file ? ` (${v.from || v.file})` : ''}
        {v?.files?.length ? ` · with ${v.files.length === 1 ? 'your file' : `${v.files.length} of your files`}` : ''}
        {v?.fromSummary ? ' · drafted from a summary' : ''}
        {v?.model ? ` · ${v.model}${v.effort ? ` at ${v.effort}` : ''}` : ''}
        {v?.cost ? ` · $${Number(v.cost).toFixed(2)}` : ''}
        {edited ? ' · unsaved edits' : ''}
      </p>
      {/* Read-only while a redraft runs: what is typed then would be replaced by the answer. */}
      <textarea rows={16} value={markdown} readOnly={!!busy} onChange={(e) => setMarkdown(e.target.value)} className={`${inputCls} font-mono ${busy ? 'opacity-70' : ''}`} data-doc="text"
        title={busy ? 'Locked while the writer works; the answer replaces it' : 'Edit freely; Save keeps your edit as a new version'} />
      {readLines.length > 0 && (
        <div className={`rounded-xl border p-3 text-sm ${v?.secondRead?.pass ? 'border-line text-ink-muted' : 'border-warn/50 text-ink'}`} data-doc="second-read"
          title="A reader that did not write this version checked it against your knowledge base, the posting's reading and the brief. The report belongs to this version: one you save yourself is not checked again">
          <p className="mono-label mb-1 text-ink-faint">Second read</p>
          <ul className="flex flex-col gap-1">{readLines.map((l, i) => <li key={i}>{l}</li>)}</ul>
        </div>
      )}
      <div className="flex flex-col gap-2 rounded-xl border border-line bg-surface/60 p-3">
        <Field label="Adjust it" hint="a change, a tone, an angle">
          <textarea rows={2} maxLength={2000} value={instruction} readOnly={!!busy} onChange={(e) => setInstruction(e.target.value)} placeholder="e.g. shorter; lead with the inventory work; warmer opener…" className={inputCls} data-doc="instruction" title="What to change: Revise applies it to the draft above, Regenerate starts over with it" />
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={() => redraft('revise')} disabled={!instruction.trim() || !!busy || noDraft} className="btn btn-primary disabled:opacity-50" data-doc="revise"
            title={noDraft ? 'There is no draft above to revise; Regenerate writes a fresh one' : 'Edits the draft above, keeping everything else, your own edits included'}>
            {busy === 'revise' ? progressSays('Revising', progress) : 'Revise'}
          </button>
          <button onClick={() => redraft('regenerate')} disabled={!instruction.trim() || !!busy} className="btn btn-secondary disabled:opacity-50" data-doc="regenerate" title="Writes a new one from scratch with this request added to the direction">
            {busy === 'regenerate' ? progressSays('Regenerating', progress) : 'Regenerate'}
          </button>
          <button onClick={undo} disabled={idx <= 0 || !!busy} className="btn btn-secondary disabled:opacity-50" data-doc="undo" title={idx > 0 ? `Goes back to version ${idx}, with the warnings it had` : 'Nothing earlier to go back to'}>Undo</button>
          <button onClick={save} disabled={!docId || !edited || !!busy} className="btn btn-secondary disabled:opacity-50" data-doc="save" title={docId ? 'Keeps your edit as a new saved version, checked like a draft' : 'Saving needs the desk storage connected'}>
            {busy === 'save' ? 'Saving…' : 'Save'}
          </button>
          <span className="text-xs text-ink-faint" title="Every version is kept privately, never in the repo">History {total}</span>
          {saveSaid.length > 0 && <span className="text-xs text-ink-muted" role="status" data-doc="saved">{saveSaid.join(' ')}</span>}
        </div>
        {undoArmed && <p className="text-xs text-warn" role="status">Undo would drop your unsaved edits. Press Undo again to drop them, or Save first.</p>}
      </div>
      {error && <p className="text-sm text-down" role="alert">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {paper && <button onClick={wordFile} className="btn btn-primary" title={`Saves ${FILE_BASE[kind]}.docx: one column, standard headings, real bullets, Letter paper — the form applicant-tracking systems read best`}>Word file</button>}
        {paper && <button onClick={printPdf} className="btn btn-secondary" title="Opens the print dialog on the page as it will look; choose “Save as PDF” there for a PDF">Print or save as PDF</button>}
        <button onClick={plainFile} className="btn btn-secondary" title={`Saves ${FILE_BASE[kind]}.txt with the Markdown marks taken out, for a site's paste-your-résumé box`}>Plain text file</button>
        <button onClick={copyRich} className="btn btn-secondary" title="Rich text for Docs or Word, plain text for job-site boxes, in one copy">
          {copied === 'formatted' ? 'Copied ✓' : copied === 'plain' ? 'Copied as plain text ✓' : 'Copy as formatted'}
        </button>
        <button onClick={copy} className="btn btn-secondary" title="The raw Markdown">{copied === 'raw' ? 'Copied ✓' : 'Copy Markdown'}</button>
        <button onClick={download} className="btn btn-secondary" title={`Saves ${FILE_BASE[kind]}.md to your computer`}>Download .md</button>
      </div>
    </div>
  );
}

/* ── Jobs group (D93, D161): the private job desk ────────────────────────────
   Everything here is private: the public board never reads a status from the desk. */
const STAGE_BY = { you: 'by you', overnight: 'overnight', mail: 'from mail' };
const WORK_SAYS = {
  queued: 'queued for the next run',
  sent: 'in tonight’s batch — back within the hour',
  done: 'done',
  declined: 'the model declined this one',
  'ran out of room': 'ran out of room — redo it',
  'no document': 'came back empty — redo it',
  'no brief': 'came back empty — redo it',
  'search paused': 'the search paused — redo it',
};
const workSays = (w, job) => (w != null ? WORK_SAYS[w] || w
  : job?.confirmed === false ? 'not queued (not confirmed at the employer)' : 'not written yet');

// The desk's settings beside the belt's switch. The bounds come from the desk's own answer,
// and each value shown is the one the desk saved, so a value it moved to a bound shows as moved.
// Only the two kinds the overnight run drafts: nothing reads a direction stored for any other kind.
const DOC_KINDS = [['resume', 'Résumé'], ['cover', 'Cover letter']];
// The documents a job's writer makes live (D137), in the order Write the set writes them, after the brief.
const SET_KINDS = ['resume', 'cover', 'proof', 'answers', 'gaps'];
const STEP_NOUN = { brief: 'Employer brief', ...NOUN };
const WRITE_SAYS = {
  resume: 'a résumé tailored to this posting',
  cover: 'a cover letter to this employer, citing employer facts only from the brief',
  proof: 'a short proof piece on the work that best answers this posting, linking only to your public pages',
  answers: "an answer to each of the application's questions, in order",
  gaps: 'the private gap sheet: each gap this posting shows, for you to read before you apply or interview',
};
const STEP_SAYS = { waiting: 'waiting', done: 'done', failed: 'failed', stopped: 'not written', skipped: 'skipped' };
function SetSteps({ run }) {
  return (
    <div className="rounded-lg border border-line bg-surface/60 p-2 text-xs" role="status" data-desk="set-steps">
      <ol className="flex flex-col gap-0.5">
        {run.steps.map((s, i) => (
          <li key={i} data-step={s.kind} data-state={s.state} className={s.state === 'failed' ? 'text-down' : s.state === 'done' ? 'text-ink' : 'text-ink-muted'}>
            {STEP_NOUN[s.kind]}: {s.state === 'writing' ? progressSays('writing', run.progress)
              : `${STEP_SAYS[s.state] || s.state}${s.cost ? ` · $${s.cost.toFixed(2)}` : ''}${s.said ? ` (${s.said})` : ''}`}
          </li>
        ))}
      </ol>
      <p className="mt-1 font-mono text-ink-faint" data-desk="set-spent">{run.over ? `Finished · $${run.spent.toFixed(2)} in all, added to this month's spend` : `$${run.spent.toFixed(2)} so far`}</p>
    </div>
  );
}
const runSays = (run) => {
  const n = run.steps.filter((s) => s.state !== 'skipped').length;
  const done = run.steps.filter((s) => s.state === 'done').length;
  const failed = run.steps.some((s) => s.state === 'failed');
  return `${run.over ? 'Wrote' : 'Writing'} for ${run.title}: ${done} of ${n} done${failed ? ', then one failed and the rest stopped' : ''} · $${run.spent.toFixed(2)}${run.over ? '' : ' so far'}. Open that job to read what landed.`;
};
const SHARE_WORDS = { main: 'AI is the main work', duty: 'AI is a real duty, not the main work', mention: 'AI is only mentioned', none: 'No AI work in the duties' };
function DeskSettings({ cfg, limits, budget, busy, onSave }) {
  const fromCfg = () => ({ perDay: String(cfg.belt?.perDay ?? ''), score: String(cfg.minScore ?? ''), cap: String(cfg.capUsd ?? ''), angle: { ...(cfg.angle || {}) } });
  const [form, setForm] = useState(fromCfg);
  const [said, setSaid] = useState('');
  const saved = JSON.stringify(cfg);
  useEffect(() => { setForm(fromCfg()); }, [saved]);
  const [sLo, sHi] = limits?.minScore || [];
  const [cLo, cHi] = limits?.capUsd || [];
  const [dLo, dHi] = limits?.perDay || [];
  const save = async () => {
    const d = await onSave({ belt: { perDay: Number(form.perDay) }, minScore: Number(form.score), capUsd: Number(form.cap), angle: form.angle });
    if (d) setSaid((d.warnings || []).join(' ') || 'Saved.');
  };
  return (
    <div className="text-xs" data-desk="settings" title="Each setting is saved on the desk, and a value past its limit is moved to the limit and says so">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-ink-muted">Most jobs a day</span>
          <input type="number" min={dLo} max={dHi} step="1" value={form.perDay} data-desk="set-per-day"
            title={`The belt never prepares more jobs than this in a day (${dLo} to ${dHi}); it prepares fewer when the month's money is short or nothing fits`}
            onChange={(e) => setForm((f) => ({ ...f, perDay: e.target.value }))} className={`${inputCls} min-h-11 w-24 font-mono`} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-ink-muted">Draft a pasted job at</span>
          <input type="number" min={sLo} max={sHi} step="1" value={form.score} data-desk="set-score"
            title={`A job you paste and add gets its résumé and letter queued when it scores at least this (${sLo} to ${sHi}); the belt picks its own jobs by rank`}
            onChange={(e) => setForm((f) => ({ ...f, score: e.target.value }))} className={`${inputCls} min-h-11 w-24 font-mono`} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-ink-muted">Monthly cap ($)</span>
          <input type="number" min={cLo} max={cHi} step="1" value={form.cap} data-desk="set-cap"
            title={`The desk stops sending batches once this month's spend would pass this ($${cLo} to $${cHi}; the top is the desk's share of the $${budget?.board + budget?.bot + budget?.desk} a month)`}
            onChange={(e) => setForm((f) => ({ ...f, cap: e.target.value }))} className={`${inputCls} min-h-11 w-24 font-mono`} />
        </label>
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {DOC_KINDS.map(([k, label]) => (
          <label key={k} className="flex flex-col gap-1">
            <span className="text-ink-muted">Standing direction: {label}</span>
            <textarea rows={2} value={form.angle[k] || ''} data-desk={`set-angle-${k}`}
              title={`Sent as your direction with every ${label.toLowerCase()} the overnight run drafts, until you clear it; it steers tone and emphasis and never adds a fact`}
              onChange={(e) => setForm((f) => ({ ...f, angle: { ...f.angle, [k]: e.target.value } }))} className={inputCls} />
          </label>
        ))}
      </div>
      <div className="mt-3 flex items-center gap-3">
        <button onClick={save} disabled={!!busy} data-desk="save-settings" className="btn btn-secondary min-h-11 disabled:opacity-50 sm:min-h-0"
          title="Saves every setting here; the boxes then show what the desk saved">
          {busy === 'settings' ? 'Saving…' : 'Save settings'}
        </button>
        {said && <span className="text-ink-muted" role="status" data-desk="settings-said">{said}</span>}
      </div>
    </div>
  );
}

/* ── The jobs screen (2026-12-25, his pick of 2026-12-24: "Your turn on top, every job below") ──
   What only he can do sits in a band across the top, each job with its one button. Under it come last night's
   counts, a button per step, the filters, and every job in one list beside the open job's file. Where a job
   stands, why, and its next step come from the desk (worker/lib/funnel.mjs); which rows show, and in what order,
   from src/lib/desk-view.js. */
const pillCls = (on = false) => `inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 sm:min-h-0 ${on ? 'border-accent bg-accent/10 text-ink' : 'border-line bg-surface text-ink hover:border-line-2'}`;
const goCls = 'btn btn-primary min-h-11 px-3.5 py-2 text-xs disabled:opacity-50 sm:min-h-0';
const smallCls = `${boxCls} min-h-11 px-2.5 py-1.5 text-xs sm:min-h-0`;
const DOT = { warn: 'bg-warn', ok: 'bg-up', bad: 'bg-down', off: 'bg-line-2' };
const Dot = ({ tone }) => <span aria-hidden="true" className={`mr-1.5 inline-block h-2 w-2 shrink-0 rounded-full ${DOT[tone] || DOT.off}`} />;
const VIEW_KEY = 'desk:view';
const VIEWS_KEY = 'desk:views';
const storedHere = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const storeHere = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } };
const web = (u) => (/^https?:\/\//i.test(u || '') ? u : '');
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return 'the page'; } };
const onDay = (iso) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const count = (n) => Number(n || 0).toLocaleString('en-US');

// Brings a control into view and puts the cursor on it, once the part of the page that holds it has been drawn.
function showMark(selector, tries = 60) {
  setTimeout(() => {
    const el = [...document.querySelectorAll(selector)].find((x) => x.offsetParent !== null);
    if (el) {
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      (el.matches('button, a, input, select, textarea') ? el : el.querySelector('button, a, input, select, textarea') || el).focus({ preventScroll: true });
    } else if (tries > 0) showMark(selector, tries - 1);
  }, 60);
}

// A job's next step: a link when it is on another page, or a press that acts or opens the right part of its file.
const GO_SAYS = {
  'apply-anyway': 'Puts this job on the belt although something stopped it. Its documents are written if they are not yet, the reason goes with it, and Scout still asks you before anything is sent',
  pick: 'Puts this job ahead of the others for the day’s places. Its posting is still read, and it is still held if it requires something you lack',
  unpick: 'Puts this job back in line by its score',
  link: 'Opens the box where you paste the employer’s own page for it',
  docs: 'Opens its documents', notes: 'Opens its notes and dates', nudge: 'Opens the drafted follow-up, ready to copy', past: 'Opens its history',
  reopen: 'Puts it back in the list', close: 'Takes it off the list; it stays under Closed',
};
const GO_TO = { docs: { tab: 'docs' }, notes: { tab: 'notes', mark: '[data-desk="notes"]' }, nudge: { tab: 'notes', mark: '[data-desk="nudge"]' }, past: { tab: 'past' }, link: { tab: 'posting', mark: '[data-desk="link-box"]' } };
function NextStep({ j, busy, onTake, strong = false }) {
  const go = j?.go;
  if (!go) return null;
  const cls = strong ? goCls : pillCls();
  const stop = (e) => e.stopPropagation();
  if (go.do === 'open') return web(go.url) && <a href={web(go.url)} target="_blank" rel="noopener noreferrer" onClick={stop} className={cls} data-desk="next-step" title={`Opens ${hostOf(go.url)} in a new tab`}>{go.say}</a>;
  if (go.do === 'apply-anyway') {
    return (
      <button onClick={(e) => { stop(e); onTake(j); }} disabled={!!busy} className={cls} data-desk="apply-anyway" title={GO_SAYS['apply-anyway']}>
        {busy === `apply-${j.key}` ? 'Putting it back…' : go.say}
      </button>
    );
  }
  return <button onClick={(e) => { stop(e); onTake(j); }} disabled={!!busy} className={cls} data-desk="next-step" title={GO_SAYS[go.do] || go.say}>{go.say}</button>;
}

// The band across the top: every job only he can move, the longest waiting first.
function TurnBand({ jobs, current, busy, onOpen, onTake }) {
  if (!jobs.length) return <p className="text-sm text-ink-muted" data-desk="turn" title="A job shows here when it needs your tap, an answer, a form you send by hand, or on a date you set">Nothing waits on you right now.</p>;
  return (
    <ul className="flex gap-2.5 overflow-x-auto pb-2" data-desk="turn" aria-label="Waiting on you" title="Each job only you can move, the longest waiting first">
      {jobs.map((j) => (
        <li key={j.key} data-desk="turn-card" className={`flex w-54 shrink-0 flex-col gap-1 rounded-xl border bg-surface p-3 ${current === j.key ? 'border-accent' : 'border-line'}`}>
          <button onClick={() => onOpen(j.key)} className="min-h-11 text-left text-sm font-semibold leading-snug text-ink sm:min-h-0" title="Opens its file beside the list">{j.t}</button>
          <p className="text-xs text-ink-muted">{j.c} · fit <span className="font-mono">{j.s}</span>{j.wait != null && ` · ${waited(j.wait)}`}</p>
          <p className="line-clamp-5 text-xs leading-relaxed text-ink" title={j.why}>{j.why}</p>
          <div className="mt-auto pt-1.5"><NextStep j={j} busy={busy} onTake={onTake} strong /></div>
        </li>
      ))}
    </ul>
  );
}

// Last night's counts, from what came in to what was not found at its employer.
function NightLine({ night, floor }) {
  if (!night) return <p className="text-xs text-ink-faint" data-desk="night" title="The night run writes how many postings it read, cut and scored">The night run has not counted its postings yet.</p>;
  const parts = [[night.cameIn, 'came in'], [night.cut, 'cut by your rules'], [(night.gone || 0) + (night.twice || 0), 'gone or listed twice'], ...(night.waiting ? [[night.waiting, 'waiting a night to be scored']] : []), [night.scored, 'scored'], [night.strong, 'strong'], [night.notFound, 'not found at the employer']];
  return (
    <p className="text-xs leading-relaxed text-ink-muted" data-desk="night" title={`What the night check found, step by step. A strong job scored ${floor} or more and is one of your kinds of job. The buttons below count where every job stands now`}>
      {night.day === etDay() ? 'Last night' : `The night of ${night.day}`}: {parts.map(([n, what], i) => <span key={what}>{i > 0 && ' · '}<strong className="font-semibold text-ink">{count(n)}</strong> {what}</span>)}
    </p>
  );
}

// How many jobs the week made ready, and his first week of sending while it runs and for two weeks after.
function WeekLine({ week }) {
  if (!week) return null;
  const { ready, before, want, first } = week;
  const B = ({ children }) => <strong className="font-semibold text-ink">{children}</strong>;
  return (
    <p className="text-xs leading-relaxed text-ink-muted" data-desk="week" title="A job is ready the day Scout takes it with its documents written and checked, and it still counts after you send it. An application counts as sent once it reads Applied">
      Last 7 days: <B>{ready}</B> ready, {want} is the goal · <B>{before}</B> the 7 days before
      {first && <span> · {first.over ? `Your first week ended ${first.end} with ` : `First week, through ${first.end}: `}<B>{first.sent}</B> of {first.want} applied</span>}
    </p>
  );
}

// One job in the list. On a phone its cells stack, so every part of a row stays readable at that width.
function JobRow({ j, cols, on, ticked, steps, words, busy, onOpen, onTick, onTake }) {
  const step = steps[j.at] || { name: j.at, tone: 'off' };
  const marks = [j.n === 1 && j.at !== 'notFound' && '(unconfirmed)', j.nm === 1 && j.at !== 'private' && '(private list)', j.b === 2 && '(pasted)', j.b === 0 && '(off the board)'].filter(Boolean);
  const cell = {
    fit: () => (
      <>{onTick && <input type="checkbox" checked={ticked} onChange={() => onTick(j.key)} onClick={(e) => e.stopPropagation()} aria-label={`Pick ${j.t}`} title="Adds this job to the ones you act on together" className="mr-2 h-4 w-4 align-middle" />}<span className="font-mono">{j.s}</span></>
    ),
    job: () => (
      <>
        <button onClick={(e) => { e.stopPropagation(); onOpen(j.key); }} className="text-left text-sm font-medium leading-snug text-ink max-sm:-my-2 max-sm:py-2" title="Opens its file beside the list">{j.t}</button>
        <span className="block text-xs text-ink-muted">{j.c}{marks.length > 0 && <span className="text-ink-faint" data-desk="row-marks"> {marks.join(' ')}</span>}</span>
      </>
    ),
    stands: () => (
      <>
        <span className="text-sm text-ink" data-desk="row-step"><Dot tone={step.tone} />{step.name}{j.wait > 0 && <span className="text-xs text-ink-muted"> · {waited(j.wait)}</span>}</span>
        <span className="mt-0.5 block text-xs leading-relaxed text-ink-muted" data-desk="row-why">{j.why}</span>
      </>
    ),
    next: () => <NextStep j={j} busy={busy} onTake={onTake} />,
  };
  return (
    <tr data-desk="job-row" data-key={j.key} data-at={j.at} onClick={() => onOpen(j.key)} aria-selected={on}
      title={`${stageOf(j.st)?.label || j.st} · first seen ${j.f}${j.y ? ` · ${j.y}` : ''}${j.p ? ` · ${j.p}` : ''}${j.v === 'g' ? ' · you marked it a great fit' : j.v === 'n' ? ' · you marked it not for me' : ''}`}
      className={`grid cursor-pointer grid-cols-[2.5rem_minmax(0,1fr)] gap-x-2 gap-y-1.5 border-t px-3 py-2.5 sm:table-row ${on ? 'border-accent bg-accent/5' : 'border-line hover:bg-surface-2'}`}>
      {cols.map((id) => (
        <td key={id} className={`sm:px-3 sm:py-2.5 sm:align-top ${id === 'fit' ? 'row-start-1 text-sm text-ink-muted sm:w-14 sm:whitespace-nowrap' : 'col-start-2 text-xs text-ink-muted'} ${id === 'job' ? 'row-start-1' : ''}`}>
          {cell[id] ? cell[id]() : columnOf(id).text(j, words) && <><span className="text-ink-faint sm:hidden">{columnOf(id).name}: </span>{columnOf(id).text(j, words)}</>}
        </td>
      ))}
    </tr>
  );
}

// The filters that stack, the search, and on a phone the order, which the headings carry on a wide screen.
function Filters({ view, setView, systems, shown, all }) {
  const set = (k, v) => setView((x) => ({ ...x, [k]: v }));
  return (
    <div className="flex flex-wrap items-center gap-2" data-desk="filters" title="Every filter set here holds at once, together with the step picked above">
      <input type="search" value={view.q} onChange={(e) => set('q', e.target.value)} placeholder="Search title, employer or place" aria-label="Search jobs" data-desk="search"
        title="Shows only jobs with every word you type in the title, the employer or the place" className={`${smallCls} w-full sm:w-60`} />
      {Object.entries(FILTERS).map(([k, f]) => (
        <select key={k} value={view[k]} onChange={(e) => set(k, e.target.value)} aria-label={f.name} title={f.hint} data-desk={`filter-${k}`}
          className={`${smallCls} max-w-[11rem] ${view[k] ? 'border-accent' : ''}`}>
          <option value="">{f.name}</option>
          {(k === 'system' ? systems.map((s) => [s, s]) : f.choices).map(([v, says]) => <option key={v} value={v}>{says}</option>)}
        </select>
      ))}
      <select value={`${view.sort}${view.back ? ' back' : ''}`} onChange={(e) => { const [id, back] = e.target.value.split(' '); setView((x) => ({ ...x, sort: id, back: !!back })); }}
        aria-label="Order" title="The order of the list" data-desk="sort-phone" className={`${smallCls} sm:hidden`}>
        <option value="">In order of step</option>
        {COLUMNS.filter((c) => !['stands', 'next'].includes(c.id)).flatMap((c) => [[c.id, `By ${c.name.toLowerCase()}`], [`${c.id} back`, `By ${c.name.toLowerCase()}, reversed`]]).map(([v, says]) => <option key={v} value={v}>{says}</option>)}
      </select>
      {isNarrowed(view) && <button onClick={() => setView((x) => ({ ...EVERY, cols: x.cols, sort: x.sort, back: x.back }))} className="min-h-11 text-xs text-cyan-deep sm:min-h-0" data-desk="filters-clear" title="Shows every job again; your columns and order stay">Clear</button>}
      <span className="text-xs text-ink-faint" data-desk="shown-count" title="How many jobs these filters leave, of every job on the desk"><span className="font-mono">{shown}</span> of <span className="font-mono">{all}</span> jobs</span>
    </div>
  );
}

const MORE = [
  ['health', 'How it is running', 'The last run, the last morning email, the last night check and the mail read'],
  ['trend', 'Night by night', 'The last 14 nights’ counts side by side, so you can see where jobs are lost'],
  ['several', 'Act on several', 'Puts a tick box on every row, and one press acts on all you tick'],
  ['compare', 'Compare two', 'A pair of jobs side by side: pay, place, what each asks and where each stands'],
  ['cols', 'Columns', 'Shows, hides and orders the list’s columns'],
  ['views', 'Saved views', 'Keeps the filters, order and columns on screen under a name'],
  ['alerts', 'Alert jobs', 'Jobs from your LinkedIn and Indeed alert mail whose postings no script can read'],
  ['settings', 'Settings', 'Jobs a day, the score a pasted job is written at, the month’s cap and your standing directions'],
  ['keys', 'Keyboard', 'The keys that work on this screen'],
];
const DESK_KEYS = [['J or ↓', 'The next job'], ['K or ↑', 'The job before'], ['Enter', 'Moves the cursor into the open job’s file'], ['N', 'Takes the open job’s next step'], ['/', 'Search the list'], ['U', 'Undo the last change'], ['Ctrl K', 'Find anything'], ['?', 'This list of keys']];

// The desk's last nights, one line a night, newest first.
function NightTrend({ nights }) {
  const last = [...nights].sort((a, b) => b.day.localeCompare(a.day)).slice(0, 14);
  const heads = [['Night', 'day'], ['Came in', 'cameIn'], ['Cut by your rules', 'cut'], ['Listed twice', 'twice'], ['Gone', 'gone'], ['Waiting', 'waiting'], ['Scored', 'scored'], ['Strong', 'strong'], ['Not found', 'notFound']];
  return (
    <div data-desk="trend" title="Each night’s counts, newest first. No night before December 25, 2026 was counted">
      {!last.length ? <p className="text-xs text-ink-muted">No night is counted yet. Counting began with the run of December 25, 2026, and each night adds one line here.</p> : (
        <div className="overflow-x-auto">
          <table className="border-collapse text-xs">
            <thead><tr>{heads.map(([h]) => <th key={h} scope="col" className="whitespace-nowrap px-3 py-1.5 text-left font-medium text-ink-faint">{h}</th>)}</tr></thead>
            <tbody>{last.map((n) => <tr key={n.day} className="border-t border-line" title={`The night of ${n.day}`}>{heads.map(([h, k]) => <td key={h} className="px-3 py-1.5 font-mono text-ink">{k === 'day' ? n.day : count(n[k])}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// How the desk itself is doing: its last run step by step, its morning email, its night check, its mail and Scout.
function DeskHealth({ desk }) {
  const l = desk.last;
  const parts = l ? [['Problem', l.error], ['Jobs taken in', l.intake], ['Belt', l.belt?.said], ['Sent to the writer', l.submit], ['Back from the writer', l.collect], ['Your lessons', l.lessons], ['Alert mail', l.alerts], ["Employers' lists", l.lists], ['Night check', l.check], ['Morning email', l.digest], ['Older records', l.refreshed]].filter(([, said]) => said) : [];
  const unmatched = (desk.mail || []).filter((m) => !m.key);
  return (
    <div className="flex flex-col gap-1.5 text-xs text-ink-muted" data-desk="health" title="What the desk last did, and whether each part of it worked">
      <div data-desk="last-run">
        <p className="text-ink">{l?.at ? `Last run ${onDay(l.at)}` : 'No run yet'}</p>
        <dl className="mt-1 grid gap-x-4 gap-y-1 sm:grid-cols-[max-content_1fr]">
          {parts.map(([name, said]) => <Fragment key={name}><dt className="text-ink-faint">{name}</dt><dd className="mb-1 text-ink sm:mb-0">{said}</dd></Fragment>)}
        </dl>
      </div>
      <p className="flex flex-wrap gap-x-4 gap-y-1"><DeskClock digest={desk.digest} check={desk.check} /></p>
      <p data-desk="scout" title="When Scout last asked the desk for work">{desk.scout?.at ? `Scout last asked for work ${onDay(desk.scout.at)}` : 'Scout has not asked for work yet'}</p>
      <p data-desk="mail" title={unmatched.length ? `Matched no job: ${unmatched.slice(-5).map((m) => m.subject || '(no subject)').join('; ')}` : 'Mail sent to your job address, read and matched to its job'}>
        {(desk.mail || []).length} job mail{(desk.mail || []).length === 1 ? '' : 's'} read · {unmatched.length} matched no job
      </p>
      <p data-desk="verdict-count" title="Your Great fit and Not for me presses. The board's scorer learns from the newest of them each week; the desk saves them itself just after midnight on Monday.">
        Your verdicts: {desk.jobs.filter((j) => j.v === 'g').length} great fit · {desk.jobs.filter((j) => j.v === 'n').length} not for me
      </p>
    </div>
  );
}

// Two jobs side by side, each read whole from the desk.
function CompareTwo({ rows, first, steps }) {
  const [pair, setPair] = useState(() => [first || rows[0]?.key || '', rows.find((j) => j.key !== (first || rows[0]?.key))?.key || '']);
  const [files, setFiles] = useState({});
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    (async () => {
      for (const key of pair) {
        if (!key || files[key]) continue;
        const r = await postJson('/api/admin/desk', { action: 'get', key });
        if (!live) return;
        if (r.ok) setFiles((f) => ({ ...f, [key]: r.data })); else setError(r.data?.error || 'One of the two could not be read.');
      }
    })();
    return () => { live = false; };
  }, [pair.join()]);
  const row = (k) => rows.find((j) => j.key === k);
  const list = (items) => (items?.length ? <ul className="list-disc pl-4">{items.map((x, i) => <li key={i}>{x}</li>)}</ul> : 'Nothing');
  const lines = [
    ['Fit', (j) => j.s], ['Employer', (j) => j.c], ['Where it stands', (j) => `${steps[j.at]?.name || j.at}. ${j.why}`], ['Pay', (j) => j.y || 'Not listed'], ['Place', (j) => j.p || 'Not stated'],
    ['Job system', (j) => j.sy || 'Not read yet'], ['First seen', (j) => j.f], ['The work', (j, f) => f?.job.row.gist || 'Not summed up'],
    ['Asks beyond your record', (j, f) => list([...(f?.soft || []).map((s) => s), ...(f?.job.row.unmet || []).map((u) => u.says)])],
  ];
  return (
    <div className="flex flex-col gap-2 text-xs" data-desk="compare" title="Pick any pair of jobs in the list on screen">
      <div className="grid gap-2 sm:grid-cols-2">
        {[0, 1].map((i) => (
          <select key={i} value={pair[i]} onChange={(e) => setPair((p) => (i ? [p[0], e.target.value] : [e.target.value, p[1]]))} aria-label={i ? 'The second job' : 'The first job'} title="The jobs the filters leave, in the list’s order" className={`${smallCls} w-full min-w-0`}>
            {rows.map((j) => <option key={j.key} value={j.key}>{j.s} · {j.t} at {j.c}</option>)}
          </select>
        ))}
      </div>
      {error && <p className="text-down" role="alert">{error}</p>}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[34rem] table-fixed border-collapse">
          <tbody>
            {lines.map(([name, of]) => (
              <tr key={name} className="border-t border-line align-top" title={name}>
                <th scope="row" className="w-36 px-2 py-1.5 text-left font-medium text-ink-faint">{name}</th>
                {pair.map((k, i) => <td key={i} className="px-2 py-1.5 text-ink">{row(k) ? of(row(k), files[k]) : ''}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ColumnsPart({ view, setView }) {
  const names = [...view.cols, ...COLUMNS.map((c) => c.id).filter((id) => !view.cols.includes(id))];
  return (
    <ul className="flex flex-wrap gap-2 text-xs" data-desk="cols" title="Tick a column to show it, and move it earlier with its arrow. This browser remembers them">
      {names.map((id) => {
        const c = columnOf(id);
        const on = view.cols.includes(id);
        return (
          <li key={id} className="flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1.5">
            <label className="flex min-h-11 items-center gap-1.5 text-ink sm:min-h-0" title={c.fixed ? `${c.hint}. The list always shows this one` : c.hint}>
              <input type="checkbox" checked={on} disabled={c.fixed} onChange={() => setView((v) => withColumn(v, id, on ? 'hide' : 'show'))} title={c.fixed ? 'The list always shows this one' : `Shows or hides ${c.name}`} data-col={id} />{c.name}
            </label>
            {on && view.cols.indexOf(id) > 0 && <button onClick={() => setView((v) => withColumn(v, id, 'earlier'))} className="min-h-11 px-1.5 text-cyan-deep sm:min-h-0" title={`Moves ${c.name} one place to the left`} aria-label={`Move ${c.name} left`}>←</button>}
          </li>
        );
      })}
    </ul>
  );
}

function ViewsPart({ view, setView }) {
  const [views, setViews] = useState(() => (Array.isArray(storedHere(VIEWS_KEY, [])) ? storedHere(VIEWS_KEY, []) : []));
  const [name, setName] = useState('');
  const [said, setSaid] = useState('');
  const put = (next, says) => { setSaid(storeHere(VIEWS_KEY, next) ? says : 'This browser would not keep it, so it is gone when you leave the page.'); setViews(next); };
  const save = () => { const n = name.trim(); put([...views.filter((v) => v.name !== n), { name: n, view }].slice(-20), `Saved as “${n}”.`); setName(''); };
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs" data-desk="views" title="A view is the filters, the order and the columns on screen. The last one you used comes back by itself when you return">
      {views.map((v) => (
        <span key={v.name} className="inline-flex items-center gap-1">
          <button onClick={() => setView(asView(v.view))} className={pillCls()} title={`Shows the list as you saved it under “${v.name}”`}>{v.name}</button>
          <button onClick={() => put(views.filter((x) => x !== v), `“${v.name}” is gone.`)} className="min-h-11 px-1.5 text-ink-faint sm:min-h-0" title={`Forgets “${v.name}”; no job changes`} aria-label={`Forget ${v.name}`}>×</button>
        </span>
      ))}
      <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Name this view" aria-label="A name for this view" title="A short name for what is on screen now, such as Remote over $150k" className={`${smallCls} w-44`} />
      <button onClick={save} disabled={!name.trim()} className={pillCls()} title="Keeps the filters, order and columns on screen under this name, in this browser">Save this view</button>
      {said && <span role="status" className="text-ink-muted">{said}</span>}
    </div>
  );
}

// The jobs his alert mail named whose postings no script can read, each with its own pane.
function AlertsPart({ unread, noPay, onJudge }) {
  const [sel, setSel] = useState(null);
  return (
    <div className="grid gap-3 lg:grid-cols-[1.45fr_1fr]" data-desk="alerts" title="They pass the free screen on title, pay and place. Open one to read it on its site, or paste it to have it judged">
      {!unread.length ? <p className="text-xs text-ink-muted">None in the last three days.</p> : (
        <ul className="max-h-80 overflow-auto rounded-xl border border-line">
          {unread.map((a) => (
            <li key={a.key} data-desk="unread-row" className={`border-t border-line first:border-t-0 ${sel?.key === a.key ? 'bg-accent/5' : ''}`}>
              <button onClick={() => setSel(a)} className="w-full px-3 py-2 text-left" title={`From your ${SITE_NAME[a.site] || 'job site'} alert${a.search ? ` "${a.search}"` : ''}; its posting was never read, so it has no score`}>
                <span className="block text-sm text-ink">{a.title}</span>
                <span className="block text-xs text-ink-muted">{a.company}{a.place ? ` · ${a.place}` : ''}</span>
                <span className="block text-xs text-ink-faint">{a.pay || noPay}{a.remote === 'unconfirmed' ? ' · remote not confirmed' : ''}{a.at ? ` · ${etDayOf(a.at)}` : ''}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {sel && <AlertPane a={sel} payLabel={noPay} onJudge={() => onJudge(sel)} />}
    </div>
  );
}

function JobsGroup({ onOpenInWriter, testEffort, active = true, target = null, commands }) {
  const [desk, setDesk] = useState(null);
  const [problem, setProblem] = useState('');
  const [view, setView] = useState(() => asView(storedHere(VIEW_KEY, null)));
  const [sel, setSel] = useState(null);
  const [tab, setTab] = useState('asks');
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState(null);
  const [last, setLast] = useState([]); // the jobs his last press changed, for Undo
  const [ticked, setTicked] = useState(() => new Set());
  const [more, setMore] = useState('');
  const [scoring, setScoring] = useState(false);
  const [scoreSeed, setScoreSeed] = useState(null);
  // Live writes for a job (D137): one document, or the whole set in turn. The run lives here rather than
  // in the job file, so moving to another job while it runs neither stops it nor loses what it says. Each
  // answer is kept here too, because a job read again straight after a write may not show it yet.
  const [run, setRun] = useState(null);
  const [written, setWritten] = useState({});
  const [rev, setRev] = useState(0);
  const listRef = useRef(null);
  const fileRef = useRef(null);
  const keysRef = useRef(null);
  useEffect(() => { if (!storeHere(VIEW_KEY, view)) console.warn('this browser would not keep the list’s view; it starts over next visit'); }, [view]);

  const load = async () => {
    const r = await postJson('/api/admin/desk', { action: 'list' });
    if (!r.ok) { setProblem(r.data?.error || `The desk did not answer (${r.status}).`); return; }
    setProblem('');
    setDesk(r.data);
  };
  // Reloaded each time the desk comes back into view: it stays mounted while the Writer is open,
  // and a document written there may have landed in a job file.
  useEffect(() => { if (active) load(); }, [active]);

  const jobs = desk?.jobs || [];
  const steps = desk?.labels?.steps || {};
  const words = { ...desk?.labels?.gaps, ...desk?.labels?.marks };
  const today = etDay();
  const rank = rankOf(Object.keys(steps));
  const unstepped = narrow(jobs, { ...view, step: '' }, today);
  const rows = inOrder(narrow(jobs, view, today), view, rank);
  const turn = jobs.filter((j) => j.at === 'you').sort((a, b) => (b.wait ?? 0) - (a.wait ?? 0) || (b.s || 0) - (a.s || 0));
  const current = sel || rows[0]?.key || null;
  const entry = jobs.find((j) => j.key === current) || null;

  useEffect(() => {
    if (!current) { setFile(null); return; }
    let live = true;
    (async () => {
      const r = await postJson('/api/admin/desk', { action: 'get', key: current });
      if (!live) return;
      // A failed read of the job already open keeps it on screen, edits and all, and says so.
      setFile((f) => (r.ok ? r.data
        : f?.job?.key === current ? { ...f, stale: r.data?.error || 'Could not read this job again.' }
        : { error: r.data?.error || 'Could not open this job.' }));
    })();
    return () => { live = false; };
  }, [current, desk, rev]);
  // The open job's row is kept in sight inside the list's own box, so the page itself never jumps.
  useEffect(() => {
    const box = listRef.current;
    const row = sel && box?.querySelector(`tr[data-key="${sel}"]`);
    if (!row || box.scrollHeight <= box.clientHeight) return;
    const top = row.getBoundingClientRect().top - box.getBoundingClientRect().top;
    if (top < 40) box.scrollTop += top - 40; else if (top + row.offsetHeight > box.clientHeight) box.scrollTop += top + row.offsetHeight - box.clientHeight;
  }, [sel, view, !!desk]);

  const openJob = (key, to = {}) => {
    setSel(key);
    if (to.tab) setTab(to.tab);
    if (to.mark) showMark(to.mark);
    else if (window.matchMedia('(max-width: 1023px)').matches) setTimeout(() => fileRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 60);
  };
  const everyJob = () => setView((v) => ({ ...EVERY, cols: v.cols, sort: v.sort, back: v.back }));

  const act = async (payload, label, failed = (error) => setNote({ error })) => {
    setBusy(label);
    const r = await postJson('/api/admin/desk', payload);
    setBusy('');
    if (!r.ok) { settle(r.data); failed(r.data?.error || 'That did not work. Try again.'); return null; }
    return r.data;
  };
  // A one-job write sets its row from the desk's answer rather than re-reading the list, because the
  // list lags a write by about a minute: seven stored verdicts once counted as one.
  const settle = (d) => {
    if (d?.entry) setDesk((x) => x && { ...x, jobs: [...x.jobs.filter((j) => j.key !== d.entry.key), d.entry] });
    return d;
  };
  // Each writes one job and hands back the desk's answer, or null when it was refused.
  const one = {
    status: async (key, status, failed) => settle(await act({ action: 'status', key, status }, `status-${key}`, failed)),
    verdict: async (key, kind, reason) => settle(await act({ action: 'verdict', key, kind, reason }, `verdict-${kind}`)),
    anyway: async (key, failed) => settle(await act({ action: 'apply-anyway', key }, `apply-${key}`, failed)),
    pick: async (key, on, failed) => settle(await act({ action: 'pick', key, on }, `pick-${key}`, failed)),
    link: async (key, url) => settle(await act({ action: 'link', key, url }, 'link')),
    mine: async (key, mine) => settle(await act({ action: 'mine', key, mine }, 'mine')),
    nudged: async (key) => settle(await act({ action: 'nudged', key }, 'nudged')),
    undo: async (key, failed) => settle(await act({ action: 'undo', key }, 'undo', failed)),
    redo: async (key, kind) => settle(await act({ action: 'redo', key, kind }, `redo-${kind}`)),
    paste: async (key, text) => settle(await act({ action: 'paste', key, text }, 'paste')),
    send: async (key) => settle(await act({ action: 'send', key }, 'send')),
  };
  // One press on one job: the job stays open, what happened is said, and Undo knows what to take back.
  const press = async (key, doing, says) => {
    setSel(key);
    const d = await doing;
    if (d) { setLast([key]); setNote({ said: d.said || says(d), undo: true }); }
    return d;
  };
  const named = (d) => `${d.job.row.title} at ${d.job.row.company}`;
  const setStatus = (key, status) => press(key, one.status(key, status), (d) => `${named(d)}: ${status === 'new' ? 'back in the list' : `now ${stageOf(status)?.label || status}`}.`);
  const verdict = (kind, reason) => press(current, one.verdict(current, kind, reason), (d) => (kind === 'great' ? `${named(d)}: marked a great fit.` : `${named(d)}: closed as not for me, ${reason}.`));
  const pick = (key, on) => press(key, one.pick(key, on), (d) => `${named(d)} is ${on ? 'first in line for the day’s places' : 'back in line by its score'}.`);
  // His press on a held job (2026-12-24): it goes back on the belt, ahead of the others.
  const applyAnyway = (key) => press(key, one.anyway(key), (d) => `${named(d)} is back on the belt. ${d.entry.bl === 'preparing' ? 'Its documents are written, so it goes to Scout on the next hourly run.' : 'Its documents are written next, ahead of every other job.'}`);
  const takeBack = async (keys = last) => {
    const back = [];
    let failed = '';
    for (const key of keys) { const d = await one.undo(key, (e) => { failed = e; }); if (d) back.push(d); }
    setLast([]);
    setNote(failed && !back.length ? { error: failed } : { said: `${back.length === 1 ? `${named(back[0])}: your last change is taken back.` : `${back.length} jobs are as they were.`}${back.map((d) => (d.said ? ` ${d.said}` : '')).join('')}${failed ? ` One was not: ${failed}` : ''}` });
  };
  const take = (j) => {
    const what = j.go.do;
    if (what === 'apply-anyway') applyAnyway(j.key);
    else if (what === 'pick' || what === 'unpick') pick(j.key, what === 'pick');
    else if (what === 'reopen' || what === 'close') setStatus(j.key, what === 'close' ? 'closed' : 'new');
    else openJob(j.key, GO_TO[what]);
  };
  // The same press for every job he ticked, one after another, each setting its own row.
  const several = async (says, doing) => {
    const keys = [...ticked];
    const done = [];
    const refused = [];
    for (const [i, key] of keys.entries()) {
      setNote({ said: `${says}: ${i + 1} of ${keys.length}…` });
      const d = await doing(key, (e) => refused.push(`${jobs.find((j) => j.key === key)?.t || 'a job'}: ${e}`));
      if (d) done.push(key);
    }
    setLast(done);
    setTicked(new Set());
    setNote({ said: `${says}: ${done.length} of ${keys.length} done.${refused.length ? ` Not done: ${refused.join(' ')}` : ''}`, undo: done.length > 0 });
  };

  // A #job/<key> address, from the morning email's desk link, opens that job once the list is read, and an
  // #apply/<key> one also presses Apply anyway. That address is then replaced, so a reload never presses twice.
  useEffect(() => {
    const linked = target?.key;
    if (!linked || !desk) return;
    if (!desk.jobs.some((x) => x.key === linked)) { setNote({ error: 'The job in that link is not on the desk any more.' }); return; }
    if (!rows.some((x) => x.key === linked)) everyJob();
    openJob(linked);
    if (target.apply) { window.history.replaceState(null, '', deskLink(linked).replace(DESK_URL, window.location.pathname)); applyAnyway(linked); }
  }, [target, !!desk]);

  const tick = async (dryRun) => {
    const d = await act({ action: 'tick', dryRun }, dryRun ? 'preview' : 'run');
    // ponytail: a run rewrites many rows, so it re-reads the list and can show the old rows for about
    // a minute; the upgrade is for the run to answer with the rows it wrote, as one-job writes do.
    if (d) { setNote(d.log); load(); }
  };
  // A setting is shown from the desk's own answer, so the console shows what was saved.
  const saveConfig = async (payload, label) => {
    const d = await act({ action: 'config', ...payload }, label);
    if (d?.config) setDesk((x) => x && { ...x, config: d.config });
    return d;
  };
  const toExcel = () => {
    const chosen = ticked.size ? rows.filter((j) => ticked.has(j.key)) : rows;
    const url = URL.createObjectURL(new Blob([jobsToXlsx(chosen, { steps, words, link: deskLink })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `Jobs-${today}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setNote({ said: `${chosen.length} job${chosen.length === 1 ? '' : 's'} saved to Jobs-${today}.xlsx, in the order on screen.` });
  };
  // One request at a time, stopping at the first failure; a failed call's cost is counted, since it may
  // have been billed.
  const runWrites = async (key, title, stepsToWrite) => {
    if (run && !run.over) return;
    let state = { key, title, over: false, progress: null, spent: 0, steps: stepsToWrite.map((s) => ({ kind: s.kind, state: s.skip ? 'skipped' : 'waiting', said: s.skip || '' })) };
    const show = (patch) => { state = { ...state, ...patch }; setRun(state); };
    const mark = (i, patch) => show({ steps: state.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
    show({});
    for (let i = 0; i < stepsToWrite.length; i++) {
      const s = stepsToWrite[i];
      if (s.skip) continue;
      mark(i, { state: 'writing' });
      const onProgress = (p) => show({ progress: p });
      const r = s.kind === 'brief'
        ? await postJson('/api/admin/desk', { action: 'brief-now', key }, { onProgress })
        : await postJson('/api/admin/resume/generate', s.body, { onProgress });
      const cost = Number(r.data?.cost ?? r.data?.meta?.cost ?? 0) || 0;
      show({ progress: null, spent: state.spent + cost });
      if (!r.ok) {
        mark(i, { state: 'failed', said: r.data?.error || `it failed${r.status ? ` (${r.status})` : ''}`, cost });
        show({ steps: state.steps.map((x, j) => (j > i && x.state === 'waiting' ? { ...x, state: 'stopped', said: 'the set stops at the first failure' } : x)) });
        break;
      }
      if (s.kind === 'brief') {
        settle(r.data);
        setWritten((w) => ({ ...w, [key]: { ...w[key], brief: r.data.brief } }));
      } else {
        const version = versionFrom(r.data, 'live');
        setWritten((w) => ({ ...w, [key]: { ...w[key], [s.kind]: [...(w[key]?.[s.kind] || []), version], ...(r.data.reading ? { reading: r.data.reading } : {}) } }));
      }
      mark(i, { state: 'done', cost });
      setRev((n) => n + 1);
    }
    show({ over: true });
  };

  // The keys, read only while the desk is on screen and he is not typing somewhere.
  keysRef.current = (e) => {
    if (!active || !desk || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
    if (e.target instanceof Element && (e.target.closest('input, textarea, select, [contenteditable], [role="dialog"]') || (e.key === 'Enter' && e.target.closest('button, a, summary')))) return;
    const at = rows.findIndex((j) => j.key === current);
    const go = (n) => { const j = rows[Math.min(rows.length - 1, Math.max(0, at + n))]; if (j) setSel(j.key); };
    const keys = {
      j: () => go(1), ArrowDown: () => go(1), k: () => go(-1), ArrowUp: () => go(-1),
      Enter: () => fileRef.current?.querySelector('[role="tab"][aria-selected="true"]')?.focus(),
      n: () => { if (entry?.go?.do === 'open') fileRef.current?.querySelector('[data-desk="next-step"]')?.click(); else if (entry?.go) take(entry); },
      '/': () => showMark('[data-desk="search"]'), u: () => { if (last.length && !busy) takeBack(); }, '?': () => setMore('keys'),
    };
    const does = keys[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (does) { e.preventDefault(); does(); }
  };
  useEffect(() => {
    const on = (e) => keysRef.current(e);
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);
  // What the find box reads and does on this screen.
  if (commands) {
    commands.current = {
      jobs,
      open: (key) => { if (!rows.some((j) => j.key === key)) everyJob(); openJob(key); },
      reach: (f) => {
        if (f.more) setMore(f.more === 'menu' ? 'health' : f.more);
        if (f.tab) setTab(f.tab);
        if (f.step && !rows.some((j) => j.at === f.step)) setView((v) => ({ ...EVERY, cols: v.cols, step: f.step }));
        showMark(f.mark);
      },
    };
  }

  if (problem && !desk) return <div className="panel p-5"><p className="text-sm text-down" role="alert">{problem}</p></div>;
  if (!desk) return <p className="text-sm text-ink-faint">Opening the desk…</p>;

  const cfg = desk.config || {};
  const beltOn = !!cfg.belt?.on;
  const unread = desk.unread || [];
  const noPay = desk.labels?.marks?.['no-pay'];
  const each = more === 'several';
  const undoable = last.length ? last : file?.undo && file.job?.key === current ? [current] : [];
  const n = ticked.size;

  return (
    <div className="flex flex-col gap-3" data-desk="jobs">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto font-display text-head font-semibold text-ink" data-desk="turn-count">Your turn <span className="font-bold text-warn">{turn.length}</span></h2>
        <button onClick={() => { setScoring((v) => !v); if (!scoring) showMark('[data-desk="score-text"]'); }} aria-expanded={scoring} className={pillCls(scoring)} data-desk="score-open"
          title="Opens a box for a posting you found yourself; it is scored by the board’s own rules, and nothing is filed until you add it">Score a posting you found</button>
        <button onClick={() => saveConfig({ belt: { on: !beltOn } }, 'config')} disabled={!!busy} aria-pressed={beltOn} className={pillCls(beltOn)} data-desk="belt"
          title={beltOn ? 'The application belt is on. Each hour it reads the best new jobs, writes and checks their documents, and hands clean sets to Scout. Press to stop it; nothing more is prepared or handed over' : 'The application belt is off, so nothing is prepared or handed over. Press to let it take the best new jobs as far as your tap'}>
          Belt: {beltOn ? 'on' : 'off'}
        </button>
        <span className="text-xs text-ink-muted" data-desk="money" title={`This month. The desk: $${Number(desk.spent || 0).toFixed(2)} of $${cfg.capUsd} on reading postings and writing documents. Scout: $${Number(desk.scout?.month?.usd || 0).toFixed(2)} of $${desk.budget?.bot} on filling forms. Each stops at its limit`}>
          Desk ${Math.round(Number(desk.spent || 0))} of ${cfg.capUsd} · Scout ${Math.round(Number(desk.scout?.month?.usd || 0))} of ${desk.budget?.bot}
        </span>
        <button onClick={() => setMore((m) => (m ? '' : 'health'))} aria-expanded={!!more} className={pillCls(!!more)} data-desk="more-open" title="Everything else this screen does: undo, run now, export, columns, saved views, settings and how the desk is running">More</button>
      </div>

      <div hidden={!scoring}>
        <ScorePanel seed={scoreSeed} onOpenInWriter={onOpenInWriter} onAdded={(d) => { settle(d); everyJob(); setSel(d.key); }} />
      </div>

      {more && (
        <section className="panel flex flex-col gap-3 p-3" data-desk="more" aria-label="More">
          <div className="flex flex-wrap gap-1.5">
            <button onClick={() => takeBack(undoable)} disabled={!!busy || !undoable.length} className={pillCls()} data-desk="undo" title={undoable.length ? 'Takes back your last change: a stage, a verdict, a press on the belt, a link or a note' : 'Nothing to take back yet. It works after you change a job'}>Undo the last change</button>
            <button onClick={() => tick(false)} disabled={!!busy} className={pillCls()} data-desk="run" title="Runs the hourly job now: files new board rows, moves the belt one step and sends one batch">{busy === 'run' ? 'Running…' : 'Run now'}</button>
            <button onClick={() => tick(true)} disabled={!!busy} className={pillCls()} data-desk="preview" title="Lists what is queued for the next run and what it would cost; spends nothing">{busy === 'preview' ? 'Previewing…' : 'Preview tonight'}</button>
            <button onClick={toExcel} className={pillCls()} data-desk="export" title="Saves the jobs on screen, or only the ones you ticked, as an Excel file with every column and a link to each">Export to Excel</button>
            <a href={`${HB_PREFIX}desk-90-seconds`} className={pillCls()} data-desk="page90" title="Opens a page that explains this screen in 90 seconds; the whole handbook is beside it">The desk on one page</a>
            <a href={`${HB_PREFIX}${HB_HOME}`} className={pillCls()} data-desk="handbook" title="Opens the handbook at its one-page map of the job hunt">Handbook</a>
            <span className="mx-1 hidden w-px self-stretch bg-line sm:block" />
            {MORE.map(([id, name, hint]) => <button key={id} onClick={() => setMore(id)} aria-pressed={more === id} className={pillCls(more === id)} data-more={id} title={hint}>{name}{id === 'alerts' && <span className="font-mono">{unread.length}</span>}</button>)}
          </div>
          <div className="border-t border-line pt-3">
            {more === 'health' && <DeskHealth desk={desk} />}
            {more === 'trend' && <NightTrend nights={desk.nights || []} />}
            {more === 'compare' && <CompareTwo rows={rows} first={current} steps={steps} />}
            {more === 'cols' && <ColumnsPart view={view} setView={setView} />}
            {more === 'views' && <ViewsPart view={view} setView={setView} />}
            {more === 'alerts' && <AlertsPart unread={unread} noPay={noPay} onJudge={(a) => { setScoreSeed({ url: a.link || '', at: Date.now() }); setScoring(true); }} />}
            {more === 'settings' && <DeskSettings cfg={cfg} limits={desk.limits} budget={desk.budget} busy={busy} onSave={(p) => saveConfig(p, 'settings')} />}
            {more === 'keys' && <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs" data-desk="keys" title="They work while you are not typing in a box">{DESK_KEYS.map(([k, does]) => <Fragment key={k}><dt className="font-mono text-ink">{k}</dt><dd className="text-ink-muted">{does}</dd></Fragment>)}</dl>}
            {each && (
              <div className="flex flex-wrap items-center gap-2 text-xs" data-desk="several" title="Tick jobs in the list below. Each press then does one job after another, and Undo takes all of them back">
                <span className="text-ink-muted">{n} picked</span>
                <button onClick={() => setTicked(new Set(rows.map((j) => j.key)))} className={pillCls()} title="Ticks every job the filters leave">Pick all {rows.length}</button>
                <button onClick={() => setTicked(new Set())} disabled={!n} className={pillCls()} title="Unticks every job; nothing changes">None</button>
                <button onClick={() => several('Marked applied', (k, no) => one.status(k, 'applied', no))} disabled={!!busy || !n} className={pillCls()} data-many="applied" title="Moves every job you ticked to Applied">Mark applied</button>
                <button onClick={() => several('Closed', (k, no) => one.status(k, 'closed', no))} disabled={!!busy || !n} className={pillCls()} data-many="close" title="Closes every job you ticked; they stay under Closed">Close them</button>
                <button onClick={() => several('First in line', (k, no) => one.pick(k, true, no))} disabled={!!busy || !n} className={pillCls()} data-many="pick" title="Puts every job you ticked ahead of the others for the day’s places">Take them next</button>
                <button onClick={() => several('Back on the belt', (k, no) => one.anyway(k, no))} disabled={!!busy || !n} className={pillCls()} data-many="apply-anyway" title="Applies anyway to every job you ticked. Each needs a set of documents, so the day’s and month’s limits still hold">Apply anyway</button>
              </div>
            )}
          </div>
        </section>
      )}

      {problem && <p className="rounded-lg border border-down/40 bg-down/5 p-3 text-xs text-down" role="alert">The list could not be read again: {problem}</p>}
      {note && (
        <div className={`flex flex-wrap items-center gap-2 rounded-lg border p-2.5 text-xs ${note.error ? 'border-down/40 bg-down/5 text-down' : 'border-line bg-surface text-ink-muted'}`} role="status" data-desk="said">
          <span className="min-w-0 flex-1">
            {note.error || note.said || [note.intake, note.collect, note.belt?.said && `belt: ${note.belt.said}`, note.submit, note.lessons && `lessons: ${note.lessons}`].filter(Boolean).join(' · ')}
            {note.preview?.items?.length ? <span className="mt-2 block">{note.preview.items.map((i) => <span key={i} className="block">{i}</span>)}</span> : null}
          </span>
          {note.undo && last.length > 0 && <button onClick={() => takeBack()} disabled={!!busy} className={pillCls()} data-desk="undo-now" title="Takes back what this press changed">Undo</button>}
          <button onClick={() => setNote(null)} className="min-h-11 px-1.5 text-ink-faint sm:min-h-0" title="Puts this line away" aria-label="Put this away">×</button>
        </div>
      )}
      {run && run.key !== current && <p className="rounded-lg border border-line bg-surface p-2 text-xs text-ink-muted" role="status" data-desk="run-elsewhere">{runSays(run)}</p>}

      <TurnBand jobs={turn} current={current} busy={busy} onOpen={openJob} onTake={take} />
      <div><NightLine night={desk.night} floor={desk.floor} /><WeekLine week={desk.week} /></div>

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Where jobs stand" data-desk="steps">
        {[['', { name: 'Every job', hint: 'Every job on the desk, whatever step it is at' }], ...Object.entries(steps)].map(([k, s]) => (
          <button key={k || 'every'} onClick={() => { setView((v) => ({ ...v, step: k })); setSel(null); }} aria-pressed={view.step === k} className={pillCls(view.step === k)} data-desk={`step-${k || 'every'}`} title={s.hint}>
            {s.name} <span className="font-mono">{k ? unstepped.filter((j) => j.at === k).length : unstepped.length}</span>
          </button>
        ))}
      </div>
      <Filters view={view} setView={setView} systems={systemsOf(jobs)} shown={rows.length} all={jobs.length} />

      {!jobs.length ? (
        <div className="panel p-6 text-sm text-ink-muted">No job files yet. The hourly run files every job on the board; <strong className="text-ink">Run now</strong>, under More, files them now.</div>
      ) : (
        <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-[1.45fr_1fr]">
          <div ref={listRef} className="min-w-0 overflow-auto rounded-xl border border-line bg-surface max-lg:max-h-[80vh] lg:sticky lg:top-3 lg:h-[calc(100vh-1.5rem)]">
            <table className="block w-full border-collapse text-sm sm:table">
              <thead className="sticky top-0 z-10 hidden bg-surface sm:table-header-group" data-desk="sort" title="Press a heading to sort by it, again to turn it round, and once more for the list’s own order">
                <tr>
                  {view.cols.map((id) => {
                    const c = columnOf(id);
                    const on = view.sort === id;
                    const falling = Boolean(c.down) !== view.back;
                    return (
                      <th key={id} scope="col" aria-sort={on ? (falling ? 'descending' : 'ascending') : 'none'} className="border-b border-line px-3 py-2 text-left">
                        <button onClick={() => setView((v) => pressed(v, id))} className="whitespace-nowrap text-xs font-medium text-ink-faint hover:text-ink" title={`${c.hint}. Press to sort by it`}>{c.name}{on && <span aria-hidden="true"> {falling ? '↓' : '↑'}</span>}</button>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="block sm:table-row-group" data-desk="list">
                {rows.map((j) => (
                  <JobRow key={j.key} j={j} cols={view.cols} on={current === j.key} steps={steps} words={words} busy={busy} onOpen={openJob} onTake={take}
                    ticked={ticked.has(j.key)} onTick={each ? (k) => setTicked((t) => { const next = new Set(t); if (!next.delete(k)) next.add(k); return next; }) : null} />
                ))}
                {!rows.length && <tr title="No job passes every filter that is set"><td className="px-3 py-4 text-sm text-ink-muted" colSpan={view.cols.length}>No job passes these filters.</td></tr>}
              </tbody>
            </table>
          </div>
          <div ref={fileRef} className="min-w-0 scroll-mt-3 lg:sticky lg:top-3 lg:max-h-[calc(100vh-1.5rem)] lg:overflow-y-auto" data-desk="file">
            <DeskFile key={current || 'none'} file={file} entry={entry} steps={steps} loading={!!current && !!file?.job && file.job.key !== current} busy={busy} beltOn={beltOn} scoutUrl={web(desk.scout?.url)} tab={tab} setTab={setTab} testEffort={testEffort}
              reasons={desk.reasons} onVerdict={verdict} onTake={take} onStatus={(status) => setStatus(current, status)} onSend={() => press(current, one.send(current), (d) => `${named(d)} is handed to Scout.`).then(() => setLast([]))} onRedo={(kind) => one.redo(current, kind)}
              run={run?.key === current ? run : null} running={!!run && !run.over} written={written[current] || {}}
              onWrite={(title, stepsToWrite) => runWrites(current, title, stepsToWrite)}
              onPaste={(text) => one.paste(current, text)}
              onLink={(url) => press(current, one.link(current, url), (d) => `The employer’s page is saved for ${named(d)}.`)}
              onMine={(mine) => press(current, one.mine(current, mine), (d) => `Notes saved for ${named(d)}.`)}
              onNudged={() => press(current, one.nudged(current), (d) => `Noted that you followed up on ${named(d)}.`)}
              onUndo={() => takeBack([current])}
              onList={() => listRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })}
              onOpenInWriter={onOpenInWriter} />
          </div>
        </div>
      )}
    </div>
  );
}

const SITE_NAME = { linkedin: 'LinkedIn', indeed: 'Indeed' };
// An alert job's pane: what the mail said, the job site's link, and the paste box to have it judged. It
// offers no application pack, because there is no posting text to write from.
function AlertPane({ a, payLabel, onJudge }) {
  const site = SITE_NAME[a.site] || 'the job site';
  return (
    <div className="panel flex flex-col gap-3 p-5" data-desk="alert-pane">
      <div>
        <p className="text-sm font-semibold text-ink">Its posting was never read, so it has no score yet.</p>
        <p className="mt-1 text-xs leading-relaxed text-ink-faint">From your {site} alert{a.search ? ` "${a.search}"` : ''}{a.searchPlace ? ` in ${a.searchPlace}` : ''}. Open it on {site}, then paste the posting in the box above to have it judged by the board&rsquo;s rules.</p>
      </div>
      <div>
        <h3 className="font-display text-base font-semibold text-ink">{a.title}</h3>
        <p className="text-sm text-ink-muted">{a.company}{a.place ? ` · ${a.place}` : ''}</p>
        <p className="mt-1 text-sm text-ink-muted">{a.pay || payLabel}{a.remote === 'unconfirmed' ? ' · remote not confirmed' : ''}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {a.link && <a href={a.link} target="_blank" rel="noopener noreferrer" className="btn btn-secondary" data-desk="alert-link" title={`Opens the job on ${site} in a new tab`}>Open on {site}</a>}
        <button onClick={onJudge} className="btn btn-primary" data-desk="alert-judge" title="Puts its link in the paste box at the top; paste the posting there and press Score it">Have it judged</button>
      </div>
    </div>
  );
}

// The desk's own clock (2026-11-30): the last morning email and the last check start, each with its error.
function DeskClock({ digest, check }) {
  const when = (iso) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const last = check?.last;
  return (
    <>
      <span className={digest?.ok === false ? 'text-down' : 'text-ink-muted'} data-desk="digest-status"
        title="The morning email: one a day from 3 AM Eastern, once a check judged under the current rules has landed; a failed send is tried again the next hour">
        {!digest ? 'Morning email: none sent yet' : digest.ok ? `Morning email sent ${when(digest.at)}, ${digest.listed} job${digest.listed === 1 ? '' : 's'}` : `Morning email failed ${when(digest.at)}: ${digest.error}`}
      </span>
      <span className={last?.ok === false ? 'text-down' : 'text-ink-muted'} data-desk="check-status"
        title="The check the desk starts from 1 AM Eastern, or a jobs refresh you start on the Data page; a refused start is tried again the next hour">
        {check?.landed && check.rules >= 2 ? `Last check landed ${when(check.landed)}` : 'No check under the current rules has landed'}
        {last ? (last.ok ? ` · last started ${when(last.at)} by ${last.by === 'you' ? 'you' : 'the desk'}` : ` · GitHub refused the start of ${when(last.at)}: ${last.error}`) : ''}
      </span>
    </>
  );
}

/* ── Score a posting you found (D103) ────────────────────────────────────────────
   Indeed and LinkedIn cannot be read by any script, so he pastes the posting here.
   The Worker reads the facts out of it and scores it by the board's own rules
   (scripts/lib/job-rubric.mjs), then shows each filter's verdict. Nothing is filed
   until he presses Add to my jobs. */
const BAND = (s) => (s >= 80 ? 'Excellent fit' : s >= 65 ? 'Good fit, worth applying' : s >= 50 ? 'A stretch' : s >= 30 ? 'Reach or weak fit' : 'Not a fit');
function ScorePanel({ onOpenInWriter, onAdded, seed }) {
  const [text, setText] = useState('');
  const [url, setUrl] = useState('');
  const panelRef = useRef(null);
  const textRef = useRef(null);
  const [busy, setBusy] = useState('');
  const [card, setCard] = useState(null);
  const [error, setError] = useState('');
  const [addedKey, setAddedKey] = useState('');
  const score = async () => {
    setError(''); setCard(null); setAddedKey('');
    if (text.trim().length < 200) { setError('Paste the whole posting: at least a few sentences, title included.'); return; }
    setBusy('score');
    const r = await postJson('/api/admin/desk', { action: 'score', text, url });
    setBusy('');
    if (!r.ok) { setError(r.data?.error || `Scoring failed${r.status ? ` (${r.status})` : ''}.`); return; }
    setCard(r.data);
  };
  const add = async () => {
    setBusy('add');
    const r = await postJson('/api/admin/desk', { action: 'add', card, text });
    setBusy('');
    if (!r.ok) { setError(r.data?.error || 'Not added — try again.'); return; }
    setAddedKey(r.data.key);
    onAdded?.(r.data);
  };
  const clear = () => { setText(''); setUrl(''); setCard(null); setError(''); setAddedKey(''); };
  // "Have it judged" on an alert job: its link goes in, and the box waits for the posting he pastes.
  useEffect(() => {
    if (!seed) return;
    setUrl(seed.url); setCard(null); setError(''); setAddedKey('');
    panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    textRef.current?.focus({ preventScroll: true });
  }, [seed]);
  return (
    <div ref={panelRef} className="panel flex flex-col gap-3 p-4" data-desk="score-panel">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-base font-semibold text-ink">Score a posting you found</h2>
        <span className="text-xs text-ink-faint">Copied from Indeed, LinkedIn or anywhere. Scored by the board&rsquo;s own rules.</span>
      </div>
      <textarea ref={textRef} data-desk="score-text" rows={card ? 3 : 5} value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste the whole job posting here, title and pay included…" className={inputCls} title="The posting text; page menus around it are fine, the scorer reads past them. Up to 20,000 characters are read." />
      <div className="flex flex-wrap items-center gap-2">
        <input value={url} onChange={(e) => setUrl(e.target.value)} data-desk="score-url" placeholder="Link to the posting (optional)" className={`${inputCls} sm:max-w-sm`} title="Kept on the job file if you add it to your jobs" />
        <button onClick={score} disabled={!!busy || text.trim().length < 200} className="btn btn-primary disabled:opacity-50" title="Reads the facts out of the posting, then scores it with the board's rubric; about 5 cents">
          {busy === 'score' ? 'Scoring…' : 'Score it'}
        </button>
        {(text || card) && <button onClick={clear} disabled={!!busy} className="text-xs text-cyan-deep disabled:opacity-50" title="Empties the box for the next posting">Clear</button>}
      </div>
      {error && <p className="text-sm text-down" role="alert">{error}</p>}
      {card && (
        <div className="flex flex-col gap-2 rounded-xl border border-line bg-surface/60 p-3" data-desk="scorecard">
          <p className="text-sm text-ink-muted"><strong className="text-ink">{card.title}</strong>{card.company ? ` · ${card.company}` : ''}{card.location ? ` · ${card.location}` : ''}{card.salary ? ` · ${card.salary}` : ''}</p>
          {card.verdict === 'refused' ? (
            <p className="text-sm text-down" role="status">{card.reason || card.gates?.[0]}</p>
          ) : (
            <>
              <p className="flex flex-wrap items-baseline gap-2">
                <span className="font-mono text-2xl text-ink" title="The board's fit score, 0 to 100">{card.score}</span>
                <span className="text-sm text-ink">{BAND(card.score)}</span>
                <span className="text-xs text-ink-faint">{card.familyLabel} · the board keeps {card.floor} and over</span>
              </p>
              {card.aiShare && <p className="text-sm text-ink" data-desk="ai-share">{SHARE_WORDS[card.aiShare] || card.aiShare}.</p>}
              {card.gist && <p className="text-sm text-ink-muted" data-desk="gist"><span className="text-ink-faint">The work: </span>{card.gist}</p>}
              <p className="text-sm leading-relaxed text-ink-muted">{card.why}</p>
              {card.gaps?.length > 0 && (
                <p className="flex flex-wrap gap-1.5" data-desk="gaps">
                  {card.gaps.map((g) => <span key={g.flag} className="rounded-full border border-accent/40 px-2 py-0.5 text-xs text-ink-muted" title="What this job asks that you do not have yet. It never lowers the score, and the public board never shows it.">{g.says || g.flag}</span>)}
                </p>
              )}
              {card.flags?.length > 0 && <p className="flex flex-wrap gap-1.5">{card.flags.map((f) => <span key={f} className="rounded-full border border-line px-2 py-0.5 text-xs text-ink-muted">{f}</span>)}</p>}
            </>
          )}
          {card.gates?.length > 0 && card.verdict !== 'refused' && <ul className="list-disc pl-4 text-xs text-ink-muted">{card.gates.map((g) => <li key={g}>{g}</li>)}</ul>}
          <p className="text-xs text-ink-faint" data-desk="shown">{card.shown ? 'The board would show this one.' : card.place === 'private' ? 'The board would hold this one on your private list, on your desk only.' : 'The board would not show this one.'} {card.cost ? `Cost $${Number(card.cost).toFixed(3)}.` : ''}</p>
          {!card.shown && card.placeReasons?.length > 0 && (
            <p className="flex flex-wrap gap-1.5" data-desk="held">
              {card.placeReasons.map((h) => <span key={h.reason} className="rounded-full border border-line px-2 py-0.5 text-xs text-ink-muted" title="Why the board would not show it">{h.says}</span>)}
            </p>
          )}
          {card.unmet?.length > 0 && <ul className="list-disc pl-4 text-xs text-ink-muted" data-desk="unmet" title="What the posting requires that your record does not show">{card.unmet.map((u, i) => <li key={i}>{u.says}</li>)}</ul>}
          {card.verdict === 'scored' && (
            <div className="flex flex-wrap gap-2">
              <button onClick={add} disabled={!!busy || !!addedKey} className="btn btn-secondary disabled:opacity-50" title="Files it in your jobs below, with its posting, so it gets a brief and drafts like any board job">
                {addedKey ? 'Added to your jobs ✓' : busy === 'add' ? 'Adding…' : 'Add to my jobs'}
              </button>
              <button onClick={() => onOpenInWriter({ text, jobKey: addedKey, title: `${card.title}${card.company ? ` at ${card.company}` : ''}` })} className="btn btn-secondary" title={addedKey ? 'Opens the Writer on this posting; documents save to its job file' : 'Opens the Writer on this posting'}>Open in writer</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const FILE_TABS = [
  ['asks', 'What it asks', 'What the posting asks beyond your record, then the reading of it line by line'],
  ['docs', 'Documents', 'The résumé, the letter and the other documents, the employer brief, and the buttons that write them'],
  ['score', 'Score', 'How the score was made, and where you teach the scorer'],
  ['posting', 'Posting', 'The posting as it was saved, its link, and a link that opens this job here'],
  ['notes', 'Notes and dates', 'Your own notes, contacts and dates, the follow-up and the interview brief'],
  ['past', 'History', 'Every change to this job, and the form you approved'],
];
const byDay = (a, b) => a.day.localeCompare(b.day);

// His own notes, contacts and dates on a job. What he typed stays until he saves it; a change taken back
// puts the saved words here again.
function JobNotes({ job, busy, onSave }) {
  const from = (m) => ({ note: m?.note || '', contacts: m?.contacts || [], dates: [...(m?.dates || [])].sort(byDay) });
  const [form, setForm] = useState(() => from(job.mine));
  const [said, setSaid] = useState('');
  const saved = JSON.stringify(from(job.mine));
  const was = useRef(saved);
  useEffect(() => {
    const before = was.current;
    was.current = saved;
    setForm((f) => (JSON.stringify(f) === before ? from(job.mine) : f));
  }, [saved]);
  const change = (list, i, patch) => setForm((f) => ({ ...f, [list]: patch ? f[list].map((x, k) => (k === i ? { ...x, ...patch } : x)) : f[list].filter((_, k) => k !== i) }));
  const add = (list, blank) => setForm((f) => ({ ...f, [list]: [...f[list], blank] }));
  const save = async () => {
    const d = await onSave(form);
    if (!d) return;
    was.current = JSON.stringify(from(d.job.mine));
    setForm(from(d.job.mine));
    setSaid((d.warnings || []).join(' ') || 'Saved.');
  };
  const dirty = JSON.stringify(form) !== saved;
  return (
    <div className="flex flex-col gap-3" data-desk="notes" title="Private to you. Nothing here is ever sent to an employer or to Scout">
      <label className="flex flex-col gap-1 text-xs text-ink-muted">Your note
        <textarea rows={4} value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} data-desk="note-text" className={inputCls} placeholder="Anything you want to remember about this job…" title="Your own words about this job; only you see them" />
      </label>
      <div className="flex flex-col gap-1.5">
        <p className="text-xs text-ink-muted">Dates. The job moves to your turn when one comes.</p>
        {form.dates.map((d, i) => (
          <div key={i} className="flex flex-wrap items-center gap-1.5">
            <input type="date" value={d.day} onChange={(e) => change('dates', i, { day: e.target.value })} aria-label="The day" title="The day this job should come back to your turn" className={`${smallCls} w-36`} />
            <input value={d.what} onChange={(e) => change('dates', i, { what: e.target.value })} maxLength={80} placeholder="What it is, such as a call" aria-label="What it is" title="What happens that day, in a few words" className={`${smallCls} min-w-0 flex-1`} />
            <label className="flex min-h-11 items-center gap-1 text-xs text-ink-muted sm:min-h-0" title="A date that is done no longer puts the job on your turn"><input type="checkbox" checked={!!d.done} onChange={(e) => change('dates', i, { done: e.target.checked })} title="Ticks this date off" />Done</label>
            <button onClick={() => change('dates', i)} className="min-h-11 px-1.5 text-ink-faint sm:min-h-0" title="Takes this date off the job once you save" aria-label="Remove this date">×</button>
          </div>
        ))}
        <button onClick={() => add('dates', { day: etDay(), what: '', done: false })} className={`${pillCls()} self-start`} data-desk="add-date" title="Adds a date, such as an interview or a day to follow up">Add a date</button>
      </div>
      <div className="flex flex-col gap-1.5">
        <p className="text-xs text-ink-muted">Contacts</p>
        {form.contacts.map((c, i) => (
          <div key={i} className="flex flex-wrap items-center gap-1.5">
            <input value={c.name} onChange={(e) => change('contacts', i, { name: e.target.value })} maxLength={80} placeholder="Name and role" aria-label="Name and role" title="Who they are" className={`${smallCls} min-w-0 flex-1`} />
            <input value={c.how} onChange={(e) => change('contacts', i, { how: e.target.value })} maxLength={160} placeholder="Email, phone or link" aria-label="How to reach them" title="How to reach them" className={`${smallCls} min-w-0 flex-1`} />
            <button onClick={() => change('contacts', i)} className="min-h-11 px-1.5 text-ink-faint sm:min-h-0" title="Takes this person off the job once you save" aria-label="Remove this contact">×</button>
          </div>
        ))}
        <button onClick={() => add('contacts', { name: '', how: '' })} className={`${pillCls()} self-start`} data-desk="add-contact" title="Adds a person at the employer, such as a recruiter">Add a contact</button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={save} disabled={!!busy || !dirty} className={goCls} data-desk="save-notes" title={dirty ? 'Saves the note, the dates and the contacts on this job' : 'Nothing here has changed since it was saved'}>{busy === 'mine' ? 'Saving…' : 'Save notes'}</button>
        {said && !dirty && <span role="status" className="text-xs text-ink-muted">{said}</span>}
      </div>
    </div>
  );
}

// Text he copies out: a box he can read, and a button that says whether the copy worked.
function CopyBox({ text, what, hint, rows = 1, mark }) {
  const [said, setSaid] = useState('');
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setSaid('Copied.'); } catch { setSaid('The browser refused the copy. Select the text and copy it yourself.'); }
  };
  return (
    <div className="flex flex-wrap items-center gap-2" data-desk={mark} title={hint}>
      <textarea readOnly rows={rows} value={text} onFocus={(e) => e.target.select()} aria-label={what} title={hint} className={`${inputCls} min-h-11 min-w-0 flex-1 text-xs`} />
      <button onClick={copy} className={pillCls()} title={`Copies ${what}`}>Copy</button>
      {said && <span role="status" className="text-xs text-ink-muted">{said}</span>}
    </div>
  );
}

function DeskFile({ file, entry: listed, steps = {}, loading, busy, beltOn = false, scoutUrl = '', tab, setTab, onTake, onSend, onStatus, onRedo, onPaste, onLink, onMine, onNudged, onUndo, onList, onOpenInWriter, testEffort, reasons, onVerdict, run = null, running = false, written = {}, onWrite }) {
  const [paste, setPaste] = useState('');
  const [address, setAddress] = useState('');
  const [questions, setQuestions] = useState('');
  const [picking, setPicking] = useState(false);
  if (!file) return <div className="panel p-5 text-sm text-ink-faint">Pick a job from the list.</div>;
  if (file.error) return <div className="panel p-5 text-sm text-down" role="alert">{file.error}</div>;
  // Until the picked job's file arrives, nothing here may act on the job shown before it.
  if (loading) return <div className="panel p-5 text-sm text-ink-faint" role="status" data-desk="opening">Opening this job…</div>;
  const { job, docs } = file;
  const r = job.row || {};
  const entry = listed || file.entry || {};
  const step = steps[entry.at] || { name: stageOf(job.status)?.label || job.status, tone: 'off' };
  // The desk says what a redraft is written from: the posting text (never the scorer's verdict on it),
  // whether that is only a summary, and his standing direction for each kind.
  const summary = file.fromSummary ?? !WHOLE_POSTING_FROM.includes(job.posting?.from);
  const postingText = job.posting?.text || '';
  const jd = file.posting || postingText || `${r.title} at ${r.company}${r.place ? ` (${r.place})` : ''}.`;
  // A job the finder could not confirm links only to a big job site he trusts, named, or to nothing (D110).
  const site = trustedSite(r.url);
  const link = job.pasted ? ['Posting ↗', 'The link you gave when you pasted it']
    : r.direct ? ['Employer page ↗', 'The employer’s own posting']
    : job.confirmed === false ? (site ? [`${site} ↗`, `The job as ${site} lists it; the finder could not find it on the employer’s own site`] : null)
    : ['Copy site ↗', 'The copy site that listed it; the employer’s page may differ'];
  // Send to Scout (D159): his own press for one job, held by the belt or never on it. The desk hands it over
  // with the newest saved documents; the belt's own hand-over needs no press.
  const bothDrafts = docs?.resume?.length > 0 && docs?.cover?.length > 0;
  const withScout = (entry.bl || job.belt?.st) === 'offered';
  const sendWhy = withScout ? 'Scout has this job already' : !beltOn ? 'The application belt is off, so nothing is handed over' : !bothDrafts ? 'Needs a saved résumé and cover letter first'
    : 'Hands this job and its newest résumé and letter to Scout, who fills the employer’s form and asks you on your phone before anything is submitted';
  const section = (label, children) => (
    <div className="border-t border-line pt-3 first:border-t-0 first:pt-0">
      <p className="mono-label mb-2 text-ink-faint">{label}</p>
      {children}
    </div>
  );
  // Live writes (D137). Each document goes to the writer with the posting, his standing direction and the
  // job's key, so the Worker reads the posting once for the job, gives each document a second read, and
  // saves it on this job. A document just written is shown from its own answer until the job reads back.
  const docsOf = (kind) => {
    const saved = docs?.[kind] || [];
    const extra = (written[kind] || []).filter((x) => !saved.some((s) => s.at === x.at));
    return [...saved, ...extra].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  };
  const brief = written.brief || job.brief;
  const reading = written.reading || job.reading;
  const soft = file.soft || [];
  const bodyFor = (kind) => ({ kind, jobKey: job.key, docId: `${job.key}-${kind}`, jobDescription: jd, fromSummary: summary, direction: file.direction?.[kind] || '', notes: '', ...(kind === 'answers' ? { questions } : {}), ...testEffort });
  const title = `${r.title} at ${r.company}`;
  const writeOne = (kind) => onWrite(title, [kind === 'brief' ? { kind } : { kind, body: bodyFor(kind) }]);
  const writeSet = () => onWrite(title, [
    brief ? { kind: 'brief', skip: 'this job already has one' } : { kind: 'brief' },
    ...SET_KINDS.map((kind) => (kind === 'answers' && !questions.trim() ? { kind, skip: 'the questions box is empty' } : { kind, body: bodyFor(kind) })),
  ]);
  const draftSection = (kind) => (docsOf(kind).length
    ? <DocEditor key={`${job.key}-${kind}`} kind={kind} jobKey={job.key} docId={`${job.key}-${kind}`} versions={docsOf(kind)} total={Math.max(docs?.[kind]?.length || 0, docsOf(kind).length)}
        jobDescription={jd} fromSummary={summary} direction={file.direction?.[kind] || ''} questions={questions} testEffort={testEffort} />
    : !DOC_KINDS.some(([k]) => k === kind) ? <p className="text-sm text-ink-muted">Not written yet. Its button under Write for this job writes it.</p>
    : (
      <div className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
        <span>{workSays(job.work?.[kind], job)}</span>
        {job.work?.[kind] !== 'sent' && job.work?.[kind] !== 'queued' && (
          <button onClick={() => onRedo(kind)} disabled={!!busy} className={pillCls()} title="Adds it to the next run's batch">Draft in the next run</button>
        )}
      </div>
    ));
  const part = (id, children) => <div key={id} role="tabpanel" aria-label={FILE_TABS.find(([k]) => k === id)[1]} hidden={tab !== id} data-tab={id}><div className="flex flex-col gap-3">{children}</div></div>;
  const way = wayOf(entry, job, docs);

  return (
    <div className="panel flex flex-col gap-3 p-4">
      {file.stale && <p className="rounded-lg border border-down/40 bg-down/5 p-2 text-xs text-down" role="alert" data-desk="stale">This job could not be read again, so it shows as it was: {file.stale}</p>}
      <div>
        <button onClick={onList} className="mb-1 min-h-11 text-xs text-cyan-deep lg:hidden" title="Goes back up to the list of jobs">↑ Back to the list</button>
        <h3 className="font-display text-xl font-semibold leading-snug text-ink">{r.title}</h3>
        <p className="mt-0.5 text-sm text-ink-muted">{r.company} · {r.place || r.location}{r.salary ? ` · ${r.salary}` : ''} · fit <span className="font-mono text-ink">{r.score}</span></p>
        <p className="mt-1 flex flex-wrap gap-1.5 text-xs text-ink-faint empty:hidden">
          {summary && <span className="rounded border border-line px-1.5 text-warn" title="The feed sent only a summary, so the drafts were written from it. Paste the full posting under Posting to redraft.">drafted from a summary</span>}
          {job.onBoard === false && !job.pasted && <span title="No source has returned it lately; the posting may be closed">no longer on the board</span>}
          {job.pasted && <span title="You pasted this one from a job site; the board never found it">pasted from a job site</span>}
          {job.confirmed === false && <span className="rounded border border-line px-1.5 text-warn" title="The finder could not find this job on the employer’s own site, so the public board leaves it out and nothing is drafted for it unless you ask. Check it is still open before you apply.">not confirmed at the employer</span>}
        </p>
      </div>
      <div className={`flex flex-wrap items-center gap-3 rounded-xl border p-3 ${entry.at === 'you' ? 'border-accent' : 'border-line'}`} data-desk="next" title="Where this job stands, why, and the one press that moves it on">
        <p className="min-w-0 flex-1 text-sm leading-relaxed text-ink-muted"><Dot tone={step.tone} /><strong className="font-semibold text-ink">{step.name}.</strong> {entry.at === 'held' && job.belt?.why ? job.belt.why : entry.why}</p>
        <NextStep j={entry.go ? entry : null} busy={busy} onTake={onTake} strong />
      </div>
      <ol className="grid grid-cols-6 gap-1 text-xs" data-desk="way" title="How far this job has come. A blue bar is a part that is done">
        {WAY.map((w, i) => <li key={w} data-done={way[i]} className={`border-t-[3px] pt-1 ${way[i] ? 'border-accent text-ink' : 'border-line-2 text-ink-faint'}`}>{w}{way[i] && <span className="sr-only"> (done)</span>}</li>)}
      </ol>
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Parts of this job’s file">
        {FILE_TABS.map(([id, name, hint]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={pillCls(tab === id)} title={hint}>{name}</button>)}
      </div>

      {part('asks', <>
        {section('Beyond your record', (
          <div data-desk="soft" title="Requirements your record does not show that did not stop the job. They go on Scout’s card too, beside the filled form">
            {soft.length ? <><ul className="list-disc pl-4 text-sm text-ink">{soft.map((s, i) => <li key={i}>{s}</li>)}</ul><p className="mt-1.5 text-xs text-ink-faint">None of these stops the job. They go on Scout’s card too, beside the filled form.</p></>
              : <p className="text-sm text-ink-muted">{reading?.evidence ? 'Nothing it requires is missing from your record.' : 'Its posting has not been read against your record yet.'}</p>}
          </div>
        ))}
        {(r.gist || file.gaps?.length > 0 || job.nearMiss || r.unmet?.length > 0) && section('What the job is', (
          <div className="flex flex-col gap-1.5">
            {r.gist && <p className="text-sm text-ink-muted" data-desk="gist"><span className="text-ink-faint">The work: </span>{r.gist}</p>}
            {job.nearMiss && <p className="text-xs text-ink-faint" data-desk="near-miss" title="The public board leaves it out, and nothing of it is drafted until you put it on the main list or give it a stage">On your private list{file.held?.length ? ':' : ', not the public board.'}</p>}
            {job.nearMiss && file.held?.length > 0 && (
              <p className="flex flex-wrap gap-1.5" data-desk="held">
                {file.held.map((h) => <span key={h.reason} className="rounded-full border border-line px-2 py-0.5 text-xs text-ink-muted" title="Why the board holds it here rather than on the public page">{h.says}</span>)}
              </p>
            )}
            {r.unmet?.length > 0 && <ul className="list-disc pl-4 text-xs text-ink-muted" data-desk="unmet" title="What the posting requires that your record does not show">{r.unmet.map((u, i) => <li key={i}>{u.says}</li>)}</ul>}
            {file.gaps?.length > 0 && (
              <p className="flex flex-wrap gap-1.5" data-desk="gaps">
                {file.gaps.map((g) => <span key={g.flag} className="rounded-full border border-accent/40 px-2 py-0.5 text-xs text-ink-muted" title="What this job asks that you do not have yet. It never lowers the score, and the public board never shows it.">{g.says || g.flag}</span>)}
              </p>
            )}
          </div>
        ))}
        {section('The reading of this posting', reading?.evidence ? (
          <div className="flex flex-col gap-2 text-sm" data-desk="reading" title="Each thing the posting asks, with the part of your record that answers it">
            <p className="text-ink">{[reading.roleKind, reading.level].filter(Boolean).join(' · ')}{reading.aiWeight != null ? ` · AI ${reading.aiWeight} of 100` : ''}</p>
            <ul className="flex flex-col gap-1 text-ink-muted">
              {reading.evidence.map((e, i) => (
                <li key={i} data-must={e.kind}>
                  <span className="font-mono text-xs text-ink-faint">{e.kind === 'nice' ? 'nice to have · ' : 'must · '}</span>
                  <span className="text-ink">{e.requirement}</span>
                  {e.entries?.length > 0 && <span className="font-mono text-xs"> — {e.entries.join(', ')}</span>}
                  {e.gap && <span className="text-warn"> — gap: {e.gap}</span>}
                </li>
              ))}
            </ul>
            {reading.asks?.length > 0 && <p className="text-ink-muted">The application also asks for: {reading.asks.join('; ')}.</p>}
            <Warnings items={reading.warnings} />
            <p className="text-xs text-ink-faint">Read {reading.by === 'overnight' ? 'overnight' : 'before the first document'}{reading.at ? ` on ${new Date(reading.at).toLocaleDateString()}` : ''}{reading.cost ? ` · $${Number(reading.cost).toFixed(2)}` : ''}. Every document for this job is written from it.</p>
          </div>
        ) : <p className="text-sm text-ink-muted" data-desk="reading" title="Each thing the posting asks, with the part of your record that answers it">Not read yet. The first document written for this job reads the posting first, and every later one reuses that reading.</p>)}
      </>)}

      {part('docs', <>
        {section('Write for this job', (
          <div className="flex flex-col gap-2" data-desk="writer" title="Each button writes now, as a live call billed to this month’s desk spend">
            <textarea rows={3} value={questions} onChange={(e) => setQuestions(e.target.value)} data-desk="questions" className={inputCls}
              placeholder="Paste the application's own questions here, if it asks any…"
              title="The written questions the application asks. The answers document answers each one in order; Write the set skips the answers while this is empty" />
            <div className="flex flex-wrap items-center gap-2">
              <button onClick={writeSet} disabled={running || !!busy} className={goCls} data-desk="write-set"
                title="Writes one after another: an employer brief if this job has none, then the résumé, the cover letter, the proof piece, the answers to the questions above and the private gap sheet. Each is a live call billed to this month's desk spend, and its cost shows as it lands">
                Write the set
              </button>
              {SET_KINDS.map((kind) => (
                <button key={kind} onClick={() => writeOne(kind)} disabled={running || !!busy || (kind === 'answers' && !questions.trim())} className={pillCls()} data-desk={`write-${kind}`}
                  title={kind === 'answers' && !questions.trim() ? "Paste the application's questions in the box above first" : `Writes ${WRITE_SAYS[kind]}, now, as a live call; a new version goes beside any saved ones`}>
                  Write the {STEP_NOUN[kind].toLowerCase()}
                </button>
              ))}
              <button onClick={() => writeOne('brief')} disabled={running || !!busy} className={pillCls()} data-desk="write-brief"
                title="Researches the employer now with web search and saves the brief with its sources on this job; the cover letter then cites employer facts only from it">
                Research the employer now
              </button>
            </div>
            {run && <SetSteps run={run} />}
          </div>
        ))}
        <div className="flex flex-col gap-3" data-desk="docs" title="Every version is kept. Edit a document here and save it as the newest">
          {section('Résumé draft', draftSection('resume'))}
          {section('Cover letter draft', draftSection('cover'))}
          {section('Proof piece', draftSection('proof'))}
          {section('Application answers', draftSection('answers'))}
          {section('Gap sheet · private, never send it', draftSection('gaps'))}
        </div>
        {section(`Company brief${brief?.sources?.length ? ` · ${brief.sources.length} source${brief.sources.length > 1 ? 's' : ''}` : ''}`, brief ? (
          <div className="flex flex-col gap-2" data-desk="brief" title="What the web says about this employer, with its sources; the cover letter cites employer facts only from it">
            {brief.warnings?.length > 0 && <ul className="text-xs text-warn" data-desk="brief-warnings">{brief.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
            <div className="whitespace-pre-wrap text-sm leading-relaxed text-ink-muted">{brief.markdown}</div>
            {brief.sources?.length > 0 && (
              <ul className="text-xs">{brief.sources.map((s) => <li key={s.url}><a href={s.url} target="_blank" rel="noopener" className="text-cyan-deep" title={s.url}>{s.title}</a></li>)}</ul>
            )}
            <button onClick={() => onRedo('brief')} disabled={!!busy} className="min-h-11 self-start text-xs text-cyan-deep disabled:opacity-50 sm:min-h-0" title="Writes the brief again in the next run">Redo the brief</button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2 text-sm text-ink-muted" data-desk="brief" title="What the web says about this employer, with its sources; the cover letter cites employer facts only from it">
            <span>{workSays(job.work?.brief, job)}</span>
            {job.work?.brief !== 'sent' && job.work?.brief !== 'queued' && <button onClick={() => onRedo('brief')} disabled={!!busy} className={pillCls()} title="Adds a company brief for this job to the next run's batch">Brief in the next run</button>}
          </div>
        ))}
      </>)}

      {part('score', <>
        {section('Teach the scorer', (
          <div data-desk="verdict" title="Your presses teach the board’s scorer; the desk saves the week’s for it just after midnight on Monday">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-ink-muted">
                {job.verdict ? `${job.verdict.kind === 'great' ? 'You marked it a great fit' : `Not for me: ${job.verdict.reason}`} on ${new Date(job.verdict.at).toLocaleDateString()}` : 'Was this score right for you?'}
              </span>
              {job.verdict?.kind !== 'great' && (
                <button onClick={() => { setPicking(false); onVerdict('great'); }} disabled={!!busy} className={pillCls()}
                  title="Teaches the board's scorer that jobs like this suit you; the desk saves the week's presses for it just after midnight on Monday">Great fit</button>
              )}
              <button onClick={() => setPicking((p) => !p)} disabled={!!busy} aria-expanded={picking} className={pillCls(picking)}
                title="Asks why, then closes the job and teaches the board's scorer to score jobs like it down">Not for me</button>
            </div>
            {picking && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5" role="group" aria-label="Why it is not for you">
                {reasons.map((x) => (
                  <button key={x} onClick={() => { setPicking(false); onVerdict('not', x); }} disabled={!!busy} className={pillCls()}
                    title={`Not for me: ${x}. Closes the job and teaches the scorer.`}>{x}</button>
                ))}
                <button onClick={() => setPicking(false)} className="min-h-11 text-xs text-cyan-deep sm:min-h-0" title="Puts the reasons away; nothing changes">Cancel</button>
              </div>
            )}
          </div>
        ))}
        {section('How this was scored', <div data-desk="trail" title="Each step that made the score, in order, with a link to the page that explains it"><TrailList trail={job.trail} /></div>)}
      </>)}

      {part('posting', <>
        {section('Its page at the employer', (
          <div className="flex flex-col gap-2" data-desk="link-box" title="The address Scout and the open check use for this job">
            {web(r.url) && link && <a href={web(r.url)} target="_blank" rel="noopener" className={`${pillCls()} self-start`} title={link[1]}>{link[0]}</a>}
            {job.confirmed === false && <p className="text-sm text-ink-muted">The search did not find this job on the employer’s own site. If you have its address, paste it here and the job goes on.</p>}
            <div className="flex flex-wrap items-center gap-2">
              <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="https://…" aria-label="The job’s address at the employer" data-desk="link-url" className={`${smallCls} min-w-0 flex-1`} title="The job’s own page on the employer’s site, not on LinkedIn or Indeed. It is checked for being open before it is saved" />
              <button onClick={async () => { if (await onLink(address)) setAddress(''); }} disabled={!!busy || !/^https:\/\/\S+\.\S+/.test(address.trim())} className={pillCls()} data-desk="link-save" title="Checks that the job is open there, then saves this as its address">{busy === 'link' ? 'Checking…' : 'Use this address'}</button>
            </div>
          </div>
        ))}
        {section('A link that opens this job here', <CopyBox text={deskLink(job.key)} what="the link to this job" hint="Opens this job on your desk; only you can open it" mark="copy-link" />)}
        {section('Posting, saved the day it was found', (
          <div className="flex flex-col gap-2" data-desk="posting" title="Kept here even after the employer takes the page down">
            <div className="max-h-72 overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-surface p-3 text-xs leading-relaxed text-ink-muted">{postingText || 'No posting text came with this job.'}</div>
            <details open={summary}>
              <summary className="cursor-pointer text-xs text-cyan-deep" title="Opens a box for the employer’s whole posting, when what is saved here is short or wrong">Paste a fuller posting</summary>
              <div className="mt-2 flex flex-col gap-2">
                <textarea rows={4} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="Paste the full posting here to redraft from it…" className={inputCls} title="The employer's full posting; at least 200 characters" />
                <button onClick={() => { onPaste(paste); setPaste(''); }} disabled={paste.trim().length < 200 || !!busy} className={`${pillCls()} self-start`} title="Saves the full posting and queues fresh drafts for the next run">Use this posting</button>
              </div>
            </details>
          </div>
        ))}
      </>)}

      {part('notes', <>
        {section('Your notes', <JobNotes key={job.key} job={job} busy={busy} onSave={onMine} />)}
        {section('A follow-up, if they go quiet', (
          <div className="flex flex-col gap-2" data-desk="nudge" title="After 14 days with no reply this job comes back to your turn with this text. Nothing is ever sent for you">
            <CopyBox text={file.nudge || ''} what="the follow-up" hint="A short, honest follow-up. Copy it into your own mail; nothing is sent from here" rows={7} mark="nudge-text" />
            <button onClick={onNudged} disabled={!!busy || entry.at === 'closed'} className={`${pillCls()} self-start`} data-desk="nudged" title="Notes today as the day you followed up, so the job leaves your turn">I followed up</button>
          </div>
        ))}
        {section('Interview brief', (
          <p className="text-sm text-ink-muted" data-desk="interview-brief" title="Scout writes it from your record, the posting and the employer brief once their mail asks to talk">
            {web(file.briefPage) ? <a href={web(file.briefPage)} target="_blank" rel="noopener noreferrer" className={pillCls()} title="Opens the brief Scout wrote for this interview">Read the brief ↗</a> : 'Scout writes one here when the employer’s mail asks to talk, or when you move the job to Interview.'}
          </p>
        ))}
      </>)}

      {part('past', <>
        {section('Every change', (
          <div className="flex flex-col gap-2" data-desk="stages" title="Each stage change, who made it and when; the newest is last">
            <ol className="flex flex-col gap-1 text-sm text-ink-muted">
              <li>First seen on {job.firstSeen}</li>
              {(job.stages || []).map((t, i) => <li key={i}><span className="text-ink">{stageOf(t.to)?.label || t.to}</span> {STAGE_BY[t.by] || t.by} on {new Date(t.at).toLocaleDateString()}{t.note ? ` (${t.note})` : ''}</li>)}
            </ol>
            {file.undo && <button onClick={onUndo} disabled={!!busy} className={`${pillCls()} self-start`} data-desk="undo-here" title="Puts back what your last press on this job changed">Undo the change of {onDay(file.undo.at)}</button>}
          </div>
        ))}
        {section('What was sent', (
          <p className="text-sm text-ink-muted" data-desk="sent-page" title="The form as you approved it, kept after it is sent">
            {web(file.sentPage) ? <a href={web(file.sentPage)} target="_blank" rel="noopener noreferrer" className={pillCls()} title="Opens the exact page you approved, with every answer on it">See what was sent ↗</a> : 'When Scout sends an application, the exact page you approved is kept here.'}
          </p>
        ))}
      </>)}

      <div className="sticky bottom-0 -mx-4 -mb-4 flex flex-wrap gap-1.5 rounded-b-xl border-t border-line bg-surface p-3" data-desk="actions">
        {['new', 'drafted'].includes(job.status) && <button onClick={() => onStatus('applied')} disabled={!!busy} className={pillCls()} title="Moves this job to Applied, for one you sent yourself">Mark applied</button>}
        <select value={job.status} onChange={(e) => onStatus(e.target.value)} disabled={!!busy} aria-label="Move to" data-desk="move"
          className={`${pillCls()} w-auto`} title="Moves this job to any stage, such as Interview after a call is booked">
          {STAGES.map((st) => <option key={st.id} value={st.id}>{st.id === job.status ? `Stage: ${st.label}` : `Move to ${st.label}`}</option>)}
        </select>
        {!isEnded(job.status) ? <button onClick={() => onStatus('closed')} disabled={!!busy} className={pillCls()} data-desk="close" title="Takes it off the list; it stays under Closed">Close it</button>
          : <button onClick={() => onStatus('new')} disabled={!!busy} className={pillCls()} data-desk="close" title="Puts it back in the list">Reopen</button>}
        <button onClick={() => onOpenInWriter({ text: jd, jobKey: job.key, title: `${r.title} at ${r.company}`, fromSummary: summary })} className={pillCls()} title="Puts this posting in the writer, ready for any of the four documents">Open in writer</button>
        {job.confirmed === true && (
          <button onClick={onSend} disabled={!!busy || !beltOn || !bothDrafts || withScout} className={pillCls()} data-desk="send-to-scout" title={sendWhy}>
            {busy === 'send' ? 'Sending…' : 'Send to Scout'}
          </button>
        )}
        {scoutUrl && <a href={scoutUrl} target="_blank" rel="noopener noreferrer" className={pillCls()} data-desk="open-in-scout" title={withScout ? 'Opens Scout in a new tab, where this job’s card is' : 'Opens Scout in a new tab. This job has no card there yet'}>Open in Scout ↗</a>}
      </div>
    </div>
  );
}

/* ── Writer tab (D93; was the Résumé tab) ────────────────────────────────────
   NOT a publish flow. One box and four buttons, his pick: paste a posting (or,
   for a LinkedIn post, say what it is about) and press the document you want.
   A résumé with an empty box is the general best-format résumé. The Direction
   box steers the angle of every document and never changes a fact. Every result
   is saved privately with its history; a desk job's documents save to that job.
   D108: under a résumé written to a posting, one press writes its cover letter
   to the same posting, Direction and job (and the reverse); both stay open. */
/* ── Files in the writer (2026-11-01) ─────────────────────────────────────────
   Word, text and Markdown are read on this page; a PDF or a picture goes to the read-file route,
   which shows what reading it cost. Each file can fill the posting box, open in the editor as a
   document, or ride along on every résumé, letter and proposal written or revised here. A LinkedIn
   post never takes one, because it is public. */
const MATERIAL_KINDS = ['resume', 'cover', 'upwork'];
const EDIT_AS = [['resume', 'Edit as résumé'], ['cover', 'Edit as letter'], ['upwork', 'Edit as proposal']];
const sizeSays = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
function useFiles() {
  const [files, setFiles] = useState([]);
  const [said, setSaid] = useState('');
  const count = useRef(0);
  const seq = useRef(0);
  const patch = (id, p) => setFiles((fs) => fs.map((f) => (f.id === id ? { ...f, ...p } : f)));
  const readOne = async (id, file) => {
    let r;
    try { r = await readFile(file); } catch (e) { patch(id, { state: 'refused', error: e.message }); return; }
    if (r.kind !== 'model') { patch(id, { state: 'ready', text: r.text, warnings: r.warnings, how: r.kind === 'word' ? 'read here from Word' : 'read here' }); return; }
    patch(id, { how: 'read by the model' });
    const res = await postJson('/api/admin/resume/read-file', { name: r.name, mediaType: r.mediaType, data: r.data }, { onProgress: (pr) => patch(id, { progress: pr }) });
    if (!res.ok) { patch(id, { state: 'failed', error: res.data?.error || 'It could not be read.', cost: res.data?.cost || 0, progress: null }); return; }
    patch(id, { state: 'ready', text: res.data.markdown, warnings: res.data.warnings || [], cost: res.data.meta?.cost || 0, progress: null });
  };
  const add = (list) => {
    const incoming = [...(list || [])];
    if (!incoming.length) return;
    const taken = incoming.slice(0, Math.max(0, MAX_FILES - count.current));
    const left = incoming.length - taken.length;
    setSaid(left ? `Up to ${MAX_FILES} files at a time, so ${left === 1 ? `${incoming[incoming.length - 1].name} was` : `${left} files were`} not added. Remove one to add another.` : '');
    count.current += taken.length;
    const fresh = taken.map((file) => ({ id: `file-${++seq.current}`, name: file.name, size: file.size, state: 'reading', attach: true, placed: false, file }));
    setFiles((fs) => [...fs, ...fresh.map(({ file, ...f }) => f)]);
    for (const f of fresh) readOne(f.id, f.file);
  };
  const remove = (id) => { count.current -= 1; setSaid(''); setFiles((fs) => fs.filter((f) => f.id !== id)); };
  const material = files.filter((f) => f.state === 'ready' && f.attach).map(({ name, text }) => ({ name, text }));
  return { files, said, add, remove, patch, material, reading: files.some((f) => f.state === 'reading' && f.attach) };
}

function AddFiles({ fx }) {
  const input = useRef(null);
  const [over, setOver] = useState(false);
  return (
    <div onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); fx.add(e.dataTransfer.files); }} data-files="drop"
      className={`flex flex-wrap items-center gap-2 rounded-xl border border-dashed px-3 py-2 ${over ? 'border-accent bg-accent/5' : 'border-line-2'}`}>
      <input ref={input} type="file" multiple accept={ACCEPT} hidden data-files="input" title="Chooses the files to add"
        onChange={(e) => { fx.add(e.target.files); e.target.value = ''; }} />
      <button type="button" onClick={() => input.current?.click()} className="btn btn-secondary" data-files="add"
        title={`Adds up to ${MAX_FILES} files: Word, PDF, text, Markdown or a picture. Word and text are read on this page for free; a PDF or a picture is read by the model, at a small cost shown beside it`}>
        Add files
      </button>
      <span className="text-xs text-ink-faint">or drop them here</span>
    </div>
  );
}

// One row per file. A file just read asks what it is; the answer settles the row into its controls.
function FileItem({ f, fx, busy, onPosting, onEdit }) {
  const ready = f.state === 'ready';
  const bad = f.state === 'refused' || f.state === 'failed';
  const asking = ready && !f.placed;
  const status = f.state === 'reading' ? (f.progress ? progressSays('Reading', f.progress) : 'Reading…')
    : ready ? `${f.text.length.toLocaleString('en-US')} characters, ${f.how}${f.cost ? ` · $${Number(f.cost).toFixed(2)}` : ''}`
    : `${f.error}${f.cost ? ` ($${Number(f.cost).toFixed(2)} spent)` : ''}`;
  const place = () => fx.patch(f.id, { placed: true });
  const chip = 'rounded-full border border-line bg-surface px-2.5 py-1 text-xs text-ink transition-colors hover:border-accent disabled:opacity-50';
  const posting = <button type="button" onClick={() => { onPosting(f); place(); }} disabled={busy} className={asking ? chip : 'text-xs text-cyan-deep disabled:opacity-50'} data-file-act="posting"
    title="Puts this file's words in the posting box, in place of what is there, and stops attaching it; a posting is not kept for Sunday's knowledge draft">{asking ? 'The posting' : 'Use as the posting'}</button>;
  const editAs = <select value="" disabled={busy} onChange={(e) => { if (e.target.value) { onEdit(e.target.value, f); place(); } }} data-file-act="edit"
    className={asking ? chip : 'rounded-lg border border-line bg-surface px-2 py-1 text-xs text-ink'}
    title="Opens this file in the editor as that document, saved as a version opened from this file and kept for Sunday's knowledge draft">
    <option value="">{asking ? 'A document to edit…' : 'Edit as…'}</option>
    {EDIT_AS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
  </select>;
  const keep = <button type="button" onClick={place} disabled={busy} className={chip} data-file-act="keep"
    title="Keeps it attached, so its facts ride along on every résumé, letter and proposal written or revised here">Facts for my writing</button>;
  const attach = <label className="flex items-center gap-1.5 text-xs text-ink-muted" title="When ticked, its facts ride along on every résumé, letter and proposal written or revised here, never a LinkedIn post">
    <input type="checkbox" checked={f.attach} onChange={() => fx.patch(f.id, { attach: !f.attach })} data-file-act="attach"
      title="When ticked, its facts ride along on every résumé, letter and proposal written or revised here, never a LinkedIn post" />
    Attach to writes
  </label>;
  const remove = <button type="button" onClick={() => fx.remove(f.id)} className="text-xs text-ink-faint hover:text-down" data-file-act="remove" title="Takes the file off this page; anything already written or saved from it stays">Remove</button>;
  const head = <p className="min-w-0 truncate text-sm text-ink" title={f.name}>{f.name} <span className="text-xs text-ink-faint">{sizeSays(f.size)}</span></p>;
  const line = <p className={`text-xs ${bad ? 'text-down' : 'text-ink-faint'}`} role={bad ? 'alert' : undefined} data-file-status>{status}</p>;
  const notes = ready && f.warnings?.length > 0 && <p className="text-xs text-warn">{f.warnings.join(' ')}</p>;
  const ask = asking && <p className="text-xs text-ink-muted" data-file-ask>What is this file? Until you choose, its facts ride along.</p>;
  return (
    <li className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border bg-surface px-3 py-2 ${asking ? 'border-accent/40' : 'border-line'}`} data-file={f.name} data-file-state={f.state}>
      {/* At least 16rem, so on a phone the controls wrap below the words rather than squeezing them. */}
      <div className="min-w-64 flex-1">{head}{line}{notes}{ask}</div>
      {asking ? <>{posting}{editAs}{keep}</> : ready && <>{attach}{posting}{editAs}</>}
      {remove}
    </li>
  );
}

function FilesList({ fx, busy, onPosting, onEdit }) {
  if (!fx.files.length && !fx.said) return null;
  return (
    <div className="flex flex-col gap-2" data-files="list">
      {fx.said && <p className="text-xs text-warn" role="status">{fx.said}</p>}
      <ul className="flex flex-col gap-2">
        {fx.files.map((f) => <FileItem key={f.id} f={f} fx={fx} busy={busy} onPosting={onPosting} onEdit={onEdit} />)}
      </ul>
    </div>
  );
}

const PAIR = { resume: 'cover', cover: 'resume' };
/* His rulings waiting for Sunday's knowledge draft (D122). Withdraw takes one back: later writes use the
   base's version again, and documents already saved keep what they say. */
function RulingsFold({ bump }) {
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  useEffect(() => {
    let live = true;
    postJson('/api/admin/desk', { action: 'rulings' }).then((r) => {
      if (!live) return;
      if (r.ok) { setList(r.data.rulings || []); setError(''); } else setError(r.data?.error || 'Your rulings could not be read.');
    });
    return () => { live = false; };
  }, [bump]);
  const withdraw = async (id) => {
    setBusy(id); setError('');
    const r = await postJson('/api/admin/desk', { action: 'unrule', id });
    setBusy('');
    if (Array.isArray(r.data?.rulings)) setList(r.data.rulings);
    if (!r.ok) setError(r.data?.error || 'Not withdrawn. Try again.');
  };
  const says = list == null ? (error ? 'not read' : 'reading…') : list.length ? `${list.length} waiting for Sunday's draft` : 'none';
  return (
    <details className="rounded-xl border border-line bg-surface/60 px-3 py-2" data-rulings="fold">
      <summary className="cursor-pointer text-xs text-ink-muted" data-rulings="summary" title="Each fact where you ruled your file right over your knowledge base. Every résumé, letter and proposal uses them until Sunday's knowledge draft adds them to your base">
        Your rulings · {says}
      </summary>
      <div className="mt-2 flex flex-col gap-2 text-sm">
        {error && <p className="text-xs text-down" role="alert" data-rulings="error">{error}</p>}
        {list?.length === 0 && <p className="text-xs text-ink-faint">None yet. When a file you attach disagrees with your base, the editor offers “Your file is right”.</p>}
        {list?.length > 0 && (
          <ul className="flex flex-col gap-2">
            {list.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-ink-muted" data-ruling={r.id}>
                <span><span className="text-ink">{r.about}:</span> “{r.fileSays}”, from {r.file}, over your base’s “{r.baseSays}” · {etDayOf(r.at)}</span>
                <button onClick={() => withdraw(r.id)} disabled={!!busy} className="btn btn-secondary px-2 py-0.5 text-xs disabled:opacity-50" data-ruling-withdraw
                  title="Takes this ruling back: later writes use your base's version again, and Sunday's draft will not offer it. Documents already saved keep what they say">
                  {busy === r.id ? 'Withdrawing…' : 'Withdraw'}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}

function ResumeTab({ seed, onClearSeed }) {
  const [text, setText] = useState(seed?.text || '');
  const [jobKey, setJobKey] = useState(seed?.jobKey || '');
  const [jobTitle, setJobTitle] = useState(seed?.title || '');
  const [notes, setNotes] = useState('');
  const [direction, setDirection] = useState('');
  const [fromSummary, setFromSummary] = useState(seed?.fromSummary === true);
  const [busy, setBusy] = useState(''); // the kind being written
  const [progress, setProgress] = useState(null);
  // by kind: { kind, docId, versions, total, posting, jobKey, jobTitle, fromSummary }. Each document
  // carries the job it was written for, so nothing about it changes when the box moves on.
  const [docs, setDocs] = useState({});
  const [shown, setShown] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [docBusy, setDocBusy] = useState({}); // by kind: a revise or regenerate in flight
  const [opening, setOpening] = useState(false);
  const [ruledCount, setRuledCount] = useState(0); // bumped by each ruling, so Your rulings reads again
  const fx = useFiles();
  // Counts the postings handed in by "Open in writer". A write remembers the count it began under, so
  // an answer arriving after the box moved to another job is not shown under that job.
  const round = useRef(0);
  /* The D78 side-by-side: /admin/?effort=xhigh asks for xhigh on every document from this tab. */
  const testEffort = typeof window !== 'undefined'
    && new URLSearchParams(window.location.search).get('effort') === 'xhigh' ? { effort: 'xhigh' } : {};
  useEffect(() => {
    if (!seed) return;
    round.current += 1;
    setText(seed.text || ''); setJobKey(seed.jobKey || ''); setJobTitle(seed.title || ''); setFromSummary(seed.fromSummary === true);
    // The editors on screen go, so their busy marks go with them; nothing here may wait on them.
    setDocs({}); setShown(''); setBusy(''); setDocBusy({}); setProgress(null); setError('');
  }, [seed]);

  // `posting` is passed by the companion press, so the second document is written to exactly the
  // posting the first one was.
  const write = async (kind, posting = text.trim()) => {
    setError('');
    const t = posting;
    if (kind === 'linkedin' && t.length < 10) { setError('Say what the post is about in the box first.'); return; }
    if ((kind === 'cover' || kind === 'upwork' || (kind === 'resume' && t)) && t.length < 50) {
      setError(kind === 'upwork' ? 'Paste the client’s job post (at least a few sentences).' : 'Paste the job description (at least a few sentences), or empty the box for a general résumé.');
      return;
    }
    const mine = round.current;
    const forJob = PAIR[kind] ? { jobKey, jobTitle } : { jobKey: '', jobTitle: '' };
    const summary = PAIR[kind] ? fromSummary : false;
    setBusy(kind);
    setProgress(null);
    setNotice('');
    const material = MATERIAL_KINDS.includes(kind) ? fx.material : [];
    const r = await postJson('/api/admin/resume/generate', {
      kind, jobDescription: t, notes: kind === 'cover' ? notes.trim() : '', direction: direction.trim(),
      jobKey: forJob.jobKey, fromSummary: summary, ...(material.length ? { material } : {}), ...testEffort,
    }, { onProgress: (p) => { if (round.current === mine) setProgress(p); } });
    if (round.current !== mine) {
      // The box moved to another posting while this was written. It was saved where it was meant to
      // go, and is said here rather than shown under the job now in the box.
      if (r.ok) setNotice(`The ${NOUN[kind].toLowerCase()} you started${forJob.jobTitle ? ` for ${forJob.jobTitle}` : ''} finished${r.data.docId ? (forJob.jobKey ? ' and was saved to that job’s file in the Jobs tab' : ' and was saved in your desk storage') : ', but was not saved'}.`);
      else setNotice(`The ${NOUN[kind].toLowerCase()} you started${forJob.jobTitle ? ` for ${forJob.jobTitle}` : ''} did not finish: ${r.data?.error || 'it failed'}`);
      return;
    }
    setBusy('');
    setProgress(null);
    if (!r.ok) { setError(r.data?.error || `Writing failed${r.status ? ` (${r.status})` : ''}.`); return; }
    const next = { kind, docId: r.data.docId || null, versions: [versionFrom(r.data, 'live')], total: r.data.versions || 1, posting: t, ...forJob, fromSummary: summary };
    setDocs((d) => ({ ...d, [kind]: next }));
    setShown(kind);
  };

  // Write another is a fresh start for a NEW posting (D108, amending D103): it empties the box, the
  // job link, the letter notes and the Direction. The letter for the SAME posting is the companion
  // press under the résumé instead.
  const writeAnother = () => { round.current += 1; setDocs({}); setShown(''); setText(''); setJobKey(''); setJobTitle(''); setFromSummary(false); setNotes(''); setDirection(''); setError(''); setNotice(''); setDocBusy({}); onClearSeed?.(); };
  const noticeLine = notice && <p className="rounded-lg border border-line bg-surface px-3 py-2 text-xs text-ink-muted" role="status" data-writer="notice">{notice}</p>;

  // A file's words in the posting box. It stops riding along, since the posting already carries it.
  const usePosting = (f) => { setText(f.text); setFromSummary(false); fx.patch(f.id, { attach: false }); };
  // A file opened as a document: saved first, as a version "opened from" it, into the job's document
  // when the writer is writing for a job, so it is never only on screen.
  const openFile = async (kind, f) => {
    setError(''); setOpening(true);
    const forJob = PAIR[kind] ? { jobKey, jobTitle } : { jobKey: '', jobTitle: '' };
    const docId = forJob.jobKey ? `${forJob.jobKey}-${kind}` : `free-${kind}-${Date.now()}`;
    const r = await postJson('/api/admin/desk', { action: 'save-doc', docId, markdown: f.text, from: { name: f.name } });
    setOpening(false);
    if (!r.ok) { setError(r.data?.error || `${f.name} could not be opened. Try again.`); return; }
    const version = r.data.version || { at: new Date().toISOString(), by: 'import', file: f.name, markdown: f.text, warnings: r.data.warnings || [] };
    setDocs((d) => ({ ...d, [kind]: { kind, docId, versions: [version], total: r.data.versions || 1, posting: text.trim(), ...forJob, fromSummary: PAIR[kind] ? fromSummary : false } }));
    setShown(kind);
  };
  const filesFor = (busyNow) => <FilesList fx={fx} busy={busyNow || opening} onPosting={usePosting} onEdit={openFile} />;
  const attachedSays = fx.material.length ? `${fx.material.length === 1 ? 'One file rides' : `${fx.material.length} files ride`} along on every résumé, letter and proposal` : 'No file rides along';
  const waiting = fx.files.filter((f) => f.state === 'ready' && !f.placed).length;

  const notesField = (
    <Field label="Personal notes" hint="cover letters only — a referral, why this role, anything to work in">
      <textarea rows={2} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Referred by …; what genuinely interests you about this role…" className={inputCls} title="Hooks for a cover letter only; worked in, never quoted" />
    </Field>
  );

  const open = ['resume', 'cover', 'upwork', 'linkedin'].filter((k) => docs[k]);
  if (open.length) {
    const doc = docs[shown] || docs[open[0]];
    const anyBusy = !!busy || Object.values(docBusy).some(Boolean);
    // A companion only for a document written to a posting, and only until the pair exists.
    const companion = PAIR[doc.kind] && doc.posting && !docs[PAIR[doc.kind]] ? PAIR[doc.kind] : '';
    return (
      <div className="flex flex-col gap-4">
        {noticeLine}
        <details className="rounded-xl border border-line bg-surface/60 px-3 py-2" data-files="fold">
          <summary className="cursor-pointer text-xs text-ink-muted" title="Opens the files on this page: add, attach, use as the posting or open one as a document">
            Your files · {attachedSays.toLowerCase()}{waiting ? ` · ${waiting === 1 ? 'one asks' : `${waiting} ask`} what it is` : ''}
          </summary>
          <div className="mt-2 flex flex-col gap-2"><AddFiles fx={fx} />{filesFor(anyBusy)}</div>
        </details>
        <RulingsFold bump={ruledCount} />
        <div className="flex items-center justify-between">
          <p className="mono-label text-up">{NOUN[doc.kind]} ready{doc.jobTitle && doc.docId ? ` · saved to ${doc.jobTitle}` : ''}</p>
          <button onClick={writeAnother} disabled={anyBusy} className="text-xs text-cyan-deep disabled:opacity-50" title={anyBusy ? 'Waits for the writing in progress' : 'A fresh start for the next posting: the posting, Direction, notes and job link all clear'}>← write another</button>
        </div>
        {open.length > 1 && (
          <div className="flex gap-2" role="tablist" aria-label="Documents for this posting">
            {open.map((k) => (
              <button key={k} role="tab" aria-selected={k === doc.kind} onClick={() => setShown(k)} className={tabCls(k === doc.kind)} title={`Shows the ${NOUN[k].toLowerCase()}; the other stays as you left it, unsaved edits included`}>{NOUN[k]}</button>
            ))}
          </div>
        )}
        {/* Every open document stays mounted, so a switch keeps a redraft or an unsaved edit. */}
        {open.map((k) => (
          <div key={k} hidden={k !== doc.kind}>
            <DocEditor key={docs[k].docId || docs[k].versions[0].at} kind={k} jobKey={docs[k].jobKey} docId={docs[k].docId}
              versions={docs[k].versions} total={docs[k].total} jobDescription={docs[k].posting} fromSummary={docs[k].fromSummary} notes={notes.trim()} direction={direction.trim()}
              material={MATERIAL_KINDS.includes(k) ? fx.material : []} testEffort={testEffort} onBusyChange={(b) => setDocBusy((s) => ({ ...s, [k]: b }))} onRuled={() => setRuledCount((n) => n + 1)} />
          </div>
        ))}
        {companion && (
          <div className="flex flex-col gap-3 rounded-xl border border-line bg-surface/60 p-3">
            {companion === 'cover' && notesField}
            {error && <p className="text-sm text-down" role="alert">{error}</p>}
            <button onClick={() => write(companion, doc.posting)} disabled={anyBusy || fx.reading} className="btn btn-primary self-start disabled:opacity-60"
              title={fx.reading ? 'Waits for your files to finish reading' : `Writes the ${NOUN[companion].toLowerCase()} to this same posting, with the same Direction${jobTitle ? ` and saved to ${jobTitle}` : ''}`}>
              {busy === companion ? progressSays('Writing', progress) : `${NOUN[companion]} for this posting`}
            </button>
          </div>
        )}
      </div>
    );
  }

  const BUTTONS = [
    ['resume', 'Résumé', 'Tailored to the posting in the box, or a general best-format résumé when the box is empty'],
    ['cover', 'Cover letter', 'A letter in your voice to the role in the box'],
    ['upwork', 'Upwork proposal', 'A proposal in your voice to the client post in the box; it may name your employers'],
    ['linkedin', 'LinkedIn post', 'A public post about what the box describes; it never names your employer, and never takes your files'],
  ];
  return (
    <div className="flex flex-col gap-5">
      {noticeLine}
      {jobKey && (
        <p className="rounded-lg border border-line bg-surface px-3 py-2 text-xs text-ink-muted" title="A résumé or letter written here is saved to this job's file in the Jobs tab">
          Writing for <strong className="text-ink">{jobTitle}</strong>{fromSummary ? ' (the box holds only a summary of the posting; paste the full one for a closer fit)' : ''}.{' '}
          <button onClick={() => { setJobKey(''); setJobTitle(''); }} className="text-cyan-deep" title="Documents written next are saved on their own, not to this job">Write for no particular job</button>
        </p>
      )}
      <Field label="The posting, the client’s post, or what the post is about" hint="empty, with Résumé, gives a general best-format résumé">
        {/* An edit to the box makes it his text, so it is no longer marked a summary. */}
        <textarea rows={8} value={text} onChange={(e) => { setText(e.target.value); setFromSummary(false); }} placeholder="Paste a job description or an Upwork post, or describe the LinkedIn post…" className={inputCls} title="What every button below writes to; up to 20,000 characters are read" />
      </Field>
      <div className="flex flex-col gap-2" data-files="section">
        <p className="text-sm text-ink" title={attachedSays}>Your files <span className="text-xs text-ink-faint">· an old résumé, a certificate, notes or a posting</span></p>
        <AddFiles fx={fx} />
        {filesFor(!!busy)}
      </div>
      <div className="flex flex-col gap-2">
        <Field label="Direction" hint="optional — the angle, tone, emphasis and length. Steers how it is written, never what is true.">
          <textarea rows={3} maxLength={2000} value={direction} onChange={(e) => setDirection(e.target.value)} placeholder="e.g. lead with supply-chain depth; keep it to one page; warmer and shorter…" className={inputCls} title="Steers the angle of whichever document you write next; never adds a fact" />
        </Field>
        {/* Outside the Field on purpose: Field renders a <label>, and interactive content inside a
            label is invalid and would steal the click to the textarea. */}
        <div className="flex flex-wrap gap-1.5">
          {['Lead with supply-chain depth', 'Lead with the AI tools I built', 'Keep it to one page', 'Shorter — keep it tight', 'Warmer, less formal', 'Plainer language'].map((p) => (
            <button key={p} type="button" title="Adds this to the Direction box"
              onClick={() => setDirection((d) => (d.trim() ? `${d.replace(/\s+$/, '')}\n${p}.` : `${p}.`))}
              className="rounded-full border border-line bg-surface px-2.5 py-1 text-xs text-ink-muted transition-colors hover:border-accent hover:text-ink">
              + {p}
            </button>
          ))}
        </div>
      </div>
      {notesField}
      {error && <p className="text-sm text-down" role="alert">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {BUTTONS.map(([k, label, hint]) => (
          <button key={k} onClick={() => write(k)} disabled={!!busy || (fx.reading && MATERIAL_KINDS.includes(k))}
            title={fx.reading && MATERIAL_KINDS.includes(k) ? 'Waits for your files to finish reading' : hint}
            className={`btn ${k === 'resume' ? 'btn-primary' : 'btn-secondary'} disabled:opacity-60`}>
            {busy === k ? progressSays('Writing', progress) : label}
          </button>
        ))}
      </div>
      {fx.files.length > 0 && <p className="text-xs text-ink-muted" data-files="riding">{attachedSays}. A LinkedIn post never takes one.</p>}
      <RulingsFold bump={ruledCount} />
      <p className="text-xs text-ink-faint">Private: every version is kept in your desk storage, never in the repo or on the site.</p>
    </div>
  );
}

/* ── Shared console atoms (DATA / SETUP / RUNBOOK) ───────────────────────────── */

// One call on mount for secret-presence booleans + last refresh run. Shared to
// the Data + Setup groups. Never returns a secret value (see the Worker).
function useStatus() {
  const [status, setStatus] = useState(null); // null = loading
  const [error, setError] = useState(false);
  useEffect(() => {
    let live = true;
    postJson('/api/admin/status', {}).then((r) => {
      if (!live) return;
      if (r.ok && r.data) setStatus(r.data);
      else setError(true);
    });
    return () => { live = false; };
  }, []);
  return { status, error };
}

// A collapsible plain-language how-to under a lever.
function Walkthrough({ summary, children }) {
  return (
    <details className="admin-walk mt-3 rounded-lg border border-line bg-surface/40">
      <summary className="px-4 py-2.5 text-sm font-medium text-cyan-deep">{summary}</summary>
      <div className="space-y-2.5 border-t border-line px-4 py-3.5 text-sm leading-relaxed text-ink-muted">
        {children}
      </div>
    </details>
  );
}

// Small ordered how-to list, styled once.
function Steps({ children }) {
  return <ol className="ml-4 list-decimal space-y-1.5 marker:text-ink-faint">{children}</ol>;
}
const Cmd = ({ children }) => <code className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-xs text-cyan-deep">{children}</code>;

// on: true = configured (green), false = not set (amber), null/undefined = unknown.
function StatusDot({ on }) {
  const cls = on === true ? 'bg-up' : on === false ? 'bg-warn' : 'bg-ink-faint';
  const label = on === true ? 'configured' : on === false ? 'not set' : 'unknown';
  // role="img" makes aria-label valid here — on a generic span it's ignored by most SRs.
  return <span role="img" className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${cls}`} title={label} aria-label={label} />;
}

function LastRun({ workflow, label = 'Last refresh run' }) {
  if (!workflow) return null;
  const tone = workflow.conclusion === 'success' ? 'text-up'
    : workflow.conclusion === 'failure' ? 'text-down' : 'text-ink-faint';
  let when = '';
  try { when = workflow.at ? new Date(workflow.at).toLocaleString() : ''; } catch { /* ignore */ }
  return (
    <p className="text-xs text-ink-faint">
      {label}: <span className={tone}>{workflow.conclusion || workflow.status || 'unknown'}</span>
      {when && ` · ${when}`}
      {workflow.url && (<>{' · '}<a href={workflow.url} target="_blank" rel="noopener" className="text-cyan-deep">view →</a></>)}
    </p>
  );
}

/* ── DATA group — on-demand refresh + walkthroughs ───────────────────────────── */

// `option` is one tick-box sent with the run as { [option.key]: true|false }. The job board's is
// the capped job sites (D97): unticked, a by-hand run leaves JSearch's 200 monthly calls alone.
function RefreshCard({ kind, title, what, option, children }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [opted, setOpted] = useState(false);
  const run = async () => {
    setBusy(true); setResult(null);
    const r = await postJson(`/api/admin/refresh/${kind}`, option ? { [option.key]: opted } : {});
    setBusy(false); setResult(r);
  };
  return (
    <div className="panel p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="font-display text-base font-semibold text-ink">{title}</h3>
          <p className="mt-0.5 text-xs text-ink-faint">{what}</p>
        </div>
        <button onClick={run} disabled={busy} className="btn btn-secondary shrink-0 text-sm disabled:opacity-60">
          {busy ? 'Queuing…' : 'Run now'}
        </button>
      </div>
      {option && (
        <label className="mt-3 flex cursor-pointer items-start gap-2 text-xs text-ink-muted" title={option.help}>
          <input type="checkbox" checked={opted} onChange={(e) => setOpted(e.target.checked)} className="mt-0.5" data-option={option.key} title={option.help} />
          <span>
            {option.label}
            <span className="block text-ink-faint">{option.help}</span>
          </span>
        </label>
      )}
      {result?.ok && (
        <p className="mt-3 rounded-lg border border-up/40 bg-up/5 p-3 text-xs text-up" role="status">
          {result.data.deployNote}
        </p>
      )}
      {result && !result.ok && (
        <p className="mt-3 rounded-lg border border-down/40 bg-down/5 p-3 text-xs text-down" role="alert">
          {result.data?.error || `Something went wrong (${result.status}).`}
        </p>
      )}
      {children}
    </div>
  );
}

function DataGroup({ status }) {
  const workflow = status?.workflow || null;
  return (
    <div className="space-y-5">
      <p className="text-sm leading-relaxed text-ink-muted">
        Repos and the job board pull from public APIs, and a scheduled action refreshes both every
        morning; Run now refreshes either one sooner. Tools, architectures, and cron read from your private
        machine, so those stay a local command (spelled out below).
      </p>
      {workflow && <div className="panel p-4"><LastRun workflow={workflow} /></div>}

      <RefreshCard kind="repos" title="Repositories" what="Re-pulls your public GitHub repos into the gallery.">
        <Walkthrough summary="How this works — and how to run it yourself">
          <p><strong className="text-ink">Run now</strong> fires a GitHub Action that re-fetches your public repos, re-checks the safe-export gate, and commits any change — live in ~2 min.</p>
          <p>To do it from your own machine instead:</p>
          <Steps>
            <li>Open a terminal in the project folder.</li>
            <li>First time only: <Cmd>gh auth login</Cmd> → choose <em>GitHub.com → HTTPS → browser</em>.</li>
            <li>Run <Cmd>npm run fetch:repos</Cmd> — it prints “N public repo(s) written.”</li>
            <li><Cmd>git add -A</Cmd>, <Cmd>git commit -m "repos: refresh"</Cmd>, <Cmd>git push</Cmd>.</li>
          </Steps>
          <p className="text-ink-faint">Curate order/blurbs in <Cmd>scripts/sources/repos-overrides.json</Cmd>.</p>
        </Walkthrough>
      </RefreshCard>

      <RefreshCard
        kind="jobs"
        title="Job board"
        what="Re-pulls and AI-scores fresh listings from the free feeds, employer and planning-software boards, USAJOBS and web search."
        option={{
          key: 'capped',
          label: 'Also use JSearch and Adzuna',
          help: "Off by default. JSearch allows 200 calls a month and the morning runs need 186, so each by-hand run with this ticked spends 6 of the spare 14. The morning run always uses both.",
        }}
      >
        <Walkthrough summary="How this works — and how to run it yourself">
          <p><strong className="text-ink">Run now</strong> fires the same action for the job board. Its keyed sources read their keys from <em>GitHub Actions</em> (see the Setup tab), each skipping itself when its key is missing, and AI scoring needs an Anthropic key. JSearch and Adzuna run on a by-hand run only when the box above is ticked.</p>
          <p>From your machine: <Cmd>npm run fetch:jobs</Cmd> → review the diff → commit. A thin morning warns and still writes: rows seen in the last week are held, so a source outage thins the board over a week instead of wiping it.</p>
        </Walkthrough>
      </RefreshCard>

      <div className="panel p-5">
        <div className="flex items-center gap-3">
          <span className="mono-label shrink-0 rounded bg-surface-2 px-2 py-1 text-ink-faint">local only</span>
          <div>
            <h3 className="font-display text-base font-semibold text-ink">Tools · Architectures · Cron</h3>
            <p className="mt-0.5 text-xs text-ink-faint">Exported from your private Command Center OS and this machine’s scheduled jobs — the cloud can’t reach those, so there’s no button; the 5am site-check window offers Publish each morning.</p>
          </div>
        </div>
        <Walkthrough summary="How to refresh these (needs your machine)">
          <Steps>
            <li>Open a terminal in the project folder.</li>
            <li>Run <Cmd>npm run export</Cmd> — it reads your private files and rewrites the public-safe snapshots.</li>
            <li><strong className="text-ink">Review the git diff</strong> of <Cmd>src/data/*.generated.json</Cmd> — this is the moment to catch anything that shouldn’t go out.</li>
            <li><Cmd>git add -A</Cmd>, <Cmd>git commit</Cmd>, <Cmd>git push</Cmd>.</li>
          </Steps>
          <p className="text-ink-faint">To publish a new tool/architecture, add its id to <Cmd>scripts/publish-manifest.json</Cmd> first, then export.</p>
        </Walkthrough>
      </div>
    </div>
  );
}

/* ── SETUP group — which keys are set, and how to set them ────────────────────── */

const SETUP_ITEMS = [
  {
    key: 'ANTHROPIC_API_KEY', where: 'Cloudflare Worker secret',
    powers: 'AI drafting (Blog / Tips / Signal / Favorites / Glossary / Learn) and the résumé + cover-letter generator. Without it those fall back to manual fill. NOTE: job scoring does NOT use this key — it runs in GitHub Actions and has its own (see the Data tab).',
    steps: (
      <Steps>
        <li>Cloudflare dashboard → <strong className="text-ink">Workers &amp; Pages</strong> → the <Cmd>ian-provencher</Cmd> Worker.</li>
        <li><strong className="text-ink">Settings → Variables and Secrets → Add</strong> → type <em>Secret</em>.</li>
        <li>Name <Cmd>ANTHROPIC_API_KEY</Cmd>, paste the key, <strong className="text-ink">Deploy</strong>. The monthly spend cap is set on its workspace, not on the key.</li>
        <li>Use the key in the <Cmd>ian-provencher-console</Cmd> workspace — one key per application, so spend is attributable and any single key can be capped or revoked on its own.</li>
      </Steps>
    ),
  },
  {
    key: 'RESUME_KV (key: full)', where: 'Workers KV',
    powers: 'The private résumé + cover-letter generator — your real, employer-named canonical career data. KV is the source; the old RESUME_FULL secret is still read as a fallback when KV is empty, so leave it unset in production.',
    steps: (
      <Steps>
        <li>Edit the chapters in <Cmd>career/knowledge/</Cmd>, then run <Cmd>node scripts/career/sync-knowledge.mjs --sync</Cmd>. It refuses a base that fails its checks, saves a dated backup, writes <Cmd>full</Cmd> and reads it back. Sunday’s draft and your Add press in the 5am window do the same for you.</li>
        <li>The base stays in the private repository and never reaches the public site. Chapter 00’s rules bind every document the writer drafts.</li>
      </Steps>
    ),
  },
  {
    key: 'GITHUB_TOKEN', where: 'Cloudflare Worker secret',
    powers: 'Publishing from this console AND the Data-tab “Run now” buttons. For Run now it needs Actions:read+write added to the token’s scopes (Contents alone 403s).',
    steps: (
      <Steps>
        <li>GitHub → <strong className="text-ink">Settings → Developer settings → Fine-grained tokens</strong> → edit the token → add <em>Actions: Read and write</em> alongside Contents.</li>
        <li>Set it as the Worker secret <Cmd>GITHUB_TOKEN</Cmd> (same Add → Secret flow).</li>
      </Steps>
    ),
  },
  {
    key: 'FIREWALL_LITERALS', where: 'Cloudflare Worker secret (optional)',
    powers: 'Restores your local exact-literals check on the console’s direct-commit path (mirrors scripts/denylist.local.json). Defense-in-depth — the generic regexes cover the rest.',
    steps: (
      <Steps>
        <li>Optional. Set the Worker secret <Cmd>FIREWALL_LITERALS</Cmd> to the same newline- or comma-separated literals as your local <Cmd>denylist.local.json</Cmd>.</li>
      </Steps>
    ),
  },
  {
    key: 'ACCESS_ALLOWED_EMAIL', where: 'Cloudflare Worker var (optional)',
    powers: 'A second lock: even a signature-valid Access token can’t write unless the email matches. The live Access login already proves the gate works, so this is safe to enforce.',
    steps: (
      <Steps>
        <li>Set the Worker var <Cmd>ACCESS_ALLOWED_EMAIL</Cmd> to your Access login email (already enforced in wrangler.jsonc vars).</li>
      </Steps>
    ),
  },
];

function SetupGroup({ status, statusError }) {
  const secrets = status?.secrets || null;
  return (
    <div className="space-y-5">
      <p className="text-sm leading-relaxed text-ink-muted">
        The dots show which keys the Worker can see right now — <span className="text-up">green</span> = set,
        <span className="text-warn"> amber</span> = not set. Values are never shown, only presence.
      </p>
      {statusError && (
        <p className="rounded-lg border border-down/40 bg-down/5 p-3 text-xs text-down">
          Couldn’t read status — reload after signing in to Access.
        </p>
      )}

      <div className="space-y-4">
        {SETUP_ITEMS.map((it) => (
          <div key={it.key} className="panel p-5">
            <div className="flex items-center gap-3">
              <StatusDot on={secrets ? !!secrets[it.key] : null} />
              <div>
                <h3 className="font-mono text-sm font-semibold text-ink">{it.key}</h3>
                <p className="text-xs text-ink-faint">{it.where}</p>
              </div>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-ink-muted">{it.powers}</p>
            <Walkthrough summary="How to set it">{it.steps}</Walkthrough>
          </div>
        ))}

        {/* Adzuna lives in GitHub Actions, not the Worker — no dot to read here. */}
        <div className="panel p-5">
          <div className="flex items-center gap-3">
            <span className="mono-label shrink-0 rounded bg-surface-2 px-2 py-1 text-ink-faint">GitHub Actions</span>
            <div>
              <h3 className="font-mono text-sm font-semibold text-ink">ADZUNA · RAPIDAPI · USAJOBS keys</h3>
              <p className="text-xs text-ink-faint">GitHub Actions repo secrets — power the keyed sources of the scheduled job pull</p>
            </div>
          </div>
          <p className="mt-3 text-sm leading-relaxed text-ink-muted">
            These live with the Action, not the Worker, so there’s no live dot for them — check the last refresh run on the Data tab.
          </p>
          <Walkthrough summary="How to set them">
            <Steps>
              <li>Free account at <a href="https://developer.adzuna.com" target="_blank" rel="noopener" className="text-cyan-deep underline">developer.adzuna.com</a> → get an <em>app_id</em> and <em>app_key</em>.</li>
              <li>GitHub → repo → <strong className="text-ink">Settings → Secrets and variables → Actions → New repository secret</strong>.</li>
              <li>Add <Cmd>ADZUNA_APP_ID</Cmd> and <Cmd>ADZUNA_APP_KEY</Cmd>; for JSearch, <Cmd>RAPIDAPI_KEY</Cmd>; for federal postings, <Cmd>USAJOBS_API_KEY</Cmd> and <Cmd>USAJOBS_USER_AGENT</Cmd> (a contact email). Each source skips itself when its key is missing.</li>
              <li>For AI fit-scoring, also add <Cmd>ANTHROPIC_API_KEY</Cmd> here — but use a <strong className="text-ink">separate key</strong> from the Worker&rsquo;s, the key in the <Cmd>ian-provencher-board</Cmd> workspace, which carries its own cap (the Worker&rsquo;s is in <Cmd>ian-provencher-console</Cmd>). This is a different key store on a different trust boundary, and it is the only unattended spender: the Action runs daily, scores a capped number of postings in batches, and reuses any recent score. Without it the board scores by keywords and says so in the run log; with it, a failed batch is never published as a keyword guess.</li>
            </Steps>
          </Walkthrough>
        </div>
      </div>
    </div>
  );
}

/* ── RUNBOOK group — every manual lever in one place ─────────────────────────── */

const LEVERS = [
  { lever: 'Publish a blog post, tip, signal, or favorite', where: 'This console → Content', how: 'Paste a link or write it, review the draft, Publish. Commits + deploys in ~1 min.' },
  { lever: 'Generate your résumé or a cover letter (tailored to a JD)', where: 'This console → Jobs → Writer', how: 'Saves each version on the job; the Word, plain-text and print buttons give you the file. Private — never committed.' },
  { lever: 'Look up how any part of the job hunt works', where: 'This console → Handbook', how: 'Search it, or follow a desk job’s “How this was scored” into the section that explains each step.' },
  { lever: 'Refresh repos or the job board', where: 'This console → Data (Run now)', how: 'Or npm run fetch:repos / fetch:jobs on your machine, then commit.' },
  { lever: 'Refresh tools, architectures, or cron', where: 'Your machine', how: 'npm run export → review the git diff → commit. Needs your private files.' },
  { lever: 'Add a whole new section', where: 'Your machine (or ask Claude Code)', how: 'One entry in src/data/sections.ts → nav chip + landing card + stub for free.' },
  { lever: 'Publish a new tool or architecture', where: 'Your machine', how: 'Add its id to scripts/publish-manifest.json, then npm run export.' },
  { lever: 'Regenerate OG cards + favicons', where: 'Your machine', how: 'npm run assets after brand or card-copy changes.' },
  { lever: 'Check nothing private leaks', where: 'Your machine / CI', how: 'npm run gate — the safe-export firewall. Also runs automatically on every deploy.' },
];

function RunbookGroup() {
  return (
    <div className="space-y-4">
      <p className="text-sm leading-relaxed text-ink-muted">
        Every lever you have, and where it lives. The console handles the content and the API-driven
        data; anything reading your private machine stays a local command.
      </p>
      <div className="overflow-hidden rounded-xl border border-line">
        {LEVERS.map((l, i) => (
          <div key={i} className={`grid grid-cols-1 gap-1 px-5 py-4 sm:grid-cols-[1.4fr_1fr] sm:gap-4 ${i > 0 ? 'border-t border-line' : ''}`}>
            <div>
              <p className="text-sm font-medium text-ink">{l.lever}</p>
              <p className="mt-0.5 text-xs text-cyan-deep">{l.where}</p>
            </div>
            <p className="text-sm leading-relaxed text-ink-muted">{l.how}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ── CONTENT group — the publish tabs, listed once in the array below ─────────── */

// A tab or group mounts the first time it is shown and then stays mounted, hidden, so what he typed
// survives a switch. useSeen() records which have been shown.
function useSeen(current) {
  const [seen, setSeen] = useState(() => new Set([current]));
  useEffect(() => { setSeen((s) => (s.has(current) ? s : new Set([...s, current]))); }, [current]);
  return seen;
}
const tabCls = (on) => `rounded-lg border px-4 py-2 text-sm font-medium transition-colors ${on ? 'border-accent bg-accent/10 text-ink' : 'border-line bg-surface text-ink-muted hover:border-line-2'}`;

function ContentGroup({ tab, setTab }) {
  const seen = useSeen(tab);
  return (
    <div>
      <div className="mb-6 flex flex-wrap gap-2" role="tablist" aria-label="Publish to">
        {[['blog', 'Blog post'], ['tips', 'Tip'], ['news', 'Signal'], ['favorites', 'Favorite'], ['glossary', 'Glossary'], ['learn', 'Learn']].map(([k, label]) => (
          <button
            key={k}
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={`rounded-lg border px-4 py-2 text-sm font-medium transition-colors ${
              tab === k ? 'border-accent bg-accent/10 text-ink' : 'border-line bg-surface text-ink-muted hover:border-line-2'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {seen.has('blog') && <div hidden={tab !== 'blog'}><BlogTab /></div>}
      {seen.has('tips') && <div hidden={tab !== 'tips'}><TipsTab /></div>}
      {seen.has('news') && <div hidden={tab !== 'news'}><SignalTab /></div>}
      {seen.has('favorites') && <div hidden={tab !== 'favorites'}><FavoritesTab /></div>}
      {seen.has('glossary') && <div hidden={tab !== 'glossary'}><GlossaryTab /></div>}
      {seen.has('learn') && <div hidden={tab !== 'learn'}><LearnTab /></div>}
    </div>
  );
}

/* ── HANDBOOK group — the job hunt's method, served behind the login (D117) ──────────────────────
   This file holds no handbook text: the Worker serves it from worker/handbook.generated.json, built
   from worker/handbook/ with every figure read from the code. */

// A section's address in the console, so a link can open it from anywhere.
const HB_PREFIX = '#handbook/';
const handbookIdFromHash = () => (typeof window !== 'undefined' && window.location.hash.startsWith(HB_PREFIX) ? decodeURIComponent(window.location.hash.slice(HB_PREFIX.length)) : '');
const HB_HOME = 'start-one-page';
const escapeText = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// Print rules a handbook section needs and a draft never has.
const HB_PRINT_CSS = 'table { border-collapse: collapse; margin: 4pt 0 8pt; } th, td { border: 0.5pt solid; padding: 2pt 4pt; text-align: left; vertical-align: top; font-size: 9pt; } pre { white-space: pre-wrap; font-size: 8pt; } code { font-family: Consolas, monospace; font-size: 0.9em; } details summary { font-weight: bold; margin: 4pt 0; }';

// Prints a page through a hidden frame that may open the print dialog and nothing else.
function printInFrame(html) {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-same-origin allow-modals');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  frame.onload = () => { frame.contentWindow?.print(); setTimeout(() => frame.remove(), 60_000); };
  frame.srcdoc = html;
  document.body.appendChild(frame);
}

function HandbookGroup({ active, target }) {
  const [book, setBook] = useState(null);
  const [problem, setProblem] = useState('');
  const [query, setQuery] = useState('');
  const [copied, setCopied] = useState('');
  const id = target || HB_HOME;

  const load = async () => {
    const r = await postJson('/api/admin/handbook', {});
    if (!r.ok) { setProblem(r.data?.error || `The handbook did not answer (${r.status}).`); return; }
    setProblem('');
    setBook(r.data);
  };
  // Read again each time it comes into view, so its live values are today's.
  useEffect(() => { if (active) load(); }, [active]);

  if (problem && !book) return <div className="panel p-5"><p className="text-sm text-down" role="alert">{problem}</p></div>;
  if (!book) return <p className="text-sm text-ink-faint">Opening the handbook…</p>;

  const byId = Object.fromEntries(book.sections.map((s) => [s.id, s]));
  const section = byId[id] || byId[HB_HOME] || book.sections[0];
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = words.length ? book.sections.filter((s) => {
    const hay = `${s.title} ${s.summary.join(' ')} ${s.text}`.toLowerCase();
    const inPrompt = String(s.promptText || '').toLowerCase();
    return words.every((w) => hay.includes(w) || inPrompt.includes(w));
  }) : [];
  const copyLink = async () => {
    try { await navigator.clipboard.writeText(`${window.location.origin}${window.location.pathname}${HB_PREFIX}${section.id}`); setCopied(section.id); setTimeout(() => setCopied(''), 1500); }
    catch { setCopied('failed'); }
  };
  const print = () => printInFrame(printPage(`<h1>${escapeText(section.title)}</h1>${section.html.replace(/<details\b/g, '<details open')}`, { kind: 'handbook', title: section.title, css: HB_PRINT_CSS }));

  return (
    <div className="handbook flex flex-col gap-4 lg:flex-row lg:gap-6" data-handbook="root">
      <aside className="shrink-0 lg:w-60" aria-label="Handbook contents">
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search the handbook" data-handbook="search"
          title="Searches every section's title, text and the prompts as they are sent" className={`${inputCls} mb-3 w-full`} />
        {words.length > 0 && (
          <div className="mb-3 text-xs" data-handbook="results">
            <p className="mb-1 text-ink-faint">{found.length} section{found.length === 1 ? '' : 's'} match</p>
            <ul className="flex flex-col gap-1">
              {found.map((s) => <li key={s.id}><a href={`${HB_PREFIX}${s.id}`} title={s.summary[0]} className="text-cyan-deep">{s.title}</a></li>)}
            </ul>
          </div>
        )}
        <nav className="hb-contents flex flex-col gap-3 text-xs">
          {book.parts.map((p) => (
            <div key={p.name}>
              <p className="mono-label mb-1 text-ink-faint">{p.name}</p>
              <ul className="flex flex-col gap-0.5">
                {p.sections.map((sid) => (
                  <li key={sid}>
                    <a href={`${HB_PREFIX}${sid}`} aria-current={sid === section.id ? 'page' : undefined} title={byId[sid].summary[0]}
                      className={`block rounded px-1.5 py-0.5 ${sid === section.id ? 'bg-accent/10 text-ink' : 'text-ink-muted hover:text-ink'}`}>
                      {byId[sid].title}{byId[sid].stale && <span className="hb-stale-dot" role="img" aria-label="may be behind" title={`The code it explains changed on ${byId[sid].stale.day}, after it was last checked`} />}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </aside>
      <article className="panel min-w-0 flex-1 p-5" data-handbook="section" data-section={section.id}>
        <div className="flex flex-wrap items-start gap-2">
          <h2 className="mr-auto font-display text-xl font-semibold text-ink">{section.title}</h2>
          <button onClick={copyLink} className="btn btn-secondary" title="Copies a link that opens this section">{copied === section.id ? 'Link copied' : copied === 'failed' ? 'Copy failed' : 'Copy link'}</button>
          <button onClick={print} className="btn btn-secondary" title="Prints this section with its folds open">Print</button>
        </div>
        <ul className="hb-summary mt-3" data-handbook="summary">{section.summary.map((l) => <li key={l}>{l}</li>)}</ul>
        {section.stale && (
          <p className="hb-stale mt-3" role="status" data-handbook="stale">
            The code this explains changed on {section.stale.day} (<code>{section.stale.file}</code>), after this section was last checked on {section.checked}. It may be behind.
          </p>
        )}
        {!book.changeDays && <p className="hb-stale mt-3" role="status">This build could not read when the code last changed, so a section that has fallen behind is not marked.</p>}
        <div className="hb-body mt-4" dangerouslySetInnerHTML={{ __html: section.html }} />
        <p className="mt-6 text-xs text-ink-faint">Last checked {section.checked} · built {book.builtOn}. A dotted figure shows where it comes from when you hover it.</p>
      </article>
    </div>
  );
}

// ── "How this was scored": a desk job's trail, each line opening the section that explains it ──
const FROM_WORDS = {
  feed: 'the whole posting, from the source’s feed', page: 'the posting’s own page, read because the feed sent only a summary',
  employer: 'the employer’s own posting', summary: 'only the summary the source sent', none: 'no posting text', withheld: 'nothing: the privacy scan withheld it',
  pasted: 'the text you pasted', linkedin: 'its LinkedIn page, read signed out by your PC',
};
const STAGE_WORDS = {
  'own list': 'the employer’s own job list carried it', direct: 'its link was already the employer’s page',
  'copy page': 'the copy site’s page linked to the employer’s posting', 'known board': 'it was on the employer’s job board, already known',
  'another link': 'another address given for the job led to the employer’s posting', 'listed board': 'it was on the job board a public directory gives the employer',
  'guessed board': 'it was on the employer’s job board, found by guessing the board’s address',
};
function trailLines(t) {
  if (!t) return [];
  const out = [];
  if (t.text) out.push(['board-first-cuts', `Scored from ${FROM_WORDS[t.text.from] || t.text.from}, ${Number(t.text.chars || 0).toLocaleString()} characters${t.text.cut ? ', its end cut' : ''}${t.text.page === 'nothing longer' ? '; its page was read and gave nothing longer' : ''}.`]);
  const sc = t.score || {};
  const scoreSays = { fresh: `The AI scored it on ${sc.day}.`, reused: `It reused the AI’s score from ${sc.day}, made under the same rules.`, keywords: 'It was scored by keywords: that run had no AI key.',
    kept: 'It kept its earlier score: the AI did not score it again.', pasted: `Paste-to-score scored it on ${sc.day}.` };
  if (sc.how) out.push([sc.how === 'pasted' ? 'desk-paste' : sc.how === 'reused' ? 'board-score-memory' : 'board-ai-score', scoreSays[sc.how] || sc.how]);
  const e = t.employer;
  if (e) {
    const search = { found: '', 'nothing found': '; the search lookup found nothing', waiting: '; it waits for its next search lookup', failed: '; the search lookup failed' }[e.search] ?? '';
    out.push([e.search ? 'board-search-lookup' : 'board-confirming', e.found
      ? `Confirmed at the employer${e.search === 'found' ? ' by the search lookup' : ''}: ${STAGE_WORDS[e.stage] || e.stage}${e.cut ? ', but its address is cut by the safety scan, so it stays on the desk' : ''}.`
      : `Not found at the employer${e.tried?.length ? ` (tried ${e.tried.join(', ')})` : ''}${search}.`]);
  }
  if (t.rescore) out.push([t.rescore.on === 'employer' ? 'board-search-lookup' : 'board-hold', t.rescore.on === 'employer'
    ? `Scored again on the employer’s own text: ${t.rescore.from} → ${t.rescore.to ?? 'not scored, so back to the desk'}${t.rescore.reused ? ' (a judgment remembered from an earlier run)' : ''}.`
    : `Scored again under today’s rules: ${t.rescore.from} → ${t.rescore.to}.`]);
  if (t.hold) out.push(['board-hold', `Held: no source has returned it since ${t.hold.lastReturned}; held since ${t.hold.since}.`]);
  const li = t.list;
  if (li) out.push(['board-tracks-flags', li.set === 'board' ? `On the public board: number ${li.rank} of at most ${li.cap}, over the floor of ${li.floor}.`
    : li.set === 'desk' ? `On the desk only, not the public board: not confirmed at the employer (floor ${li.floor}).`
    : li.set === 'private' || li.set === 'near' ? `On your private list, not the public board: the job file names why. It waits behind the private-list switch (floor ${li.floor}).`
    : `${SHARE_WORDS[li.aiShare] || li.aiShare}; the floor is ${li.floor}.`]);
  // A file kept from before the one list (D137) still carries the old track record.
  else if (t.track) out.push(['board-tracks-flags', `Listed under the old two-track rules, floor ${t.track.floor}.`]);
  for (const g of t.gates || []) out.push(['desk-paste', g]);
  return out;
}
function TrailList({ trail }) {
  const lines = trailLines(trail);
  if (!lines.length) return <p className="text-sm text-ink-faint">No record yet: the board’s next morning run writes one for every job it keeps.</p>;
  return (
    <ul className="flex flex-col gap-1 text-sm text-ink-muted">
      {lines.map(([sid, words], i) => (
        <li key={i}>{words} <a href={`${HB_PREFIX}${sid}`} className="text-xs text-cyan-deep" title="Opens the handbook section that explains this step">How this works</a></li>
      ))}
      {trail?.day && <li className="text-xs text-ink-faint">From the board run of {trail.day}.</li>}
    </ul>
  );
}

/* ── The console shell — its groups along the top, one find box, and the panel under them ────────── */

const GROUPS = [
  ['jobs', 'Jobs', 'What waits on you, every job on your desk with where it stands, and a box to score one you found'],
  ['writer', 'Writer', 'Résumés, cover letters, Upwork proposals and LinkedIn posts'],
  ['handbook', 'Handbook', 'How the job hunt works: the board, the desk, the writer and the knowledge base'],
  ['content', 'Content', 'Publish posts, tips and links'],
  ['data', 'Data', 'Refresh repos + jobs; how to refresh the rest'],
  ['setup', 'Setup', 'Which keys are set, and how to set them'],
  ['runbook', 'Runbook', 'Every manual lever, in one place'],
];

// Find anything (Ctrl K): every job, every function of the desk and every part of the console, by what he types.
const FOUND_MAX = 40;
function FindBox({ entries, onClose }) {
  const [typed, setTyped] = useState('');
  const [at, setAt] = useState(0);
  const listRef = useRef(null);
  const all = findIn(entries, typed);
  const found = all.slice(0, FOUND_MAX);
  const go = (e) => { onClose(); e?.run(); };
  const move = (n) => {
    const next = Math.max(0, Math.min(found.length - 1, at + n));
    setAt(next);
    listRef.current?.children[next]?.scrollIntoView({ block: 'nearest' });
  };
  const onKey = (e) => {
    const does = { Escape: onClose, ArrowDown: () => move(1), ArrowUp: () => move(-1), Enter: () => found[at] && go(found[at]) }[e.key];
    if (does) { e.preventDefault(); e.stopPropagation(); does(); }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-ink/40 p-3 pt-[10vh]" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Find anything" data-desk="findbox" onClick={(e) => e.stopPropagation()} onKeyDown={onKey} className="flex max-h-[70vh] w-full max-w-xl flex-col gap-2 rounded-xl border border-line bg-surface p-3 shadow-[var(--elev-3)]">
        <input autoFocus type="search" value={typed} onChange={(e) => { setTyped(e.target.value); setAt(0); }} placeholder="A job, an employer, or something to do…" aria-label="Find anything" data-desk="find-text" className={inputCls} title="Type any words. The arrow keys move through what is found, and Enter opens it" />
        <ul ref={listRef} className="min-h-0 overflow-auto" role="listbox" aria-label="What was found">
          {found.map((e, i) => (
            <li key={`${e.kind} ${e.id}`} role="option" aria-selected={i === at}>
              <button onClick={() => go(e)} data-find={`${e.kind}:${e.id}`} className={`flex min-h-11 w-full items-baseline gap-3 rounded-lg px-3 py-2 text-left text-sm sm:min-h-0 ${i === at ? 'bg-accent/10 text-ink' : 'text-ink hover:bg-surface-2'}`} title={e.hint}>
                <span className="min-w-0 flex-1">{e.name}</span><span className="shrink-0 text-xs text-ink-faint">{e.kind}</span>
              </button>
            </li>
          ))}
        </ul>
        <p className="text-xs text-ink-faint">{found.length ? `${all.length > found.length ? `The first ${found.length} of ${all.length}. Type more to narrow it. ` : ''}Enter opens it, Esc closes this.` : 'Nothing has every word you typed.'}</p>
      </div>
    </div>
  );
}

export default function AdminConsole() {
  const [group, setGroup] = useState('jobs');
  const [tab, setTab] = useState('blog');
  const [seed, setSeed] = useState(null); // a posting handed to the writer by "Open in writer"
  const [hbTarget, setHbTarget] = useState('');
  const [jobTarget, setJobTarget] = useState(null);
  const [finding, setFinding] = useState(false);
  const deskRef = useRef(null); // what the jobs screen lets the find box do
  const findRef = useRef(null);
  const seenGroups = useSeen(group);
  // A #handbook/<id> address opens that section, from a trail line, a copied link or a reload, and a
  // #job/<key> or #apply/<key> address, from the morning email, opens that job on the desk.
  useEffect(() => {
    const follow = () => {
      const id = handbookIdFromHash();
      if (id) { setHbTarget(id); setGroup('handbook'); return; }
      const job = jobFromHash(window.location.hash);
      if (job) { setJobTarget({ ...job, at: Date.now() }); setGroup('jobs'); }
    };
    // The site's page router takes same-page link clicks and moves the address with no hash-change
    // event, so a handbook link is taken first here, in the capture phase, and the router skips it.
    const take = (e) => {
      const a = e.target instanceof Element ? e.target.closest('a[href^="#handbook/"]') : null;
      if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      window.location.hash = a.getAttribute('href').slice(1);
    };
    const find = (e) => { if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); setFinding((v) => !v); } };
    follow();
    window.addEventListener('hashchange', follow);
    window.addEventListener('click', take, true);
    window.addEventListener('keydown', find);
    return () => { window.removeEventListener('hashchange', follow); window.removeEventListener('click', take, true); window.removeEventListener('keydown', find); };
  }, []);
  const { status, error } = useStatus();
  const testEffort = typeof window !== 'undefined'
    && new URLSearchParams(window.location.search).get('effort') === 'xhigh' ? { effort: 'xhigh' } : {};
  const openInWriter = (s) => { setSeed({ ...s, at: Date.now() }); setGroup('writer'); };
  const [signedOut, setSignedOut] = useState(false);
  useEffect(() => {
    const out = () => setSignedOut(true);
    const back = () => setSignedOut(false);
    window.addEventListener(SIGNED_OUT, out);
    window.addEventListener(SIGNED_IN, back);
    return () => { window.removeEventListener(SIGNED_OUT, out); window.removeEventListener(SIGNED_IN, back); };
  }, []);
  const entries = () => [
    ...FUNCTIONS.map((f) => ({ kind: 'function', id: f.id, name: f.name, words: f.words, hint: 'Goes to it on the jobs screen', run: () => { if (f.id === 'findbox') { setFinding(true); return; } setGroup('jobs'); deskRef.current?.reach(f); } })),
    ...GROUPS.map(([id, name, desc]) => ({ kind: 'part', id, name, words: desc, hint: desc, run: () => setGroup(id) })),
    ...(deskRef.current?.jobs || []).map((j) => ({ kind: 'job', id: j.key, name: `${j.t} at ${j.c}`, words: j.p, hint: j.why, run: () => { setGroup('jobs'); deskRef.current?.open(j.key); } })),
  ];
  const shown = (id, children, wide = false) => seenGroups.has(id) && <div hidden={group !== id} className={wide ? undefined : 'max-w-5xl'}>{children}</div>;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line pb-3">
        <h1 className="text-sm font-semibold text-ink">Operator console</h1>
        <nav aria-label="Console sections" className="order-last -mx-2 w-full min-w-0 overflow-x-auto sm:order-none sm:mx-0 sm:w-auto">
          <ul className="flex gap-x-1">
            {GROUPS.map(([k, label, desc]) => (
              <li key={k}>
                <button onClick={() => setGroup(k)} aria-current={group === k ? 'page' : undefined} title={desc}
                  className={`min-h-11 whitespace-nowrap rounded-md px-2.5 py-1 text-sm transition-colors sm:min-h-0 ${group === k ? 'font-semibold text-accent' : 'text-ink-muted hover:text-ink'}`}>{label}</button>
              </li>
            ))}
          </ul>
        </nav>
        <button ref={findRef} onClick={() => setFinding(true)} className={`${pillCls()} ml-auto`} data-desk="find-open" title="Finds any job, any function of the desk and any part of the console by what you type. Ctrl K opens it from anywhere">Find anything · Ctrl K</button>
      </div>
      {finding && <FindBox entries={entries()} onClose={() => { setFinding(false); findRef.current?.focus({ preventScroll: true }); }} />}
      {signedOut && <SignInAgain onDismiss={() => setSignedOut(false)} />}
      {shown('jobs', <JobsGroup onOpenInWriter={openInWriter} testEffort={testEffort} active={group === 'jobs'} target={jobTarget} commands={deskRef} />, true)}
      {shown('writer', <ResumeTab seed={seed} onClearSeed={() => setSeed(null)} />)}
      {shown('handbook', <HandbookGroup active={group === 'handbook'} target={hbTarget} />)}
      {shown('content', <ContentGroup tab={tab} setTab={setTab} />)}
      {shown('data', <DataGroup status={status} />)}
      {shown('setup', <SetupGroup status={status} statusError={error} />)}
      {shown('runbook', <RunbookGroup />)}
    </div>
  );
}
