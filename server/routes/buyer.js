import { Router } from 'express';
import crypto from 'crypto';
import { sql } from '../db.js';
import { authenticateToken } from '../middleware/auth.js';
import { joinedMatch } from '../utils/joinedMatch.js';
import { sendBuyerMessageToSeller, sendBulkInquiryEmail, buildBulkInquiryDraft, buildBulkInquiryEmailHTML, sendStockRequestAlert } from '../utils/email.js';
import { maskEmail, maskSeller, sellerName, buyerName } from '../utils/maskEmail.js';
import { INQUIRY_RETENTION_DAYS } from '../utils/retention.js';
import { readComposedMail } from '../utils/composedMail.js';
import { debitWallet, creditWallet, getWallet, getWalletSettings } from '../utils/wallet.js';

const router = Router();

// Resellers aren't ship owners: the fleet / ship-specification features are buyer-only
router.use('/ships', authenticateToken, (req, res, next) => {
  if (req.user.role === 'reseller') return res.status(403).json({ error: 'Ship management is not available for reseller accounts.' });
  next();
});

// ─── /wishlist — "My Marketplace" for resellers ────────────────────────────────
// The reseller counterpart of a ship's specifications: one list of Equipment /
// Manufacturer / Model that the marketplace view is matched against.
const WISHLIST_MAX = 1000;
router.use('/wishlist', authenticateToken, (req, res, next) => {
  if (req.user.role !== 'reseller') return res.status(403).json({ error: 'My Marketplace is available for reseller accounts only.' });
  next();
});
router.param('wishId', (req, res, next, id) => {
  if (!/^\d{1,9}$/.test(id)) return res.status(400).json({ error: 'Invalid wish list item.' });
  next();
});

// Returns the trimmed item, or null when it can't be saved
const wishlistItem = (raw) => {
  const text = (v) => (v === undefined || v === null ? '' : String(v).trim().replace(/\s+/g, ' '));
  const item = { equipment: text(raw?.equipment), manufacturer: text(raw?.manufacturer), model: text(raw?.model) };
  return item.equipment && Object.values(item).every(v => v.length <= 255) ? item : null;
};

router.get('/wishlist', async (req, res) => {
  try {
    res.json(await sql`SELECT id, equipment, manufacturer, model FROM reseller_wishlist WHERE user_id = ${req.user.id} ORDER BY id`);
  } catch (error) {
    console.error('Error loading wish list:', error);
    res.status(500).json({ error: 'Failed to load your wish list.' });
  }
});

// Adds one or many items; items already in the list are skipped
router.post('/wishlist', async (req, res) => {
  try {
    const items = Array.isArray(req.body.items) ? req.body.items.map(wishlistItem) : [];
    if (items.length === 0) return res.status(400).json({ error: 'No items provided.' });
    if (items.includes(null)) return res.status(400).json({ error: 'Every item needs an equipment name, and each value can have at most 255 characters.' });
    const [{ count }] = await sql`SELECT COUNT(*)::int AS count FROM reseller_wishlist WHERE user_id = ${req.user.id}`;
    if (count + items.length > WISHLIST_MAX) return res.status(400).json({ error: `A wish list can have at most ${WISHLIST_MAX} items.` });

    const added = await sql`
      INSERT INTO reseller_wishlist (user_id, equipment, manufacturer, model)
      SELECT ${req.user.id}::int, t.equipment, t.manufacturer, t.model
      FROM unnest(${items.map(i => i.equipment)}::text[], ${items.map(i => i.manufacturer)}::text[], ${items.map(i => i.model)}::text[])
        WITH ORDINALITY AS t(equipment, manufacturer, model, position)
      ORDER BY t.position
      ON CONFLICT DO NOTHING
      RETURNING id, equipment, manufacturer, model
    `;
    res.status(201).json({ added });
  } catch (error) {
    console.error('Error adding to wish list:', error);
    res.status(500).json({ error: 'Failed to add to your wish list.' });
  }
});

router.put('/wishlist/:wishId', async (req, res) => {
  try {
    const item = wishlistItem(req.body);
    if (!item) return res.status(400).json({ error: 'Enter an equipment name. Each value can have at most 255 characters.' });
    const [updated] = await sql`
      UPDATE reseller_wishlist SET equipment = ${item.equipment}, manufacturer = ${item.manufacturer}, model = ${item.model}
      WHERE id = ${req.params.wishId}::int AND user_id = ${req.user.id}
      RETURNING id, equipment, manufacturer, model
    `;
    if (!updated) return res.status(404).json({ error: 'This item is no longer in your wish list.' });
    res.json(updated);
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'This item is already in your wish list.' });
    console.error('Error updating wish list:', error);
    res.status(500).json({ error: 'Failed to update your wish list.' });
  }
});

router.delete('/wishlist/:wishId', async (req, res) => {
  try {
    await sql`DELETE FROM reseller_wishlist WHERE id = ${req.params.wishId}::int AND user_id = ${req.user.id}`;
    res.json({ message: 'Removed from your wish list.' });
  } catch (error) {
    console.error('Error removing from wish list:', error);
    res.status(500).json({ error: 'Failed to remove this item.' });
  }
});

router.delete('/wishlist', async (req, res) => {
  try {
    await sql`DELETE FROM reseller_wishlist WHERE user_id = ${req.user.id}`;
    res.json({ message: 'Wish list cleared.' });
  } catch (error) {
    console.error('Error clearing wish list:', error);
    res.status(500).json({ error: 'Failed to clear your wish list.' });
  }
});

// ─── /stock-requests — ask MarineStockHub for stock that isn't in the marketplace ──
const MAX_OPEN_REQUESTS = 50;
router.use('/stock-requests', authenticateToken, (req, res, next) => {
  if (req.user.role !== 'buyer' && req.user.role !== 'reseller') return res.status(403).json({ error: 'Stock requests are available for buyer and reseller accounts only.' });
  next();
});

// The user's own open requests, so the page can show what was already asked for
router.get('/stock-requests', async (req, res) => {
  try {
    res.json(await sql`
      SELECT id, item, manufacturer, model, search_query, created_at FROM stock_requests
      WHERE user_id = ${req.user.id} AND status = 'open' ORDER BY id DESC
    `);
  } catch (error) {
    console.error('Error loading stock requests:', error);
    res.status(500).json({ error: 'Failed to load your stock requests.' });
  }
});

router.post('/stock-requests', async (req, res) => {
  try {
    const text = (v) => (v === undefined || v === null ? '' : String(v).trim().replace(/[^\S\n]+/g, ' '));
    const r = { item: text(req.body.item), manufacturer: text(req.body.manufacturer), model: text(req.body.model) };
    const note = text(req.body.note).slice(0, 500) || null;
    const searchQuery = text(req.body.search_query).slice(0, 255) || null;
    if (!r.item) return res.status(400).json({ error: 'Enter the equipment or part you need.' });
    if (Object.values(r).some(v => v.length > 255)) return res.status(400).json({ error: 'Equipment, manufacturer and model can have at most 255 characters each.' });
    const quantity = text(req.body.quantity) === '' ? null : Number(req.body.quantity);
    if (quantity !== null && !(Number.isInteger(quantity) && quantity >= 1 && quantity <= 1000000)) {
      return res.status(400).json({ error: 'Enter the quantity as a whole number, or leave it empty.' });
    }

    const [{ count }] = await sql`SELECT COUNT(*)::int AS count FROM stock_requests WHERE user_id = ${req.user.id} AND status = 'open'`;
    if (count >= MAX_OPEN_REQUESTS) return res.status(429).json({ error: `You already have ${MAX_OPEN_REQUESTS} open requests. Our team is working on them.` });

    const [created] = await sql`
      INSERT INTO stock_requests (user_id, item, manufacturer, model, quantity, note, search_query)
      VALUES (${req.user.id}, ${r.item}, ${r.manufacturer}, ${r.model}, ${quantity}, ${note}, ${searchQuery})
      ON CONFLICT DO NOTHING
      RETURNING id, item, manufacturer, model, created_at
    `;
    if (!created) return res.status(409).json({ error: 'You have already requested this stock. Our team is working on it.' });

    if (process.env.MANAGEMENT_NOTIFY_EMAIL) {
      const [contact] = await sql`SELECT email, phone FROM buyers WHERE user_id = ${req.user.id}`;
      sendStockRequestAlert({
        to: process.env.MANAGEMENT_NOTIFY_EMAIL, username: req.user.username, role: req.user.role,
        email: contact?.email, phone: contact?.phone, ...r, quantity, note, searchQuery,
      }).catch(err => console.error('Stock request alert failed:', err.message));
    }
    res.status(201).json(created);
  } catch (error) {
    console.error('Error creating stock request:', error);
    res.status(500).json({ error: 'Your request could not be sent. Please try again.' });
  }
});

