// Buyers and sellers never get each other's address. The mask is the same for every address:
// in a small industry even a first letter, a length or a domain ending gives the company away.
const HIDDEN = '••••••••';
export const maskEmail = (email) => (String(email || '').trim() ? HIDDEN : null);

// Same row with the seller addresses masked
// The parties only know each other by these numbers: providers.id and buyers.id, which the admin
// and management tables show next to the real names.
export const sellerName = (providerId) => `Seller #${providerId}`;
export const buyerName = (buyerId) => `Buyer #${buyerId}`;

// A row with seller details as a buyer may see it
export const maskSeller = ({ contact_person, provider_username, ...row }) => ({
  ...row,
  company_name: sellerName(row.provider_id),
  provider_email: maskEmail(row.provider_email),
  provider_secondary_email: maskEmail(row.provider_secondary_email),
});
