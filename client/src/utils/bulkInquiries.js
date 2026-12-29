// Keep in step with server/utils/retention.js
export const INQUIRY_RETENTION_DAYS = 30;

// Bulk enquiries: one enquiry per mail reference, for the buyer's recents and the seller's quotation.

// Rows sharing a mail_ref came from one bulk mail and become a single inquiry with an items list.
// Single enquiries have a mail_ref too, but no item_details.
// Other inquiries are returned unchanged; the order of the list is kept.
export function groupInquiries(rows) {
  const groups = new Map();
  const result = [];
  for (const row of rows) {
    if (!row.mail_ref || !row.item_details) {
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

// Suggested follow-up mail from the seller
export function sellerFollowUp(inquiry) {
  const count = inquiry.items.length;
  const ref = inquiry.mail_ref;
  const products = inquiry.items.map((p, idx) => `${idx + 1}. ${p.product_name || p.category || 'Product'} (Part Number: ${p.part_number || 'N/A'})`);
  return {
    subject: ref
      ? `Follow-up on Inquiry [Ref #${ref}]: ${count} Item${count === 1 ? '' : 's'} | MarineStockHub`
      : `Follow-up on Inquiry: ${inquiry.items[0].product_name || inquiry.items[0].category || 'Product'} | MarineStockHub`,
    body: [
      `Dear ${inquiry.buyer_name},`,
      '',
      `We are following up on your inquiry${ref ? ` (Reference No. #${ref})` : ''} for:`,
      '',
      ...products,
      '',
      'Please let us know if you have any questions or would like to go ahead with the order.',
      '',
      'Best regards,',
      'Seller Team',
    ].join('\n'),
  };
}

// Editable parts of the quotation mail; the item table goes between intro and closing.
// Works for bulk enquiries (with a mail_ref) and single-product ones.
export function quoteParts(inquiry) {
  const count = inquiry.items.length;
  const ref = inquiry.mail_ref;
  return {
    subject: ref
      ? `Quotation [Ref #${ref}]: ${count} Item${count === 1 ? '' : 's'} | MarineStockHub`
      : `Quotation: ${inquiry.product_name || inquiry.category || 'Your Inquiry'} | MarineStockHub`,
    intro: `Dear ${inquiry.buyer_name},\n\nThank you for your inquiry${ref ? ` (Reference No. #${ref})` : ''}. Please find our quotation for the requested equipment below.`,
    closing: [
      'DELIVERY DETAILS',
      `Destination Port: ${inquiry.destination_location || 'N/A'}`,
      `Expected Arrival (ETA): ${inquiry.eta || 'N/A'}`,
      `Expected Departure (ETD): ${inquiry.etd || 'N/A'}`,
      ...(inquiry.required_quantity ? [`Minimum Qty Required: ${inquiry.required_quantity}`] : []),
      '',
      'If you need any further details, please use "Follow up mail" in My Recents on MarineStockHub.',
      '',
      'Best regards,',
      'Seller Team',
    ].join('\n'),
  };
}