// 402 body for a reseller whose wallet can't pay for an enquiry
const walletErrorBody = (reason, wallet, { enquiry_price, min_initial_recharge }) => ({
  error: reason === 'not_activated'
    ? `Recharge your wallet with at least ₹${min_initial_recharge} to start sending enquiries.`
    : `Insufficient wallet balance. Each enquiry costs ₹${enquiry_price}; your balance is ₹${wallet.balance}. Please recharge.`,
  walletError: reason,
  wallet,
  enquiryPrice: enquiry_price,
});

// Resellers pay a fixed price per Send Enquiry click, taken from their prepaid wallet; buyers pay nothing.
// Returns { charge } (null for buyers) or { error } with the 402 body.
async function chargeEnquiry(user, id, note) {
  if (user.role !== 'reseller') return { charge: null };
  const settings = await getWalletSettings();
  const amount = settings.enquiry_price;
  const result = await debitWallet({ userId: user.id, amount, source: 'enquiry', reference: `enquiry:${id}`, note, createdBy: user.actingAdmin?.id ?? null });
  if (!result.ok) return { error: walletErrorBody(result.reason, result.wallet, settings) };
  return { charge: { id, amount, balance: result.tx.balance_after } };
}

// The enquiry was not sent: give the reseller their money back
async function refundEnquiry(user, charge) {
  if (!charge) return;
  await creditWallet({ userId: user.id, amount: charge.amount, source: 'refund', reference: `refund:${charge.id}`, note: 'Refund — enquiry could not be sent' })
    .catch(e => console.error('Wallet refund failed:', e));
}

// ─── POST /inquiries — Register an inquiry and mail it to the seller ──────────
// Accepts an array of product selections and inserts inquiry records into the DB. With
// `message` ({ subject, body, includeSecondary }) the server also mails it to the sellers of
// those products, because buyers only ever see a masked seller address.
router.post('/inquiries', authenticateToken, async (req, res) => {
  try {
    const { selections, destination_location, delivery_requirements, cc, bcc } = req.body;
    // selections is an array of objects { provider_id, product_id }
    
    if (!selections || !Array.isArray(selections) || selections.length === 0) {
      return res.status(400).json({ error: 'No products selected for inquiry' });
    }

    const eta = delivery_requirements?.eta || req.body.eta;
    const etd = delivery_requirements?.etd || req.body.etd || null;
    const vesselName = (delivery_requirements?.vessel_name || req.body.vessel_name || req.body.vesselName || '').toString().trim() || null;

    if (!destination_location || !destination_location.trim()) {
      return res.status(400).json({ error: 'Destination location is required.' });
    }

    if (!eta || !eta.toString().trim()) {
      return res.status(400).json({ error: 'ETA is compulsory for sending an inquiry.' });
    }

    const { message } = req.body;
    const mail = message ? readComposedMail({ ...message, cc, bcc }) : null;
    if (mail?.error) return res.status(400).json({ error: mail.error });

    // Get the buyer profile
    const buyerProfile = await sql`
      SELECT b.id, b.email as buyer_email
      FROM buyers b
      WHERE b.user_id = ${req.user.id}
    `;
    if (buyerProfile.length === 0) {
      return res.status(403).json({ error: 'Only registered buyers can send inquiries.' });
    }

    const buyer_id = buyerProfile[0].id;
    const buyerEmail = buyerProfile[0].buyer_email;

    // Frozen (inactive) sellers can't receive enquiries — their listings are hidden
    const providerIds = [...new Set(selections.map(s => Number(s.provider_id)).filter(Boolean))];
    if (providerIds.length) {
      const frozenSellers = await sql`SELECT id FROM providers WHERE id = ANY(${providerIds}) AND frozen_at IS NOT NULL`;
      if (frozenSellers.length) {
        return res.status(409).json({ error: 'This seller is currently unavailable. Please choose another listing.' });
      }
    }

    // Generate a single broadcast ID for this batch of inquiries
    const broadcast_id = crypto.randomUUID();

    const { charge, error: walletError } = await chargeEnquiry(req.user, broadcast_id, `Enquiry for ${selections.length} product${selections.length === 1 ? '' : 's'}`);
    if (walletError) return res.status(402).json(walletError);

    let mailRef;
    try {
      mailRef = await claimMailRef();
      for (const sel of selections) {
        // Insert inquiry into DB
        await sql`
          INSERT INTO inquiries (buyer_id, provider_id, product_id, destination_location, eta, etd, vessel_name, target_price, broadcast_id, cc, bcc, mail_ref)
          VALUES (${buyer_id}, ${sel.provider_id}, ${sel.product_id}, ${destination_location.trim()}, ${eta.toString().trim()}, ${etd ? etd.toString().trim() : null}, ${vesselName}, NULL, ${broadcast_id}, ${cc || null}, ${bcc || null}, ${mailRef})
        `;
      }
    } catch (insertError) {
      await refundEnquiry(req.user, charge);
      throw insertError;
    }

    // The inquiry is already registered, so a mail failure is reported rather than failing the request
    let emailSent = false;
    if (mail) {
      try {
        const sellers = await sql`
          SELECT DISTINCT pr.id, pr.email, pr.secondary_email
          FROM products p JOIN providers pr ON pr.id = p.provider_id
          WHERE p.id = ANY(${selections.map(s => Number(s.product_id)).filter(Boolean)}) AND pr.frozen_at IS NULL
        `;
        for (const seller of sellers) {
          const to = [seller.email, message.includeSecondary === false ? null : seller.secondary_email].filter(Boolean);
          await sendBuyerMessageToSeller({ ...mail, to, buyerEmail, mailRef, parties: `${buyerName(buyer_id)} to ${sellerName(seller.id)}` });
        }
        emailSent = sellers.length > 0;
      } catch (mailErr) {
        console.error('Inquiry email failed:', mailErr.message);
      }
    }

    res.status(201).json({ 
      message: 'Inquiries registered successfully.',
      emailSent,
      mailRef,
      ...(charge && { charged: charge.amount, walletBalance: charge.balance }),
    });
  } catch (error) {
    console.error('Error posting inquiry:', error);
    res.status(500).json({ error: 'Internal server error while registering inquiry' });
  }
});

