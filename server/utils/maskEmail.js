// Buyers and resellers never get a seller's real address, only this masked form.
// The domain is masked too, since a company domain alone identifies the mailbox.
// sales@acme.co.in -> s****@a****.in
export function maskEmail(email) {
  const value = String(email || '').trim();
  if (!value) return null;
  const at = value.lastIndexOf('@');
  if (at < 1) return '****';
  const domain = value.slice(at + 1);
  const dot = domain.lastIndexOf('.');
  return `${value[0]}****@${domain[0] || ''}****${dot > 0 ? domain.slice(dot) : ''}`;
}

// Same row with the seller addresses masked
export const maskSellerEmails = (row) => ({
  ...row,
  provider_email: maskEmail(row.provider_email),
  provider_secondary_email: maskEmail(row.provider_secondary_email),
});
