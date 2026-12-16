// ─── Marketplace intelligence (reseller "My Marketplace") ───────────────────────
// Buyer Intelligence compares one ship's specifications with the market. Resellers have
// no ships, so this summarises the whole marketplace instead: one row per
// Equipment + Manufacturer. Rows with no stock left list in-stock complete sets of the
// same equipment from other manufacturers as compatible options.
// Only totals are returned, never who the sellers are.
const norm = (v) => String(v ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const clean = (v) => String(v ?? '').trim();
const qty = (p) => Math.max(0, Number(p.quantity) || 0);

// Unique, first-seen spelling, case-insensitive
const uniqueNames = (values) => {
  const seen = new Map();
  for (const v of values.map(clean)) if (v && !seen.has(v.toLowerCase())) seen.set(v.toLowerCase(), v);
  return [...seen.values()];
};

const totals = (products) => ({
  sellers: new Set(products.map(p => p.provider_id)).size,
  quantity: products.reduce((sum, p) => sum + qty(p), 0),
});

export function buildMarketIntelligence(products) {
  const groups = new Map();
  const setsByEquipment = new Map(); // in-stock complete sets, for compatible options
  for (const p of products) {
    const equipmentKey = norm(p.category);
    const key = `${equipmentKey}|${norm(p.brand)}`;
    if (!groups.has(key)) {
      groups.set(key, { equipmentKey, brandKey: norm(p.brand), equipment: clean(p.category), manufacturer: clean(p.brand), products: [] });
    }
    groups.get(key).products.push(p);
    if (qty(p) > 0 && norm(p.part_category) === 'completeset') {
      if (!setsByEquipment.has(equipmentKey)) setsByEquipment.set(equipmentKey, []);
      setsByEquipment.get(equipmentKey).push(p);
    }
  }

  const available = [];
  const unavailable = [];
  for (const g of groups.values()) {
    const row = { equipment: g.equipment, manufacturer: g.manufacturer };
    const inStock = g.products.filter(p => qty(p) > 0);
    if (inStock.length > 0) {
      available.push({ ...row, ...totals(inStock), parts: uniqueNames(inStock.map(p => p.product_name)) });
    } else {
      const options = (setsByEquipment.get(g.equipmentKey) || []).filter(p => norm(p.brand) !== g.brandKey);
      unavailable.push({ ...row, ...totals(options), brands: uniqueNames(options.map(p => p.brand)) });
    }
  }

  const byName = (a, b) => a.equipment.localeCompare(b.equipment) || a.manufacturer.localeCompare(b.manufacturer);
  available.sort((a, b) => b.quantity - a.quantity || byName(a, b));
  unavailable.sort((a, b) => b.quantity - a.quantity || byName(a, b));

  const inStock = products.filter(p => qty(p) > 0);
  return {
    summary: {
      total_equipment: groups.size,
      equipment_with_stock: available.length,
      equipment_out_of_stock: unavailable.length,
      total_market_listings: inStock.length,
      total_market_quantity: totals(inStock).quantity,
      total_sellers: totals(inStock).sellers,
    },
    available,
    unavailable,
  };
}