// ─── POST /inquiries/message — Mail the seller of an item listed in My Recents ───
router.post('/inquiries/message', authenticateToken, async (req, res) => {
  try {
    const { item_type } = req.body;
    const itemId = Number(req.body.item_id);
    if (!Number.isInteger(itemId) || itemId <= 0 || !['inquiry', 'search'].includes(item_type)) {
      return res.status(400).json({ error: 'Invalid item.' });
    }
    const mail = readComposedMail(req.body);
    if (mail.error) return res.status(400).json({ error: mail.error });

    // Only items in the buyer's own list can be mailed about
    const [seller] = item_type === 'inquiry'
      ? await sql`
          SELECT pr.email, pr.secondary_email, pr.frozen_at, b.email AS buyer_email,
                 b.id AS buyer_id, pr.id AS provider_id, i.mail_ref
          FROM inquiries i JOIN buyers b ON b.id = i.buyer_id JOIN providers pr ON pr.id = i.provider_id
          WHERE i.id = ${itemId} AND b.user_id = ${req.user.id}`
      : await sql`
          SELECT pr.email, pr.secondary_email, pr.frozen_at, b.email AS buyer_email,
                 b.id AS buyer_id, pr.id AS provider_id, p.id AS product_id
          FROM buyer_searches s JOIN buyers b ON b.id = s.buyer_id
          JOIN products p ON p.id = s.product_id JOIN providers pr ON pr.id = p.provider_id
          WHERE s.id = ${itemId} AND b.user_id = ${req.user.id}`;
    if (!seller) return res.status(404).json({ error: 'This item is no longer in your recents.' });
    if (seller.frozen_at) return res.status(409).json({ error: 'This seller is currently unavailable.' });

    // Following up on a sent inquiry is free; mailing about a searched product is a new enquiry
    const { charge, error: walletError } = item_type === 'search'
      ? await chargeEnquiry(req.user, crypto.randomUUID(), 'Enquiry for 1 product')
      : { charge: null };
    if (walletError) return res.status(402).json(walletError);

    let mailRef = seller.mail_ref;
    try {
      if (item_type === 'search') mailRef = await claimMailRef();
      await sendBuyerMessageToSeller({
        ...mail, mailRef, to: [seller.email, seller.secondary_email].filter(Boolean), buyerEmail: seller.buyer_email,
        parties: `${buyerName(seller.buyer_id)} to ${sellerName(seller.provider_id)}`,
      });
    } catch (mailErr) {
      console.error('Seller message failed:', mailErr.message);
      await refundEnquiry(req.user, charge);
      return res.status(502).json({ error: 'The email could not be sent. Please try again later.' });
    }
    // The seller answers from Incoming Inquiries, so a first mail has to be listed there
    if (item_type === 'search') {
      await sql`
        INSERT INTO inquiries (buyer_id, provider_id, product_id, destination_location, broadcast_id, cc, bcc, mail_ref)
        VALUES (${seller.buyer_id}, ${seller.provider_id}, ${seller.product_id}, 'Not specified', ${crypto.randomUUID()},
                ${mail.cc.join(', ') || null}, ${mail.bcc.join(', ') || null}, ${mailRef})
      `.catch(err => console.error('Registering the mailed inquiry failed:', err.message));
    }
    res.json({ message: 'Email sent.', mailRef, ...(charge && { charged: charge.amount, walletBalance: charge.balance }) });
  } catch (error) {
    console.error('Error sending seller message:', error);
    res.status(500).json({ error: 'Internal server error while sending the email.' });
  }
});

let mailRefStorageReady = null;
async function ensureMailRefStorage() {
  if (!mailRefStorageReady) {
    mailRefStorageReady = (async () => {
      await sql`CREATE SEQUENCE IF NOT EXISTS bulk_mail_ref_seq START WITH 100001 INCREMENT BY 1`;
      await sql`
        CREATE TABLE IF NOT EXISTS mail_references (
          ref_number BIGINT PRIMARY KEY,
          used_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ DEFAULT NOW()
        )
      `;
    })().catch(err => {
      mailRefStorageReady = null;
      throw err;
    });
  }
  return mailRefStorageReady;
}

// Allocate a fresh, never-repeating bulk mail reference number for preview
async function reserveMailRef() {
  await ensureMailRefStorage();
  const [seqRow] = await sql`SELECT nextval('bulk_mail_ref_seq')::bigint AS ref_number`;
  await sql`INSERT INTO mail_references (ref_number) VALUES (${seqRow.ref_number})`;
  return String(seqRow.ref_number);
}

// Atomically claim a reserved reference number when actually sending a bulk or single enquiry (or mint a fresh one so it never repeats)
async function claimMailRef(candidateRef) {
  await ensureMailRefStorage();
  const parsed = Number(candidateRef);
  if (Number.isInteger(parsed) && parsed > 0) {
    const claimed = await sql`
      UPDATE mail_references
      SET used_at = NOW()
      WHERE ref_number = ${parsed} AND used_at IS NULL
      RETURNING ref_number
    `;
    if (claimed.length > 0) {
      return String(claimed[0].ref_number);
    }
  }
  const [seqRow] = await sql`SELECT nextval('bulk_mail_ref_seq')::bigint AS ref_number`;
  await sql`INSERT INTO mail_references (ref_number, used_at) VALUES (${seqRow.ref_number}, NOW())`;
  return String(seqRow.ref_number);
}

// Shared validation, product lookup, frozen-vendor guard, and vendor grouping for bulk enquiry preview & send
async function prepareBulkEnquiryContext(req) {
  const { product_ids, selections, destination_location, delivery_requirements } = req.body;
  const rawIds = Array.isArray(product_ids)
    ? product_ids
    : Array.isArray(selections)
      ? selections.map(s => s?.product_id)
      : [];
  const uniqueProductIds = [...new Set(rawIds.map(Number).filter(id => Number.isInteger(id) && id > 0))];

  if (uniqueProductIds.length < 2) {
    return { status: 400, body: { error: 'Please select at least 2 products for a bulk enquiry.' } };
  }

  const eta = delivery_requirements?.eta || req.body.eta;
  const etd = delivery_requirements?.etd || req.body.etd || null;
  const vesselName = (delivery_requirements?.vessel_name || req.body.vessel_name || req.body.vesselName || '').toString().trim() || null;
  const minQuantity = delivery_requirements?.quantity || req.body.quantity || 1;

  if (!destination_location || !destination_location.toString().trim()) {
    return { status: 400, body: { error: 'Destination location is required.' } };
  }
  if (!eta || !eta.toString().trim()) {
    return { status: 400, body: { error: 'ETA is compulsory for sending a bulk enquiry.' } };
  }

  const buyerProfile = await sql`
    SELECT b.id, b.email AS buyer_email
    FROM buyers b
    WHERE b.user_id = ${req.user.id}
  `;
  if (buyerProfile.length === 0) {
    return { status: 403, body: { error: 'Only registered buyers can send bulk enquiries.' } };
  }
  const { id: buyer_id, buyer_email: buyerEmail } = buyerProfile[0];

  const productRows = await sql`
    SELECT p.*, pr.id AS vendor_id,
           pr.email AS vendor_email, pr.secondary_email AS vendor_secondary_email, pr.frozen_at AS vendor_frozen_at
    FROM products p
    JOIN providers pr ON pr.id = p.provider_id
    WHERE p.id = ANY(${uniqueProductIds})
    ORDER BY pr.id ASC, p.id ASC
  `;

  if (productRows.length === 0) {
    return { status: 404, body: { error: 'None of the selected products were found.' } };
  }

  const frozenProduct = productRows.find(r => r.vendor_frozen_at !== null);
  if (frozenProduct) {
    return {
      status: 409,
      body: {
        error: `Product "${frozenProduct.product_name || frozenProduct.category}" belongs to a seller that is currently unavailable. Please remove it from your selection.`,
      },
    };
  }

  const vendorGroups = new Map();
  for (const row of productRows) {
    if (!vendorGroups.has(row.vendor_id)) {
      vendorGroups.set(row.vendor_id, {
        provider_id: row.vendor_id,
        company_name: sellerName(row.vendor_id),
        vendor_email: row.vendor_email,
        vendor_secondary_email: row.vendor_secondary_email,
        products: [],
      });
    }
    vendorGroups.get(row.vendor_id).products.push(row);
  }

  const cleanDestination = destination_location.toString().trim();
  const cleanEta = eta.toString().trim();
  const cleanEtd = etd ? etd.toString().trim() : null;
  const deliveryRequirements = {
    eta: cleanEta,
    etd: cleanEtd,
    vessel_name: vesselName,
    quantity: minQuantity,
  };

  return {
    buyer_id,
    buyerEmail,
    productRows,
    vendorGroups,
    cleanDestination,
    cleanEta,
    cleanEtd,
    vesselName,
    deliveryRequirements,
  };
}

