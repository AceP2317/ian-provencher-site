/**
 * The planning lab story's facts, for every design it is drawn in. Each figure comes from
 * src/data/story-facts/planning-lab.generated.json, which scripts/lab-figures.mjs reads from the lab's committed
 * records; a value worked out here (a count, a pick from the key's working) is worked from that file and never typed.
 * The post's words carry {{path}} placeholders, filled here, so its numbers cannot drift from the snapshot.
 */
import F from '../../../data/story-facts/planning-lab.generated.json';

export { F };
type Item = { id: string; desc: string; kind: string; unit: string; onHand?: number; conv?: Record<string, number> };
type Line = { parent: string; pos: string; comp: string; qty: number; uom: string; from?: string; to?: string };
const ex = F.example as typeof F.example & { items: Item[]; bom: Line[] };

const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
export const words = (n: number) => WORDS[n] ?? n.toLocaleString('en-US');
/** A day as "2 December 2026". The snapshot's days are calendar days, so they are read at noon UTC. */
export const dayOf = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${iso}T12:00:00Z`));
export const itemOf = (id: string) => ex.items.find((i) => i.id === id)!;
const count = (kind: string) => ex.items.filter((i) => i.kind === kind).length;
export const amount = (n: number) => n.toLocaleString('en-US').replace(/^-/, '−');
const lc = (s: string) => s[0].toLowerCase() + s.slice(1);

/** The four traps the example plant carries, each found in its data rather than named by hand. */
const phantom = ex.items.find((i) => i.kind === 'PHANTOM')!;
const uomLine = ex.bom.find((l) => l.uom !== itemOf(l.comp).unit)!;
const boxed = ex.items.find((i) => i.conv)!;
const ending = ex.bom.find((l) => l.to)!;
const starting = ex.bom.find((l) => l.from)!;
const below = ex.items.find((i) => (i.onHand ?? 0) < 0)!;
const unitWord = (u: string) => ({ L: 'liters', ML: 'milliliters', EA: 'each', BOX: 'boxes' })[u] ?? u;
export const TRAPS = [
  { id: 'phantom', item: phantom.id, label: 'A phantom', text: `The ${lc(phantom.desc.replace(/ \(phantom\)$/, ''))} is never stocked, so its parts are planned straight through it.` },
  { id: 'uom', item: uomLine.comp, label: 'Two units', text: `${itemOf(uomLine.comp).desc} is kept in ${unitWord(itemOf(uomLine.comp).unit)} and called for in ${unitWord(uomLine.uom)}, and ${lc(boxed.desc)}s come in boxes of ${words(Object.values(boxed.conv!)[0])}.` },
  { id: 'validity', item: ending.comp, label: 'A dated line', text: `The ${itemOf(ending.comp).desc} leaves the ${lc(itemOf(ending.parent).desc)} after ${dayOf(ending.to!)}, and its revised part takes over from ${dayOf(starting.from!)}.` },
  { id: 'negative', item: below.id, label: 'Stock below zero', text: `The ${lc(below.desc)} is booked at ${amount(below.onHand!)} ${below.unit}, below zero, the way a late booking leaves it.` },
].filter((t) => ex.traps.includes(t.id));
if (TRAPS.length !== ex.traps.length) throw new Error(`planning-lab: the plant carries the traps ${ex.traps.join(', ')} and ${TRAPS.length} were found in its data`);

/** The bill as a tree: each finished good, then what each line calls for, down to the bought parts. */
export type Node = { id: string; desc: string; kind: string; qty?: number; uom?: string; dated?: string; trap?: string; kids: Node[] };
const trapOf = (id: string) => TRAPS.find((t) => t.item === id)?.label;
const tree = (id: string, line?: Line): Node => ({
  id, desc: itemOf(id).desc, kind: itemOf(id).kind, qty: line?.qty, uom: line?.uom, trap: trapOf(id),
  dated: line?.to ? `through ${dayOf(line.to)}` : line?.from ? `from ${dayOf(line.from)}` : undefined,
  kids: ex.bom.filter((l) => l.parent === id).map((l) => tree(l.comp, l)),
});
export const BILL = ex.items.filter((i) => i.kind === 'FG').map((i) => tree(i.id));
export const KIND_NAME: Record<string, string> = { FG: 'finished good', ASM: 'assembly', PHANTOM: 'phantom', PURCH: 'bought part' };

/** The key, each short part with its description, and the lines of the key's working a reader is shown. */
export const KEY = ex.key.map((k) => ({ ...k, desc: itemOf(k.part).desc, unit: itemOf(k.part).unit }));
export const WORKING = {
  convert: ex.working.find((l) => /\d ML = /.test(l))!,
  short: ex.working.find((l) => l.startsWith(`${uomLine.comp}, bought`))!,
  below: ex.working.find((l) => l.startsWith(`${below.id}, bought`))!,
  last: ex.working.at(-1)!,
};
export const BALANCES = ex.balances;
export const WEEKS = ex.weeks;

/** Each model under a short name, with its row in every set it was asked: {{D.m.sol.base.full}}. A model's rows are
 *  matched by its name, because the same model can be asked free in one set and paid in another. */
export type Row = { name: string; paid: boolean; day: string; runs: number; answered: number; cut: number; full: number; mean: string; byFamily: Record<string, string>; counts?: Record<string, number> };
export type SetName = keyof typeof F.sets;
export const rowsOf = (set: SetName) => F.sets[set].order.map((id) => (F.sets[set].rows as Record<string, Row>)[id]);
const alias = (name: string) => name.split(' ').find((w) => !/\d/.test(w) && !['GPT', 'Claude'].includes(w))?.toLowerCase() ?? name.toLowerCase().replace(/-\d+$/, '');
const M: Record<string, Record<string, Row | string>> = {};
for (const set of Object.keys(F.sets) as SetName[]) {
  for (const r of rowsOf(set)) {
    const a = alias(r.name);
    if (M[a] && M[a].name !== r.name) throw new Error(`planning-lab: ${M[a].name} and ${r.name} share the short name ${a}`);
    (M[a] ??= { name: r.name })[set] = r;
  }
}

/** The worked example's reply beside the key, part by part, with the credit the lab's own notes give each part. */
const said = JSON.parse(ex.reply) as { part: string; week: number; short: number }[];
export const COMPARE = KEY.map((k) => {
  const r = said.find((s) => s.part === k.part);
  const note = ex.notes.find((n) => n.startsWith(`part ${k.part}:`) || n.startsWith(`part ${k.part} `));
  const credit = !r || /is missing$/.test(note ?? '') ? 0 : note ? 0.5 : 1;
  return { ...k, said: r, credit };
});
const extras = ex.notes.filter((n) => /is named and is not in the key$/.test(n)).length;
const worked = COMPARE.reduce((a, c) => a + c.credit, 0) / (COMPARE.length + extras);
if (`${Math.round(worked * 1000) / 10}%` !== ex.score) throw new Error(`planning-lab: the lab's notes give ${worked} and the record scores the example ${ex.score}, so the notes were misread`);

