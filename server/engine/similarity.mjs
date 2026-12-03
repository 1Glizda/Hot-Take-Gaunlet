/**
 * Port of jackboxgames.bracketeering.utils:BRKUtil.stringCloseness & JBGUtil.levenshteinDistance
 */

export function sanitizeText(text) {
  if (typeof text !== 'string') return '';
  return text
    .normalize('NFC')
    // Strip control chars, bidi overrides, zero-width & invisible formatters
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
    // Prevent Zalgo / stacked combining mark abuse while preserving valid diacritics
    .replace(/\p{M}{2,}/gu, '')
    .trim()
    .replace(/\s+/g, ' ');
}

export function normalizeAnswer(text) {
  return sanitizeText(text);
}

export function levenshteinDistance(a, b) {
  const s = a.toLowerCase();
  const t = b.toLowerCase();
  const n = s.length;
  const m = t.length;
  if (n === 0) return m;
  if (m === 0) return n;
  const prev = new Array(m + 1);
  const curr = new Array(m + 1);
  for (let j = 0; j <= m; j++) prev[j] = j;
  for (let i = 1; i <= n; i++) {
    curr[0] = i;
    const sc = s.charCodeAt(i - 1);
    for (let j = 1; j <= m; j++) {
      const cost = sc === t.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(
        curr[j - 1] + 1,
        prev[j] + 1,
        prev[j - 1] + cost
      );
    }
    for (let j = 0; j <= m; j++) prev[j] = curr[j];
  }
  return prev[m];
}

export function calculateSubstringHeuristic(a, b) {
  const wa = a.toLowerCase().split(' ').filter(Boolean);
  const wb = b.toLowerCase().split(' ').filter(Boolean);
  if (wa.length === 0 || wb.length === 0) return 0;

  let matches = 0;
  for (let i = 0; i < wa.length; i++) {
    for (let j = 0; j < wb.length; j++) {
      if (wa[i] === wb[j]) matches++;
    }
  }
  const minLen = Math.min(wa.length, wb.length);
  const val = Math.max((minLen - matches) / minLen, 0);
  if (val === 0) return 0;
  return val >= 0.5 ? 0.5 : 0.01;
}

export function stringCloseness(a, b) {
  const sa = normalizeAnswer(a);
  const sb = normalizeAnswer(b);
  const longest = sa.length < sb.length ? sb : sa;
  const hLen =
    Math.abs(sa.length - sb.length) >= longest.length / 5 || longest.length <= 4
      ? 0.5
      : 0;
  const hLev = levenshteinDistance(sa, sb) > longest.length / 4 ? 0.5 : 0;
  const hSub = calculateSubstringHeuristic(sa, sb);
  const score = hLen + hLev + hSub;
  return hSub > 0 ? score : 0;
}

export function checkDuplicateOrClose(candidate, existingTexts) {
  const clean = normalizeAnswer(candidate);
  if (!clean) return 'empty';
  const lower = clean.toLowerCase();
  for (const existing of existingTexts) {
    const normExisting = normalizeAnswer(existing);
    if (normExisting.toLowerCase() === lower) {
      return 'duplicate';
    }
    if (stringCloseness(clean, normExisting) < 1) {
      return 'too_close';
    }
  }
  return null;
}