// ─── POST /bulk-inquiries/preview — Build complete vendor emails (with unique Ref #) before sending ───
router.post('/bulk-inquiries/preview', authenticateToken, async (req, res) => {
  try {
    const ctx = await prepareBulkEnquiryContext(req);
    if (ctx.status) return res.status(ctx.status).json(ctx.body);

    // Nothing is charged for a preview, but don't let a reseller edit a mail they can't pay for
    let enquiryPrice = null;
    if (req.user.role === 'reseller') {
      const [settings, wallet] = await Promise.all([getWalletSettings(), getWallet(req.user.id)]);
      const reason = !wallet.activated ? 'not_activated' : wallet.balance < settings.enquiry_price ? 'insufficient_balance' : null;
      if (reason) return res.status(402).json(walletErrorBody(reason, wallet, settings));
      enquiryPrice = settings.enquiry_price;
    }

    const { productRows, vendorGroups, cleanDestination, deliveryRequirements } = ctx;
    const vendorDrafts = [];

    for (const group of vendorGroups.values()) {
      const mailRef = await reserveMailRef();
      const draft = buildBulkInquiryDraft({
        vendorName: group.company_name,
        products: group.products,
        deliveryPort: cleanDestination,
        deliveryRequirements,
        mailRef,
      });
      const html = buildBulkInquiryEmailHTML({
        vendorName: group.company_name,
        products: group.products,
        deliveryPort: cleanDestination,
        deliveryRequirements,
        mailRef,
      });

      vendorDrafts.push({
        provider_id: group.provider_id,
        company_name: group.company_name,
        provider_email: maskEmail(group.vendor_email),
        provider_secondary_email: maskEmail(group.vendor_secondary_email),
        includeSecondary: true,
        mailRef,
        product_count: group.products.length,
        products: group.products.map(p => ({
          id: p.id,
          product_name: p.product_name || p.category,
          category: p.category || '',
          part_number: p.part_number || '',
          brand: p.brand || '',
          model_number: p.model_number || '',
          equipment_condition: p.equipment_condition || 'New',
          quantity: p.quantity ?? 0,
        })),
        subject: draft.subject,
        customGreeting: draft.defaultGreeting,
        customIntro: draft.defaultIntro,
        customClosing: draft.defaultClosing,
        customSignature: draft.defaultSignature,
        additionalNotes: '',
        deliveryDetails: {
          vessel_name: deliveryRequirements.vessel_name || '',
          destination_location: cleanDestination,
          eta: deliveryRequirements.eta || '',
          etd: deliveryRequirements.etd || '',
          quantity: String(deliveryRequirements.quantity ?? '1'),
        },
        body: draft.text,
        html,
      });
    }

    res.json({
      totalProducts: productRows.length,
      totalVendors: vendorGroups.size,
      destination_location: cleanDestination,
      deliveryRequirements,
      issuedDate: new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' }),
      vendorDrafts,
      ...(enquiryPrice !== null && { enquiryPrice }),
    });
  } catch (error) {
    console.error('Error previewing bulk inquiry:', error);
    res.status(500).json({ error: 'Internal server error while preparing bulk enquiry preview' });
  }
});

// ─── POST /bulk-inquiries — Group selected products by vendor & send 1 email per vendor ───
router.post('/bulk-inquiries', authenticateToken, async (req, res) => {
  let charge = null;
  try {
    const ctx = await prepareBulkEnquiryContext(req);
    if (ctx.status) return res.status(ctx.status).json(ctx.body);

    const { cc, bcc, vendor_refs, vendor_drafts } = req.body;
    const {
      buyer_id,
      productRows,
      vendorGroups,
      cleanDestination,
      cleanEta,
      cleanEtd,
      vesselName,
      deliveryRequirements,
    } = ctx;

    const draftByProvider = new Map();
    if (Array.isArray(vendor_drafts)) {
      for (const d of vendor_drafts) {
        if (d && d.provider_id != null) draftByProvider.set(String(d.provider_id), d);
      }
    } else if (vendor_drafts && typeof vendor_drafts === 'object') {
      for (const [pid, d] of Object.entries(vendor_drafts)) {
        if (d) draftByProvider.set(String(pid), d);
      }
    }

    // Charged once per bulk enquiry, however many items or sellers it covers
    const paid = await chargeEnquiry(req.user, crypto.randomUUID(), `Bulk enquiry for ${productRows.length} products`);
    if (paid.error) return res.status(402).json(paid.error);
    charge = paid.charge;

    // Register inquiries in DB and send ONE consolidated email per vendor
    let emailsSent = 0;
    let emailsFailed = 0;
    const vendorSummaries = [];

    for (const group of vendorGroups.values()) {
      const editedDraft = draftByProvider.get(String(group.provider_id)) || {};
      const mailRef = await claimMailRef(editedDraft.mailRef ?? vendor_refs?.[group.provider_id]);

      const editedDelivery = editedDraft.deliveryDetails || {};
      const finalDestination = String(editedDelivery.destination_location ?? cleanDestination).trim() || cleanDestination;
      const finalEta = String(editedDelivery.eta ?? cleanEta).trim() || cleanEta;
      const finalEtd = editedDelivery.etd !== undefined
        ? (String(editedDelivery.etd).trim() || null)
        : cleanEtd;
      const finalVessel = editedDelivery.vessel_name !== undefined
        ? (String(editedDelivery.vessel_name).trim() || null)
        : vesselName;
      const finalDeliveryRequirements = {
        eta: finalEta,
        etd: finalEtd,
        vessel_name: finalVessel,
        quantity: String(editedDelivery.quantity ?? deliveryRequirements.quantity ?? '1').trim() || '1',
      };

      const productOverrideById = new Map();
      if (Array.isArray(editedDraft.products)) {
        for (const ep of editedDraft.products) {
          if (ep && ep.id != null) productOverrideById.set(Number(ep.id), ep);
        }
      }

      const effectiveProducts = group.products.map((p, idx) => {
        const ov = productOverrideById.get(Number(p.id)) || (Array.isArray(editedDraft.products) ? editedDraft.products[idx] : null);
        if (!ov) return p;
        return {
          ...p,
          product_name: ov.product_name !== undefined ? String(ov.product_name) : p.product_name,
          category: ov.category !== undefined ? String(ov.category) : p.category,
          brand: ov.brand !== undefined ? String(ov.brand) : p.brand,
          model_number: ov.model_number !== undefined ? String(ov.model_number) : p.model_number,
          part_number: ov.part_number !== undefined ? String(ov.part_number) : p.part_number,
          equipment_condition: ov.equipment_condition !== undefined ? String(ov.equipment_condition) : p.equipment_condition,
          quantity: ov.quantity !== undefined ? (String(ov.quantity).trim() || '0') : p.quantity,
        };
      });

      // Goes to the primary and (if set) secondary email, unless the buyer opted out of the secondary
      const recipients = [group.vendor_email, editedDraft.includeSecondary === false ? null : group.vendor_secondary_email].filter(Boolean);

      // Rows of one bulk mail are tied together by mail_ref. broadcast_id stays unique per row because
      // accepting one inquiry marks the others with the same broadcast_id as missed.
      for (const product of effectiveProducts) {
        const itemDetails = JSON.stringify({
          product_name: product.product_name || product.category || '',
          category: product.category || '',
          brand: product.brand || '',
          model_number: product.model_number || '',
          part_number: product.part_number || '',
          equipment_condition: product.equipment_condition || '',
          quantity: product.quantity ?? '',
        });
        await sql`
          INSERT INTO inquiries (
            buyer_id, provider_id, product_id, destination_location, eta, etd, vessel_name, target_price, broadcast_id, cc, bcc,
            mail_ref, required_quantity, item_details
          )
          VALUES (
            ${buyer_id}, ${group.provider_id}, ${product.id}, ${finalDestination}, ${finalEta}, ${finalEtd},
            ${finalVessel}, NULL, ${crypto.randomUUID()}, ${cc || null}, ${bcc || null},
            ${mailRef}, ${finalDeliveryRequirements.quantity}, ${itemDetails}::jsonb
          )
        `;
      }

      const draft = buildBulkInquiryDraft({
        vendorName: group.company_name,
        products: effectiveProducts,
        deliveryPort: finalDestination,
        deliveryRequirements: finalDeliveryRequirements,
        mailRef,
        customSubject: editedDraft.subject,
        customGreeting: editedDraft.customGreeting,
        customIntro: editedDraft.customIntro,
        customClosing: editedDraft.customClosing,
        customSignature: editedDraft.customSignature,
        additionalNotes: editedDraft.additionalNotes,
        customText: editedDraft.customText,
      });

      let emailStatus = 'sent';
      let emailError = null;
      try {
        await sendBulkInquiryEmail({
          vendorName: group.company_name,
          vendorEmail: recipients,
          buyerEmail: ctx.buyerEmail,
          parties: `${buyerName(buyer_id)} to ${group.company_name}`,
          products: effectiveProducts,
          deliveryPort: finalDestination,
          deliveryRequirements: finalDeliveryRequirements,
          mailRef,
          customSubject: editedDraft.subject,
          customGreeting: editedDraft.customGreeting,
          customIntro: editedDraft.customIntro,
          customClosing: editedDraft.customClosing,
          customSignature: editedDraft.customSignature,
          additionalNotes: editedDraft.additionalNotes,
          customText: editedDraft.customText,
          cc: cc || null,
          bcc: bcc || null,
        });
        emailsSent++;
      } catch (mailErr) {
        emailStatus = 'failed';
        // Not mailErr.message: transport errors can quote the seller's address
        emailError = 'The email could not be delivered.';
        emailsFailed++;
      }

      vendorSummaries.push({
        provider_id: group.provider_id,
        company_name: group.company_name,
        provider_email: recipients.map(maskEmail).join(', '),
        mailRef,
        product_count: effectiveProducts.length,
        products: effectiveProducts.map(p => ({
          id: p.id,
          product_name: p.product_name || p.category,
          part_number: p.part_number || '',
          brand: p.brand || '',
          model_number: p.model_number || '',
          quantity: p.quantity ?? 0,
        })),
        emailStatus,
        emailError,
        subject: draft.subject,
        body: draft.text,
      });
    }

    res.status(201).json({
      message: emailsFailed === 0
        ? `Bulk enquiry sent! ${productRows.length} product(s) grouped into ${vendorGroups.size} consolidated vendor email(s).`
        : `Enquiries registered for ${productRows.length} product(s) across ${vendorGroups.size} vendor(s). ${emailsSent} email(s) sent automatically; ${emailsFailed} could not be emailed.`,
      totalProducts: productRows.length,
      totalVendors: vendorGroups.size,
      emailsSent,
      emailsFailed,
      vendorSummaries,
      ...(charge && { charged: charge.amount, walletBalance: charge.balance }),
    });
  } catch (error) {
    console.error('Error posting bulk inquiry:', error);
    await refundEnquiry(req.user, charge);
    res.status(500).json({ error: 'Internal server error while processing bulk enquiry' });
  }
});

