// Columns a seller can fill for many rows at once. `key` is the products column.
// Part number and serial number are left out: they differ on every row.
//   options: fixed choices   suggest: offers values already used on the platform
export const APPLY_ALL_FIELDS = [
  { key: 'warranty', label: 'Warranty', placeholder: 'e.g. 2 Years', maxLength: 100 },
  { key: 'location', label: 'Location', suggest: true, maxLength: 255 },
  { key: 'quantity', label: 'QTY', type: 'number' },
  { key: 'manufactured_at', label: 'Authorization', options: ['Yes', 'No'] },
  { key: 'service_type', label: 'Business Type', options: ['Supply', 'Supply and Service'] },
  { key: 'payment_mode', label: 'Payment Mode', options: ['pre-payment', 'credit'] },
  { key: 'equipment_condition', label: 'Condition', options: ['New', 'Refurbished'] },
  { key: 'part_category', label: 'Category', options: ['Spare Part', 'Complete Set'] },
  { key: 'department', label: 'Department', maxLength: 255 },
  { key: 'category', label: 'Equipment', suggest: true, maxLength: 100 },
  { key: 'brand', label: 'Manufacturer', suggest: true, maxLength: 100 },
  { key: 'model_number', label: 'Model', suggest: true, maxLength: 100 },
  { key: 'product_name', label: 'Part Name', suggest: true, maxLength: 255 },
];

// Asks before typed values are replaced. Yes/No style columns always hold a value, so they don't ask.
export function confirmOverwrite(field, value, currentValues) {
  if (field.options) return true;
  const different = currentValues.filter(v => {
    const text = String(v ?? '').trim();
    return text && text !== '0' && text !== value;
  }).length;
  return different === 0 || window.confirm(
    `${different} of ${currentValues.length} row${currentValues.length === 1 ? '' : 's'} already ${different === 1 ? 'has' : 'have'} a different ${field.label}. Replace with "${value}"?`
  );
}