/** Values the post may name that are worked from the snapshot here. */
export const D = {
  read: dayOf(F.read.day),
  plant: { fg: count('FG'), asm: count('ASM'), phantom: count('PHANTOM'), bought: count('PURCH'), weeks: ex.weeks.length, receipts: ex.receipts.length, traps: TRAPS.length, start: dayOf(ex.weeks[0]) },
  key: { short: ex.key.length, working: ex.working.length },
  ex: { under: COMPARE.filter((c) => c.said && c.said.short < c.short).length, over: COMPARE.filter((c) => c.said && c.said.short > c.short).length },
  m: M,
  fault: { declinedClean: rowsOf('fault').reduce((a, r) => a + (r.counts?.wrongly ?? 0), 0) },
};

const pathOf = (root: unknown, path: string) => path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), root);
/** Fills each {{path}} or {{path|words}} or {{path|day}} in the post's HTML. A path starting D. reads the values above. */
export function fill(html: string) {
  const out = html.replace(/\{\{([\w./:-]+)(?:\|(words|day))?\}\}/g, (_m, path: string, fmt?: string) => {
    const v = path.startsWith('D.') ? pathOf(D, path.slice(2)) : pathOf(F, path);
    if (v === undefined || v === null) throw new Error(`planning-lab: the post names {{${path}}}, which the snapshot does not hold`);
    if (fmt === 'words') return words(Number(v));
    if (fmt === 'day') return dayOf(String(v));
    return typeof v === 'number' ? amount(v) : String(v);
  });
  if (out.includes('{{')) throw new Error('planning-lab: a {{…}} placeholder in the post was not filled');
  return out;
}