// ─── POST /searches — Log buyer searched products ─────────────────────────────
router.post('/searches', authenticateToken, async (req, res) => {
  try {
    const { product_ids, search_query } = req.body;
    if (!product_ids || !Array.isArray(product_ids) || product_ids.length === 0) {
      return res.status(400).json({ error: 'No product IDs provided.' });
    }

    const buyerProfile = await sql`SELECT id FROM buyers WHERE user_id = ${req.user.id}`;
    if (buyerProfile.length === 0) {
      return res.status(403).json({ error: 'Only registered buyers can log search history.' });
    }
    const buyer_id = buyerProfile[0].id;

    // Limit batch size to top 20 results to avoid massive bulk writes
    const safeProductIds = product_ids.slice(0, 20);

    for (const pid of safeProductIds) {
      await sql`
        INSERT INTO buyer_searches (buyer_id, product_id, search_query, created_at)
        VALUES (${buyer_id}, ${pid}, ${search_query || null}, NOW())
        ON CONFLICT (buyer_id, product_id)
        DO UPDATE SET created_at = NOW(), search_query = EXCLUDED.search_query
      `;
    }

    res.json({ message: 'Search activity logged.' });
  } catch (error) {
    console.error('Error logging search activity:', error);
    res.status(500).json({ error: 'Failed to log search activity.' });
  }
});

// ─── GET /inquiries — Get recent buyer inquiries & searches (within the retention period) ───
router.get('/inquiries', authenticateToken, async (req, res) => {
  try {
    const buyerProfile = await sql`SELECT id FROM buyers WHERE user_id = ${req.user.id}`;
    if (buyerProfile.length === 0) {
      return res.status(403).json({ error: 'Only registered buyers can view inquiries.' });
    }
    const buyer_id = buyerProfile[0].id;

    // Automatically purge records older than the retention period
    await sql`DELETE FROM inquiries WHERE created_at < NOW() - make_interval(days => ${INQUIRY_RETENTION_DAYS})`;
    await sql`DELETE FROM buyer_searches WHERE created_at < NOW() - make_interval(days => ${INQUIRY_RETENTION_DAYS})`;

    // 1. Fetch Sent Inquiries
    const inquiries = await sql`
      SELECT 
        i.id,
        'inquiry' as item_type,
        'sent' as category,
        i.product_id,
        i.destination_location,
        i.vessel_name,
        i.eta,
        i.etd,
        i.cc,
        i.bcc,
        i.mail_ref,
        i.required_quantity,
        i.item_details,
        i.created_at,
        p.product_name,
        p.part_number,
        p.brand,
        p.model_number,
        p.location as product_location,
        p.price as product_price,
        pr.id as provider_id,
        pr.email as provider_email, pr.secondary_email as provider_secondary_email
      FROM inquiries i
      LEFT JOIN products p ON i.product_id = p.id
      JOIN providers pr ON i.provider_id = pr.id
      WHERE i.buyer_id = ${buyer_id}
        AND i.created_at >= NOW() - make_interval(days => ${INQUIRY_RETENTION_DAYS})
      ORDER BY i.created_at DESC
    `;

    // 2. Fetch Searched Products (excluding ones that already have an inquiry)
    const searchedProducts = await sql`
      SELECT 
        s.id,
        'search' as item_type,
        'searched' as category,
        s.product_id,
        NULL as destination_location,
        NULL as vessel_name,
        NULL as eta,
        NULL as etd,
        NULL as cc,
        NULL as bcc,
        s.created_at,
        p.product_name,
        p.part_number,
        p.brand,
        p.model_number,
        p.location as product_location,
        p.price as product_price,
        pr.id as provider_id,
        pr.email as provider_email, pr.secondary_email as provider_secondary_email
      FROM buyer_searches s
      JOIN products p ON s.product_id = p.id
      JOIN providers pr ON p.provider_id = pr.id
      WHERE s.buyer_id = ${buyer_id}
        AND s.created_at >= NOW() - make_interval(days => ${INQUIRY_RETENTION_DAYS})
        AND s.product_id NOT IN (
          SELECT product_id FROM inquiries WHERE buyer_id = ${buyer_id} AND product_id IS NOT NULL
        )
      ORDER BY s.created_at DESC
    `;

    // Combine and sort by created_at DESC
    const combined = [...inquiries, ...searchedProducts].sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );

    res.json(combined.map(row => ({ ...maskSeller(row), buyer_name: buyerName(buyer_id) })));
  } catch (error) {
    console.error('Inquiries/Recents fetch error:', error);
    res.status(500).json({ error: 'Internal server error while fetching recents.' });
  }
});

// ═══════════════════════════════════════════════════════════════════════════════
// SHIP MANAGEMENT ENDPOINTS
// ═══════════════════════════════════════════════════════════════════════════════

// ─── POST /ships — Create a new ship ──────────────────────────────────────────
router.post('/ships', authenticateToken, async (req, res) => {
  try {
    const { ship_name, imo_number, ship_type } = req.body;
    if (!ship_name || !ship_name.trim()) {
      return res.status(400).json({ error: 'Ship name is required.' });
    }

    const buyerProfile = await sql`SELECT id FROM buyers WHERE user_id = ${req.user.id}`;
    if (buyerProfile.length === 0) {
      return res.status(403).json({ error: 'Only registered buyers can create ships.' });
    }
    const buyer_id = buyerProfile[0].id;

    const result = await sql`
      INSERT INTO buyer_ships (buyer_id, ship_name, imo_number, ship_type)
      VALUES (${buyer_id}, ${ship_name.trim()}, ${imo_number ? imo_number.trim() : null}, ${ship_type ? ship_type.trim() : null})
      RETURNING id, ship_name, imo_number, ship_type, created_at
    `;

    res.status(201).json(result[0]);
  } catch (error) {
    console.error('Error creating ship:', error);
    res.status(500).json({ error: 'Internal server error while creating ship.' });
  }
});

