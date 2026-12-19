// Where a desk posting's text came from, when it is the whole posting rather than a feed's summary.
// 'linkedin' is a LinkedIn job page his alert mail named, read signed out (D154).
export const WHOLE_POSTING_FROM = ['feed', 'page', 'pasted', 'employer', 'linkedin'];

// The big job sites he trusts, by domain. A job the finder could not confirm at its employer links to
// one of these from his private desk, or to nothing; never to a résumé-service copy (D110).
export const TRUSTED_SITES = { 'linkedin.com': 'LinkedIn', 'indeed.com': 'Indeed', 'glassdoor.com': 'Glassdoor', 'ziprecruiter.com': 'ZipRecruiter', 'usajobs.gov': 'USAJOBS' };

// The name of the trusted site a link is on, or '' when it is on none of them.
export function trustedSite(url) {
  let host;
  try { host = new URL(String(url)).hostname.toLowerCase(); } catch { return ''; }
  for (const [domain, name] of Object.entries(TRUSTED_SITES)) if (host === domain || host.endsWith(`.${domain}`)) return name;
  return '';
}

// The four big job sites the general page reader never reads, not even their robots files (D110,
// D142), and web search blocks them too. One exception since D154: the LinkedIn job pages his own
// alert mail names are read by scripts/lib/linkedin-posting.mjs alone, at an address it builds from
// the job's number (linkedinJobUrl). Every other read of these sites stays refused here.
export const NEVER_READ_SITES = ['linkedin.com', 'indeed.com', 'glassdoor.com', 'ziprecruiter.com'];
export function neverRead(url) {
  let host;
  try { host = new URL(String(url)).hostname.toLowerCase(); } catch { return false; }
  return NEVER_READ_SITES.some((d) => host === d || host.endsWith(`.${d}`));
}

// A LinkedIn job link's posting number, or null. Only https on linkedin.com and a /jobs/view/ path,
// with or without the mail's /comm prefix and the title words LinkedIn puts before the number.
export function linkedinJobId(link) {
  let u;
  try { u = new URL(String(link)); } catch { return null; }
  const host = u.hostname.toLowerCase();
  if (u.protocol !== 'https:' || !(host === 'linkedin.com' || host.endsWith('.linkedin.com'))) return null;
  return u.pathname.match(/^\/(?:comm\/)?jobs\/view\/(?:[^/]*-)?(\d{6,12})\/?$/)?.[1] || null;
}
// The one address the LinkedIn reader asks for: built from the number alone, so nothing else a stored
// link carries reaches the request.
export const linkedinJobUrl = (id) => (/^\d{6,12}$/.test(String(id)) ? `https://www.linkedin.com/jobs/view/${id}` : null);
