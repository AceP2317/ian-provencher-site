// The desk's addresses for one job, written once: the morning email prints them and the console reads them back.
// `#job/<key>` opens the job. `#apply/<key>` opens it and presses "Apply anyway".
export const DESK_URL = 'https://ian-provencher.com/admin';
export const deskLink = (key) => `${DESK_URL}#job/${key}`;
export const applyLink = (key) => `${DESK_URL}#apply/${key}`;
/** { key, apply } from an address's hash, or null. */
export function jobFromHash(hash) {
  const m = String(hash || '').match(/^#(job|apply)\/([0-9a-f]{20})$/);
  return m ? { key: m[2], apply: m[1] === 'apply' } : null;
}