// ─── GET /ships — List all buyer's ships (with spec count) ────────────────────
router.get('/ships', authenticateToken, async (req, res) => {
  try {
    const buyerProfile = await sql`SELECT id FROM buyers WHERE user_id = ${req.user.id}`;
    if (buyerProfile.length === 0) {
      return res.status(403).json({ error: 'Only registered buyers can view ships.' });
    }
    const buyer_id = buyerProfile[0].id;

    const ships = await sql`
      SELECT s.id, s.ship_name, s.imo_number, s.ship_type, s.created_at,
        (SELECT COUNT(*) FROM buyer_specifications bs WHERE bs.ship_id = s.id)::int AS spec_count
      FROM buyer_ships s
      WHERE s.buyer_id = ${buyer_id}
      ORDER BY s.created_at DESC
    `;

    res.json(ships);
  } catch (error) {
    console.error('Error fetching ships:', error);
    res.status(500).json({ error: 'Internal server error while fetching ships.' });
  }
});

// ─── PUT /ships/:shipId — Update ship details ──────────────────────────────────
router.put('/ships/:shipId', authenticateToken, async (req, res) => {
  try {
    const { shipId } = req.params;
    const { ship_name, imo_number, ship_type } = req.body;

    if (!ship_name || !ship_name.trim()) {
      return res.status(400).json({ error: 'Ship name is required.' });
    }

    const buyerProfile = await sql`SELECT id FROM buyers WHERE user_id = ${req.user.id}`;
    if (buyerProfile.length === 0) {
      return res.status(403).json({ error: 'Only registered buyers can update ships.' });
    }
    const buyer_id = buyerProfile[0].id;

    const ship = await sql`SELECT id FROM buyer_ships WHERE id = ${shipId} AND buyer_id = ${buyer_id}`;
    if (ship.length === 0) {
      return res.status(404).json({ error: 'Ship not found.' });
    }

    const updated = await sql`
      UPDATE buyer_ships
      SET ship_name = ${ship_name.trim()},
          imo_number = ${imo_number ? imo_number.trim() : null},
          ship_type = ${ship_type ? ship_type.trim() : null}
      WHERE id = ${shipId} AND buyer_id = ${buyer_id}
      RETURNING id, ship_name, imo_number, ship_type, created_at
    `;

    res.json(updated[0]);
  } catch (error) {
    console.error('Error updating ship:', error);
    res.status(500).json({ error: 'Internal server error while updating ship.' });
  }
});

// ─── DELETE /ships/:shipId — Delete a ship and its specifications ─────────────
router.delete('/ships/:shipId', authenticateToken, async (req, res) => {
  try {
    const { shipId } = req.params;

    const buyerProfile = await sql`SELECT id FROM buyers WHERE user_id = ${req.user.id}`;
    if (buyerProfile.length === 0) {
      return res.status(403).json({ error: 'Only registered buyers can delete ships.' });
    }
    const buyer_id = buyerProfile[0].id;

    // Verify ship belongs to this buyer
    const ship = await sql`SELECT id FROM buyer_ships WHERE id = ${shipId} AND buyer_id = ${buyer_id}`;
    if (ship.length === 0) {
      return res.status(404).json({ error: 'Ship not found.' });
    }

    // Cascade delete removes specs too
    await sql`DELETE FROM buyer_ships WHERE id = ${shipId} AND buyer_id = ${buyer_id}`;

    res.json({ message: 'Ship and its specifications deleted.' });
  } catch (error) {
    console.error('Error deleting ship:', error);
    res.status(500).json({ error: 'Internal server error while deleting ship.' });
  }
});

// ─── POST /ships/:shipId/specifications — Save specs for a specific ship (bulk)
router.post('/ships/:shipId/specifications', authenticateToken, async (req, res) => {
  try {
    const { shipId } = req.params;
    const { specifications, mode } = req.body;

    if (!specifications || !Array.isArray(specifications) || specifications.length === 0) {
      return res.status(400).json({ error: 'No specifications provided.' });
    }

    for (const spec of specifications) {
      if (!spec.equipment || !spec.equipment.trim()) {
        return res.status(400).json({ error: 'Each specification must have an Equipment field.' });
      }
    }

    const buyerProfile = await sql`SELECT id FROM buyers WHERE user_id = ${req.user.id}`;
    if (buyerProfile.length === 0) {
      return res.status(403).json({ error: 'Only registered buyers can save specifications.' });
    }
    const buyer_id = buyerProfile[0].id;

    // Verify ship belongs to this buyer
    const ship = await sql`SELECT id FROM buyer_ships WHERE id = ${shipId} AND buyer_id = ${buyer_id}`;
    if (ship.length === 0) {
      return res.status(404).json({ error: 'Ship not found.' });
    }

    // If mode is not 'append', delete existing specs (replace mode by default)
    if (mode !== 'append') {
      await sql`DELETE FROM buyer_specifications WHERE ship_id = ${shipId}`;
    }

    // Insert new specifications
    for (const spec of specifications) {
      await sql`
        INSERT INTO buyer_specifications (buyer_id, ship_id, equipment, manufacturer, model)
        VALUES (${buyer_id}, ${shipId}, ${spec.equipment.trim()}, ${spec.manufacturer ? spec.manufacturer.trim() : null}, ${spec.model ? spec.model.trim() : null})
      `;
    }

    res.status(201).json({ message: `${specifications.length} specification(s) saved for ship.` });
  } catch (error) {
    console.error('Error saving ship specifications:', error);
    res.status(500).json({ error: 'Internal server error while saving specifications.' });
  }
});

// ─── POST /ships/:shipId/specifications/item — Add a single specification manually
router.post('/ships/:shipId/specifications/item', authenticateToken, async (req, res) => {
  try {
    const { shipId } = req.params;
    const { equipment, manufacturer, model } = req.body;

    if (!equipment || !equipment.trim()) {
      return res.status(400).json({ error: 'Equipment name is required.' });
    }

    const buyerProfile = await sql`SELECT id FROM buyers WHERE user_id = ${req.user.id}`;
    if (buyerProfile.length === 0) {
      return res.status(403).json({ error: 'Only registered buyers can add specifications.' });
    }
    const buyer_id = buyerProfile[0].id;

    const ship = await sql`SELECT id FROM buyer_ships WHERE id = ${shipId} AND buyer_id = ${buyer_id}`;
    if (ship.length === 0) {
      return res.status(404).json({ error: 'Ship not found.' });
    }

    const result = await sql`
      INSERT INTO buyer_specifications (buyer_id, ship_id, equipment, manufacturer, model)
      VALUES (${buyer_id}, ${shipId}, ${equipment.trim()}, ${manufacturer ? manufacturer.trim() : null}, ${model ? model.trim() : null})
      RETURNING id, equipment, manufacturer, model, created_at
    `;

    res.status(201).json(result[0]);
  } catch (error) {
    console.error('Error adding specification item:', error);
    res.status(500).json({ error: 'Internal server error while adding specification.' });
  }
});

