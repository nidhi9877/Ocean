// Bulk enquiries: one enquiry per mail reference, for the buyer's recents and the seller's quotation.

// Rows sharing a mail_ref came from one bulk mail and become a single inquiry with an items list.
// Other inquiries are returned unchanged; the order of the list is kept.
export function groupInquiries(rows) {
  const groups = new Map();
  const result = [];
  for (const row of rows) {
    if (!row.mail_ref) {
      result.push(row);
      continue;
    }
    let group = groups.get(row.mail_ref);
    if (!group) {
      group = { ...row, items: [] };
      groups.set(row.mail_ref, group);
      result.push(group);
    }
    // item_details is the item as worded in the buyer's mail
    group.items.push({ ...row, ...row.item_details });
  }
  for (const group of groups.values()) group.items.sort((a, b) => a.id - b.id);
  return result;
}

// Editable parts of the quotation mail; the item table goes between intro and closing
export function bulkQuoteParts(inquiry) {
  const count = inquiry.items.length;
  return {
    subject: `Quotation [Ref #${inquiry.mail_ref}]: ${count} Item${count === 1 ? '' : 's'} | MarineStockHub`,
    intro: `Dear ${inquiry.buyer_username},\n\nThank you for your inquiry (Reference No. #${inquiry.mail_ref}). Please find our quotation for the requested equipment below.`,
    closing: [
      'DELIVERY & VESSEL DETAILS',
      `Vessel Name: ${inquiry.vessel_name || 'N/A'}`,
      `Destination Port: ${inquiry.destination_location || 'N/A'}`,
      `Expected Arrival (ETA): ${inquiry.eta || 'N/A'}`,
      `Expected Departure (ETD): ${inquiry.etd || 'N/A'}`,
      `Minimum Qty Required: ${inquiry.required_quantity || 'N/A'}`,
      '',
      'Please reply to this email if you need any further details.',
      '',
      'Best regards,',
      'Seller Team',
    ].join('\n'),
  };
}

// Mail apps only accept plain text through a compose link, so the table is one line per item
export function buildBulkQuoteText(inquiry, { intro, closing }, costs) {
  const rows = inquiry.items.map((item, idx) => [
    idx + 1,
    item.product_name || item.category || 'Product',
    item.category || 'N/A',
    [item.brand, item.model_number].filter(Boolean).join(' / ') || 'N/A',
    item.part_number || 'N/A',
    item.equipment_condition || 'N/A',
    item.quantity ?? 'N/A',
    costs[item.id]?.trim() || '________',
  ].join(' | '));
  return [
    intro,
    '',
    'ITEMIZED QUOTATION',
    '# | Product | Equipment | Brand / Model | Part No. | Condition | Stock | Unit Cost',
    ...rows,
    '',
    closing,
  ].join('\n');
}
