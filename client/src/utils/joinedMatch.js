const isDigit = (c) => c >= '0' && c <= '9';

// Finds a model or part number however it is spaced or punctuated: "60GX" is in "Sailor 60 GX",
// "TT-7023A" is in "TT7023A". It has to begin where a word begins and can't cut a number short,
// so "60GX" is not in "160 GX" and "TG600" is not in "TG-6000".
// Keep client/src/utils/joinedMatch.js and server/utils/joinedMatch.js the same.
export function joinedMatch(term, text) {
  const wanted = String(term ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (wanted.length < 3 || !/\d/.test(wanted)) return false;
  const words = String(text ?? '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  return words.some((_, i) => {
    const rest = words.slice(i).join('');
    if (!rest.startsWith(wanted)) return false;
    return !(isDigit(wanted[wanted.length - 1]) && isDigit(rest[wanted.length] || ''));
  });
}