// ─── PUT /ships/:shipId/specifications/:specId — Update single specification manually
router.put('/ships/:shipId/specifications/:specId', authenticateToken, async (req, res) => {
  try {
    const { shipId, specId } = req.params;
    const { equipment, manufacturer, model } = req.body;

    if (!equipment || !equipment.trim()) {
      return res.status(400).json({ error: 'Equipment name is required.' });
    }

    const buyerProfile = await sql`SELECT id FROM buyers WHERE user_id = ${req.user.id}`;
    if (buyerProfile.length === 0) {
      return res.status(403).json({ error: 'Only registered buyers can update specifications.' });
    }
    const buyer_id = buyerProfile[0].id;

    const spec = await sql`
      SELECT id FROM buyer_specifications
      WHERE id = ${specId} AND ship_id = ${shipId} AND buyer_id = ${buyer_id}
    `;
    if (spec.length === 0) {
      return res.status(404).json({ error: 'Specification not found.' });
    }

    const updated = await sql`
      UPDATE buyer_specifications
      SET equipment = ${equipment.trim()},
          manufacturer = ${manufacturer ? manufacturer.trim() : null},
          model = ${model ? model.trim() : null}
      WHERE id = ${specId} AND ship_id = ${shipId} AND buyer_id = ${buyer_id}
      RETURNING id, equipment, manufacturer, model, created_at
    `;

    res.json(updated[0]);
  } catch (error) {
    console.error('Error updating specification item:', error);
    res.status(500).json({ error: 'Internal server error while updating specification.' });
  }
});

// ─── DELETE /ships/:shipId/specifications/:specId — Delete single specification
router.delete('/ships/:shipId/specifications/:specId', authenticateToken, async (req, res) => {
  try {
    const { shipId, specId } = req.params;

    const buyerProfile = await sql`SELECT id FROM buyers WHERE user_id = ${req.user.id}`;
    if (buyerProfile.length === 0) {
      return res.status(403).json({ error: 'Only registered buyers can delete specifications.' });
    }
    const buyer_id = buyerProfile[0].id;

    const spec = await sql`
      SELECT id FROM buyer_specifications
      WHERE id = ${specId} AND ship_id = ${shipId} AND buyer_id = ${buyer_id}
    `;
    if (spec.length === 0) {
      return res.status(404).json({ error: 'Specification not found.' });
    }

    await sql`
      DELETE FROM buyer_specifications
      WHERE id = ${specId} AND ship_id = ${shipId} AND buyer_id = ${buyer_id}
    `;

    res.json({ message: 'Specification deleted successfully.' });
  } catch (error) {
    console.error('Error deleting specification item:', error);
    res.status(500).json({ error: 'Internal server error while deleting specification.' });
  }
});

// ─── GET /ships/:shipId/specifications — Get specs for a specific ship ────────
router.get('/ships/:shipId/specifications', authenticateToken, async (req, res) => {
  try {
    const { shipId } = req.params;

    const buyerProfile = await sql`SELECT id FROM buyers WHERE user_id = ${req.user.id}`;
    if (buyerProfile.length === 0) {
      return res.status(403).json({ error: 'Only registered buyers can view specifications.' });
    }
    const buyer_id = buyerProfile[0].id;

    // Verify ship belongs to this buyer
    const ship = await sql`SELECT id FROM buyer_ships WHERE id = ${shipId} AND buyer_id = ${buyer_id}`;
    if (ship.length === 0) {
      return res.status(404).json({ error: 'Ship not found.' });
    }

    const specs = await sql`
      SELECT id, equipment, manufacturer, model, created_at
      FROM buyer_specifications
      WHERE ship_id = ${shipId}
      ORDER BY id ASC
    `;

    res.json(specs);
  } catch (error) {
    console.error('Error fetching ship specifications:', error);
    res.status(500).json({ error: 'Internal server error while fetching specifications.' });
  }
});

