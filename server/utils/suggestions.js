// ─── Type-ahead suggestions for manual stock entry ──────────────────────────────
// Ranks values already used anywhere on the platform. Only the text itself is returned,
// never who entered it.

// Field → longest value its products column accepts (longer buyer-spec text can't be saved)
export const SUGGEST_FIELDS = {
  category: 100,
  brand: 100,
  model_number: 100,
  part_number: 100,
  product_name: 255,
  location: 255,
};

// Earlier cells in the row that make a suggestion more relevant, e.g. manufacturers of that equipment
const CONTEXT = {
  brand: ['category'],
  model_number: ['category', 'brand'],
  product_name: ['category', 'brand', 'model_number'],
  part_number: ['category', 'brand', 'model_number', 'product_name'],
};

const clean = (v) => String(v ?? '').trim().replace(/\s+/g, ' ');
const lower = (v) => clean(v).toLowerCase();
// Placeholders people type into sheets, not real values
const JUNK = new Set(['-', '--', '—', 'n/a', 'na', 'nil', 'none', 'null', 'undefined']);

const distance = (a, b) => {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
};

// 0 = starts with the text, 1 = a later word does, 2 = contains it, 3 = likely typo, -1 = no match
function matchTier(value, q, typos) {
  if (!q || value.startsWith(q)) return 0;
  const words = [...value.matchAll(/[\p{L}\p{N}]+/gu)].map(m => m.index);
  if (words.some(i => value.startsWith(q, i))) return 1;
  if (q.length >= 2 && value.includes(q)) return 2;
  if (typos && q.length >= 4) {
    const allowed = q.length >= 8 ? 2 : 1;
    if (words.some(i => distance(q, value.slice(i, i + q.length)) <= allowed)) return 3;
  }
  return -1;
}

// rows: [{ category, brand, model_number, part_number, product_name, location, uses }]
export function rankSuggestions(rows, field, query, context = {}, limit = 8) {
  const exact = rank(rows, field, query, context, limit, false);
  // Only guess at typos when nothing matches as typed
  return exact.length || lower(query).length < 4 ? exact : rank(rows, field, query, context, limit, true);
}

function rank(rows, field, query, context, limit, typos) {
  const q = lower(query);
  const ctx = (CONTEXT[field] || []).map(f => [f, lower(context[f])]).filter(([, v]) => v);
  if (!q && ctx.length === 0) return [];

  const found = new Map();
  for (const row of rows) {
    const text = clean(row[field]);
    const key = text.toLowerCase();
    if (!key || text.length > SUGGEST_FIELDS[field] || JUNK.has(key)) continue;
    let item = found.get(key);
    if (!item) found.set(key, item = { key, tier: matchTier(key, q, typos), related: 0, uses: 0, spellings: new Map() });
    if (item.tier < 0) continue;
    const uses = Number(row.uses) || 1;
    item.uses += uses;
    item.related = Math.max(item.related, ctx.filter(([f, v]) => lower(row[f]) === v).length);
    item.spellings.set(text, (item.spellings.get(text) || 0) + uses);
  }

  return [...found.values()]
    // Nothing typed yet: only offer values that go with the rest of the row
    .filter(i => i.tier >= 0 && (q || i.related > 0))
    .sort((a, b) => a.tier - b.tier || b.related - a.related || b.uses - a.uses || a.key.localeCompare(b.key))
    .slice(0, limit)
    // Same value typed in different cases → offer the most common spelling
    .map(i => [...i.spellings].sort((a, b) => b[1] - a[1])[0][0]);
}