export type Stage = { id: string; title: string; body: string };
/** The post cut at each second-level heading: one stage per heading, in order. */
export function stagesOf(html: string): Stage[] {
  const parts = html.split(/(?=<h2[\s>])/);
  if (!parts[0].startsWith('<h2') && parts.shift()!.trim()) throw new Error('planning-lab: the post has text before its first heading, which no stage has room for');
  return parts.map((p) => {
    const m = /^<h2 id="([^"]+)">([\s\S]*?)<\/h2>([\s\S]*)$/.exec(p);
    if (!m) throw new Error(`planning-lab: cannot read the heading of "${p.slice(0, 60)}"`);
    return { id: m[1], title: m[2], body: m[3] };
  });
}

export const SETS = F.sets;

/** The words every design draws beside its figures, so designs differ only in how they look. */
export const READOUT = [
  { v: SETS.base.tasks, label: 'everyday planning questions' },
  { v: SETS.base.families, label: 'kinds of planning call' },
  { v: SETS.base.models, label: 'models that answered every one' },
];
export const CAPTION = {
  readout: `Read from the lab's published records on ${D.read}`,
  bill: `Plant ${F.example.plant}'s bill of materials, as code built it`,
  traps: 'The traps it carries',
  key: `The answer key for plant ${F.example.plant}`,
  working: "Three lines from the key's working",
  question: `The question as ${F.example.name} was asked it, with the plant's data left out`,
  reply: `${F.example.name}'s reply on ${dayOf(F.example.day)}, read against the key`,
  base: `The everyday set: answers at full marks, of ${SETS.base.tasks}`,
  chain: `The full planning run: each of ${words(SETS.chain.tasks)} questions, by its mark`,
  fault: `Bad data: what each model did with the ${rowsOf('fault')[0].counts!.faulted} bad questions`,
  cost: `What the paid runs behind these results cost, read on ${D.read}`,
  method: "The lab's own statements, as its results page publishes them",
  cols: { part: 'Part', desc: 'Description', week: 'First week short', short: 'Deepest shortfall', onHand: 'On hand', qty: 'Per parent', said: 'The reply said', key: 'The key has', credit: 'Credit' },
};

/** The question in its three parts: what it asks, the rules a planner works by, and the reply's fixed shape. */
const qLines = ex.question.split('\n');
const rulesAt = qLines.indexOf('Rules:');
export const QUESTION = {
  ask: qLines.find((l) => l.startsWith('Here is plant'))!,
  rules: qLines.slice(rulesAt + 1).filter((l) => l.startsWith('- ')).map((l) => l.slice(2)),
  shape: qLines.find((l) => l.startsWith('Reply with'))!,
};
if (rulesAt < 0 || !QUESTION.rules.length || !QUESTION.ask || !QUESTION.shape) throw new Error('planning-lab: the example question no longer reads as an ask, its rules and a reply shape');

/** What the lab says about itself, carried word for word. */
export const STATEMENTS = [
  { label: 'How it is run', text: F.statements.method },
  { label: 'Free and preview models', text: F.statements.alpha },
  { label: 'Who stands behind the scores', text: F.statements.endorsement },
  { label: 'Who wrote the replies', text: F.statements.written },
];
export const credit = (c: number) => (c === 1 ? '1' : c === 0.5 ? '½' : '0');
export const lanesOf = () => F.spend.lanes as Record<string, { spent: string; runs: number; calls: number }>;
export const weekLabel = (n: number) => `Week ${n}`;
export const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
/** A working line with its unit conversion, if any, marked for the design to set off. */
export const markConvert = (line: string) => esc(line).replace(/(\(\d+ ML = [\d.]+ L\))/, '<mark>$1</mark>');