// ─── GET /ships/:shipId/market-availability — Get market equipment & spare parts availability for a ship (JSON or CSV export)
router.get('/ships/:shipId/market-availability', authenticateToken, async (req, res) => {
  try {
    const { shipId } = req.params;
    const { format, type } = req.query; // format='csv' or default JSON; type='detailed' | 'summary'

    const buyerProfile = await sql`SELECT id FROM buyers WHERE user_id = ${req.user.id}`;
    if (buyerProfile.length === 0) {
      return res.status(403).json({ error: 'Only registered buyers can access ship market data.' });
    }
    const buyer_id = buyerProfile[0].id;

    // Verify ship belongs to this buyer
    const shipRows = await sql`
      SELECT id, ship_name, imo_number, ship_type, created_at
      FROM buyer_ships
      WHERE id = ${shipId} AND buyer_id = ${buyer_id}
    `;
    if (shipRows.length === 0) {
      return res.status(404).json({ error: 'Ship not found.' });
    }
    const ship = shipRows[0];

    // Fetch ship specifications
    const specs = await sql`
      SELECT id, equipment, manufacturer, model, created_at
      FROM buyer_specifications
      WHERE ship_id = ${shipId}
      ORDER BY id ASC
    `;

    // Fetch all market products from approved providers with stock > 0
    const marketProducts = await sql`
      SELECT p.*
      FROM products p
      JOIN providers pr ON p.provider_id = pr.id
      WHERE pr.frozen_at IS NULL
      ORDER BY p.category, p.product_name
    `;

    // Levenshtein & fuzzy match helpers
    const levenshtein = (a, b) => {
      if (!a.length) return b.length;
      if (!b.length) return a.length;
      const m = [];
      for (let i = 0; i <= b.length; i++) m[i] = [i];
      for (let j = 0; j <= a.length; j++) m[0][j] = j;
      for (let i = 1; i <= b.length; i++) {
        for (let j = 1; j <= a.length; j++) {
          if (b.charAt(i - 1) === a.charAt(j - 1)) m[i][j] = m[i - 1][j - 1];
          else m[i][j] = Math.min(m[i - 1][j - 1] + 1, Math.min(m[i][j - 1] + 1, m[i - 1][j] + 1));
        }
      }
      return m[b.length][a.length];
    };

    const fuzzyMatch = (str, pattern) => {
      if (!pattern) return true;
      if (!str) return false;
      const s = String(str).toLowerCase().trim();
      const p = pattern.toLowerCase().trim();
      if (!s || !p) return false;
      if (s === p) return true;
      if (s.includes(p) || p.includes(s) || joinedMatch(p, s)) return true;
      const sWords = s.split(/[\s-]+/).filter(Boolean);
      const pWords = p.split(/[\s-]+/).filter(Boolean);
      if (!sWords.length || !pWords.length) return false;
      return pWords.every(pw => sWords.some(sw => {
        if (sw === pw) return true;
        if (sw.includes(pw) || pw.includes(sw)) return true;
        if (pw.length <= 4) return false;
        return levenshtein(sw, pw) <= 1;
      }));
    };

    // Check if a product matches equipment type (category/product_name)
    const matchesEquipment = (p, spec) => {
      if (!spec.equipment) return true;
      return fuzzyMatch(p.category, spec.equipment) || fuzzyMatch(p.product_name, spec.equipment);
    };

    // Check if a product fully matches spec (equipment + manufacturer + model)
    const matchesSpecFull = (p, spec) => {
      if (!matchesEquipment(p, spec)) return false;
      if (spec.manufacturer && spec.manufacturer.trim()) {
        const brandMatch = fuzzyMatch(p.brand, spec.manufacturer) || fuzzyMatch(p.product_name, spec.manufacturer);
        if (!brandMatch) return false;
      }
      if (spec.model && spec.model.trim()) {
        const modelMatch = fuzzyMatch(p.model_number, spec.model) || fuzzyMatch(p.product_name, spec.model);
        if (!modelMatch) return false;
      }
      return true;
    };

    // Calculate matches per specification with 3-tier classification
    let totalMarketListings = 0;
    let totalMarketQuantity = 0;
    let equipmentWithStockCount = 0;

    const equipmentBreakdown = specs.map(spec => {
      // Tier 1: Fully compatible products (equipment + manufacturer + model match)
      const compatibleProducts = marketProducts.filter(p => matchesSpecFull(p, spec));
      // Tier 2: Equipment type matches but different manufacturer/model — ONLY 'Complete Set' items qualify as compatible alternatives
      const equipmentOnlyProducts = marketProducts.filter(p => {
        if (!matchesEquipment(p, spec)) return false;
        // Exclude products already in compatible list
        if (compatibleProducts.some(cp => cp.id === p.id)) return false;
        // Only 'Complete Set' items can appear as compatible alternatives
        const cat = (p.part_category || '').trim().toLowerCase();
        if (cat !== 'complete set') return false;
        return true;
      });

      const compatibleQty = compatibleProducts.reduce((acc, curr) => acc + (Number(curr.quantity) || 0), 0);
      const equipmentOnlyQty = equipmentOnlyProducts.reduce((acc, curr) => acc + (Number(curr.quantity) || 0), 0);

      // Determine compatibility status
      let compatibility_status;
      let compatibility_reason;
      if (compatibleProducts.length > 0) {
        compatibility_status = 'compatible';
        compatibility_reason = 'Compatible match found for your specifications';
        equipmentWithStockCount++;
      } else if (equipmentOnlyProducts.length > 0) {
        compatibility_status = 'incompatible';
        compatibility_reason = 'Equipment available in market but with different manufacturer/model than your ship specifications';
      } else {
        compatibility_status = 'not_available';
        compatibility_reason = 'Equipment is not available in MarineStockHub Marketplace';
      }

      totalMarketListings += compatibleProducts.length;
      totalMarketQuantity += compatibleQty;

      const formatProduct = (m) => ({
        id: m.id,
        product_name: m.product_name || m.category,
        part_number: m.part_number || '',
        brand: m.brand || '',
        model_number: m.model_number || '',
        category: m.category,
        quantity: Number(m.quantity) || 0,
        price: m.price || '0.00',
        location: m.location || '',
        service_type: m.service_type || 'Supply',
        department: m.department || ''
      });

      return {
        id: spec.id,
        equipment: spec.equipment,
        manufacturer: spec.manufacturer || '',
        model: spec.model || '',
        compatibility_status,
        compatibility_reason,
        available_listings_count: compatibleProducts.length,
        total_available_quantity: compatibleQty,
        equipment_only_listings_count: equipmentOnlyProducts.length,
        equipment_only_total_quantity: equipmentOnlyQty,
        status: compatibleQty > 0 ? 'In Stock' : (equipmentOnlyQty > 0 ? 'Available (Different Specs)' : 'Not Available in Market'),
        products: compatibleProducts.map(formatProduct),
        equipment_only_products: equipmentOnlyProducts.map(formatProduct)
      };
    });

    // Check if CSV export is requested
    if (format === 'csv') {
      const escapeCell = (val) => {
        if (val === null || val === undefined) return '""';
        return `"${String(val).replace(/"/g, '""')}"`;
      };

      let csvRows = [];
      const sanitizedShipName = (ship.ship_name || 'Ship').replace(/[^a-zA-Z0-9_-]/g, '_');

      if (type === 'summary') {
        const headers = [
          'Ship Name',
          'Ship IMO',
          'Ship Type',
          'Ship Equipment',
          'Specified Manufacturer',
          'Specified Model',
          'Compatibility Status',
          'Compatibility Reason',
          'Compatible Listings Count',
          'Compatible Total Quantity (Units)',
          'Alternative Listings Count (Different Specs)',
          'Alternative Total Quantity (Units)',
          'Market Availability Status'
        ];
        csvRows.push(headers.map(escapeCell).join(','));

        for (const eq of equipmentBreakdown) {
          csvRows.push([
            ship.ship_name,
            ship.imo_number || 'N/A',
            ship.ship_type || 'N/A',
            eq.equipment,
            eq.manufacturer || 'N/A',
            eq.model || 'N/A',
            eq.compatibility_status === 'compatible' ? 'COMPATIBLE' : (eq.compatibility_status === 'incompatible' ? 'DIFFERENT SPECS IN MARKET' : 'NOT AVAILABLE IN MARKET'),
            eq.compatibility_reason,
            eq.available_listings_count,
            eq.total_available_quantity,
            eq.equipment_only_listings_count,
            eq.equipment_only_total_quantity,
            eq.status
          ].map(escapeCell).join(','));
        }
      } else {
        // Detailed inventory CSV (default)
        const headers = [
          'Ship Name',
          'Ship IMO',
          'Ship Type',
          'Ship Equipment',
          'Specified Manufacturer',
          'Specified Model',
          'Compatibility Status',
          'Compatibility Reason',
          'Match Type',
          'Equipment Market Listings Count',
          'Equipment Total Units Available',
          'Market Part / Product Name',
          'Part Number',
          'Market Brand',
          'Market Model Number',
          'Available Quantity in Market',
          'Unit Price (USD)',
          'Stock Location',
          'Service Type',
          'Market Availability Status'
        ];
        csvRows.push(headers.map(escapeCell).join(','));

        for (const eq of equipmentBreakdown) {
          const compatStatusLabel = eq.compatibility_status === 'compatible' ? 'COMPATIBLE' : (eq.compatibility_status === 'incompatible' ? 'DIFFERENT SPECS IN MARKET' : 'NOT AVAILABLE IN MARKET');

          if (eq.products.length > 0) {
            // Compatible products
            for (const p of eq.products) {
              csvRows.push([
                ship.ship_name,
                ship.imo_number || 'N/A',
                ship.ship_type || 'N/A',
                eq.equipment,
                eq.manufacturer || 'N/A',
                eq.model || 'N/A',
                compatStatusLabel,
                eq.compatibility_reason,
                'Exact Compatible Match',
                eq.available_listings_count,
                eq.total_available_quantity,
                p.product_name,
                p.part_number || 'N/A',
                p.brand || 'N/A',
                p.model_number || 'N/A',
                p.quantity,
                p.price,
                p.location || 'N/A',
                p.service_type || 'Supply',
                'Compatible - Available in Market'
              ].map(escapeCell).join(','));
            }
          }

          if (eq.equipment_only_products.length > 0) {
            // Equipment-only products (different manufacturer/model)
            for (const p of eq.equipment_only_products) {
              csvRows.push([
                ship.ship_name,
                ship.imo_number || 'N/A',
                ship.ship_type || 'N/A',
                eq.equipment,
                eq.manufacturer || 'N/A',
                eq.model || 'N/A',
                compatStatusLabel,
                eq.compatibility_reason,
                'Alternative (Different Manufacturer/Model)',
                eq.equipment_only_listings_count,
                eq.equipment_only_total_quantity,
                p.product_name,
                p.part_number || 'N/A',
                p.brand || 'N/A',
                p.model_number || 'N/A',
                p.quantity,
                p.price,
                p.location || 'N/A',
                p.service_type || 'Supply',
                'Alternative - Different Specs Available'
              ].map(escapeCell).join(','));
            }
          }

          if (eq.products.length === 0 && eq.equipment_only_products.length === 0) {
            // Equipment has no listings at all in market
            csvRows.push([
              ship.ship_name,
              ship.imo_number || 'N/A',
              ship.ship_type || 'N/A',
              eq.equipment,
              eq.manufacturer || 'N/A',
              eq.model || 'N/A',
              'NOT AVAILABLE IN MARKET',
              'Equipment is not available in MarineStockHub Marketplace',
              'No Match',
              0,
              0,
              'No spare parts currently listed in market',
              'N/A',
              'N/A',
              'N/A',
              0,
              'N/A',
              'N/A',
              'N/A',
              'Not Available in Market'
            ].map(escapeCell).join(','));
          }
        }
      }

      const csvContent = csvRows.join('\r\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${sanitizedShipName}_market_inventory.csv"`);
      return res.status(200).send(csvContent);
    }

    // Return structured JSON
    res.json({
      ship,
      summary: {
        total_equipment: specs.length,
        equipment_with_stock: equipmentWithStockCount,
        equipment_incompatible: equipmentBreakdown.filter(e => e.compatibility_status === 'incompatible').length,
        equipment_not_available: equipmentBreakdown.filter(e => e.compatibility_status === 'not_available').length,
        equipment_out_of_stock: specs.length - equipmentWithStockCount,
        total_market_listings: totalMarketListings,
        total_market_quantity: totalMarketQuantity
      },
      equipment: equipmentBreakdown
    });
  } catch (error) {
    console.error('Error fetching ship market availability:', error);
    res.status(500).json({ error: 'Internal server error while fetching ship market data.' });
  }
});

export default router;


