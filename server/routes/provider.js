import { Router } from 'express';
import { sql } from '../db.js';
import { authenticateToken, optionalAuth } from '../middleware/auth.js';
import { validateCompanyEmail } from '../utils/emailValidator.js';
import jwt from 'jsonwebtoken';
import { getFreezeStatus, getSellerStockStatus } from '../utils/sellerActivity.js';
import { sendUnfreezeRequestAlert, sendQuotationEmail, sendSellerMessageToBuyer } from '../utils/email.js';
import { readComposedMail } from '../utils/composedMail.js';
import { maskEmail, maskSeller, sellerName, buyerName } from '../utils/maskEmail.js';
import { SUGGEST_FIELDS, rankSuggestions } from '../utils/suggestions.js';

const router = Router();

// ─── Frozen seller lock ─────────────────────────────────────────────────────────
// A frozen seller can sign in, but every seller endpoint except the freeze status and
// the reactivation request answers 423 until management reactivates the account.
// Buyer / public requests pass straight through.
const FROZEN_ALLOWED = new Set(['/freeze-status', '/unfreeze-request']);
router.use(async (req, res, next) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token || FROZEN_ALLOWED.has(req.path)) return next();
  let user;
  try { user = jwt.verify(token, process.env.JWT_SECRET); } catch { return next(); }
  if (user.role !== 'seller' && user.role !== 'provider') return next();
  try {
    const [p] = await sql`SELECT frozen_at FROM providers WHERE user_id = ${user.id}`;
    if (p?.frozen_at) {
      return res.status(423).json({ error: 'Your account is frozen due to inactivity. Request reactivation from MarineStockHub management to continue.', frozen: true });
    }
  } catch (err) {
    console.error('Freeze check failed:', err.message);
  }
  next();
});

router.get('/freeze-status', authenticateToken, async (req, res) => {
  try {
    const status = await getFreezeStatus(req.user.id);
    if (!status) return res.status(404).json({ error: 'Seller profile not found' });
    res.json(status);
  } catch (error) {
    console.error('Freeze status error:', error);
    res.status(500).json({ error: 'Failed to load account status' });
  }
});

router.post('/unfreeze-request', authenticateToken, async (req, res) => {
  try {
    const note = String(req.body?.note || '').trim().slice(0, 500) || null;
    const rows = await sql`
      UPDATE providers SET unfreeze_requested_at = NOW(), unfreeze_note = ${note}
      WHERE user_id = ${req.user.id} AND frozen_at IS NOT NULL
      RETURNING company_name
    `;
    if (rows.length === 0) return res.status(400).json({ error: 'Your account is not frozen.' });
    if (process.env.MANAGEMENT_NOTIFY_EMAIL) {
      sendUnfreezeRequestAlert({ to: process.env.MANAGEMENT_NOTIFY_EMAIL, username: req.user.username, companyName: rows[0].company_name, note })
        .catch(err => console.error('Unfreeze request alert failed:', err.message));
    }
    res.json({ message: 'Your reactivation request has been sent to MarineStockHub management. You will be notified by email once it is reviewed.', status: await getFreezeStatus(req.user.id) });
  } catch (error) {
    console.error('Unfreeze request error:', error);
    res.status(500).json({ error: 'Failed to send request' });
  }
});

// "Update Inventory" / "Update Stock Now": the seller confirms their stock is current.
// Updates both inventory_verified_at and all product updated_at timestamps so every record is current.
router.post('/inventory/confirm', authenticateToken, async (req, res) => {
  try {
    const rows = await sql`
      UPDATE providers SET inventory_verified_at = NOW(), inactivity_warned_at = NULL
      WHERE user_id = ${req.user.id}
      RETURNING id, inventory_verified_at
    `;
    if (rows.length === 0) return res.status(404).json({ error: 'Seller profile not found' });
    await sql`UPDATE products SET updated_at = NOW() WHERE provider_id = ${rows[0].id}`;
    const stockStatus = await getSellerStockStatus(req.user.id);
    res.json({
      message: 'Stock updated successfully.',
      inventoryVerifiedAt: rows[0].inventory_verified_at,
      stockStatus,
    });
  } catch (error) {
    console.error('Inventory confirm error:', error);
    res.status(500).json({ error: 'Failed to update inventory status' });
  }
});

// Check seller stock upload & daily freshness status
router.get('/stock-status', authenticateToken, async (req, res) => {
  try {
    const stockStatus = await getSellerStockStatus(req.user.id);
    if (!stockStatus) return res.status(404).json({ error: 'Seller profile not found' });
    res.json(stockStatus);
  } catch (error) {
    console.error('Stock status error:', error);
    res.status(500).json({ error: 'Failed to check stock status' });
  }
});

// Register provider company details + products
router.post('/register', authenticateToken, async (req, res) => {
  try {
    const {
      companyName,
      contactPerson,
      email,
      phone,
      address,
      city,
      country,
      description,
      paymentMode,
      products
    } = req.body;

    // Validate required fields
    if (!companyName || !contactPerson || !email || !phone || !address) {
      return res.status(400).json({ error: 'All company details are required' });
    }

    const emailValidation = validateCompanyEmail(email);
    if (!emailValidation.isValid) {
      return res.status(400).json({ error: emailValidation.error });
    }

    // Check if provider already exists for this user
    const existingProvider = await sql`
      SELECT id FROM providers WHERE user_id = ${req.user.id}
    `;
    if (existingProvider.length > 0) {
      return res.status(409).json({ error: 'Seller profile already exists for this user' });
    }

    // Insert provider
    const providerResult = await sql`
      INSERT INTO providers (user_id, company_name, contact_person, email, phone, address, city, country, description, payment_mode)
      VALUES (${req.user.id}, ${companyName}, ${contactPerson}, ${email}, ${phone}, ${address}, ${city || null}, ${country || null}, ${description || null}, ${paymentMode || 'pre-payment'})
      RETURNING id
    `;

    const providerId = providerResult[0].id;

    // Insert products if provided
    let insertedAny = false;
    if (products && Array.isArray(products) && products.length > 0) {
      for (const product of products) {
        const qty = Number(product.quantity) || 0;
        if (qty > 0) {
          insertedAny = true;
          await sql`
            INSERT INTO products (
              provider_id, product_name, category, brand, model_number, part_number, serial_number, manufactured_at, location, price, quantity, description, additional_info, media_link, equipment_condition, service_type, payment_mode, warranty
            )
            VALUES (
              ${providerId}, 
              ${product.productName || ''}, 
              ${product.category || ''}, 
              ${product.brand || null}, 
              ${product.modelNumber || null}, 
              ${product.partNumber || null}, 
              ${product.serialNumber || product.serial_number || null}, 
              ${product.manufacturedAt || null}, 
              ${product.location || null}, 
              ${product.price || 0}, 
              ${qty}, 
              ${product.description || null},
              ${product.additionalInfo || null},
              ${product.mediaLink || null},
              ${product.equipmentCondition || product.equipment_condition || 'New'},
              ${product.serviceType || 'Supply'},
              ${product.payment_mode || 'pre-payment'},
              ${product.warranty || null}
            )
          `;
        }
      }
    }

    if (insertedAny) {
      await sql`UPDATE providers SET has_uploaded_stock = TRUE, inventory_verified_at = NOW() WHERE id = ${providerId}`;
    }

    // Update user role to seller
    await sql`UPDATE users SET role = 'seller' WHERE id = ${req.user.id}`;

    res.status(201).json({
      message: 'Seller registration successful',
      sellerId: providerId,
      providerId
    });
  } catch (error) {
    console.error('Provider registration error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Bulk Insert Products for Provider
// ─── GET /suggestions — type-ahead for manual stock entry ───────────────────────
// Suggests values used by any seller's listings or any buyer's ship specifications.
// Resellers (wish list entry) are offered values from listings only.
// The word list is kept in memory for a minute so each keystroke doesn't scan the tables.
const SUGGEST_CACHE_MS = 60 * 1000;
let suggestCache = null;
function getSuggestRows() {
  if (!suggestCache || Date.now() - suggestCache.at > SUGGEST_CACHE_MS) {
    const rows = Promise.all([
      sql`SELECT category, brand, model_number, part_number, product_name, location, COUNT(*)::int AS uses
          FROM products GROUP BY 1, 2, 3, 4, 5, 6`,
      sql`SELECT equipment AS category, manufacturer AS brand, model AS model_number, COUNT(*)::int AS uses
          FROM buyer_specifications GROUP BY 1, 2, 3`,
    ]).then(([products, specs]) => ({ products, all: [...products, ...specs] }));
    const entry = { at: Date.now(), rows };
    suggestCache = entry;
    rows.catch(() => { if (suggestCache === entry) suggestCache = null; });
  }
  return suggestCache.rows;
}

router.get('/suggestions', authenticateToken, async (req, res) => {
  if (!['seller', 'provider', 'reseller'].includes(req.user.role)) {
    return res.status(403).json({ error: 'Suggestions are available for seller and reseller accounts only.' });
  }
  const { field, q } = req.query;
  if (!Object.hasOwn(SUGGEST_FIELDS, field)) return res.status(400).json({ error: 'Unknown field' });
  try {
    const rows = await getSuggestRows();
    res.json({ suggestions: rankSuggestions(req.user.role === 'reseller' ? rows.products : rows.all, field, String(q ?? '').slice(0, 100), req.query) });
  } catch (error) {
    console.error('Suggestions error:', error);
    res.status(500).json({ error: 'Failed to load suggestions' });
  }
});

router.post('/bulk-products', authenticateToken, async (req, res) => {
  try {
    const { products, department } = req.body;
    
    if (!products || !Array.isArray(products) || products.length === 0) {
      return res.status(400).json({ error: 'No valid products provided' });
    }

    // Get provider profile for this user
    const existingProvider = await sql`
      SELECT id FROM providers WHERE user_id = ${req.user.id}
    `;

    if (existingProvider.length === 0) {
      return res.status(404).json({ error: 'Seller profile not found' });
    }

    const providerId = existingProvider[0].id;

    let insertedCount = 0;
    let skippedCount = 0;
    for (const p of products) {
      const qty = Number(p.quantity) || 0;
      if (qty > 0) {
        await sql`
          INSERT INTO products (
            provider_id, product_name, category, brand, model_number, part_number, serial_number, manufactured_at, location, price, quantity, description, additional_info, media_link, equipment_condition, service_type, payment_mode, department, warranty, part_category
          )
          VALUES (
            ${providerId}, 
            ${p.productName || ''}, 
            ${p.category || ''}, 
            ${p.brand || null}, 
            ${p.modelNumber || null}, 
            ${p.partNumber || null}, 
            ${p.serialNumber || p.serial_number || null}, 
            ${p.manufacturedAt || null}, 
            ${p.location || null}, 
            ${p.price || 0}, 
            ${qty}, 
            ${p.description || null},
            ${p.additionalInfo || null},
            ${p.mediaLink || null},
            ${p.equipmentCondition || p.equipment_condition || 'New'},
            ${p.serviceType || p.service_type || 'Supply'},
            ${p.payment_mode || 'pre-payment'},
            ${department || null},
            ${p.warranty || null},
            ${p.part_category || p.partCategory || 'Spare Part'}
          )
        `;
        insertedCount++;
      } else {
        skippedCount++;
      }
    }

    if (insertedCount > 0) {
      await sql`
        UPDATE providers
        SET has_uploaded_stock = TRUE,
            inventory_verified_at = COALESCE(inventory_verified_at, NOW())
        WHERE id = ${providerId}
      `;
    }

    res.status(201).json({
      message: `Successfully added ${insertedCount} products.${skippedCount > 0 ? ` Skipped ${skippedCount} with zero/missing stock.` : ''}`,
      insertedCount,
      skippedCount
    });
  } catch (error) {
    console.error('Bulk insert error:', error);
    res.status(500).json({ error: 'Internal server error processing bulk insert' });
  }
});

// Get seller profile
router.get('/profile', authenticateToken, async (req, res) => {
  try {
    const providers = await sql`
      SELECT * FROM providers WHERE user_id = ${req.user.id}
    `;

    if (providers.length === 0) {
      return res.status(404).json({ error: 'Seller profile not found' });
    }

    const provider = providers[0];

    // Get products for this seller
    const products = await sql`
      SELECT * FROM products WHERE provider_id = ${provider.id}
    `;

    const stockStatus = await getSellerStockStatus(req.user.id);

    res.json({ seller: provider, provider, products, stockStatus });
  } catch (error) {
    console.error('Profile fetch error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// The stock list is open to visitors, so only what the marketplace table shows leaves the
// server. Signed-in buyers and resellers also get the seller's number and
// masked email addresses, never who the seller is: enquiries are mailed by the server.
const PUBLIC_PRODUCT_FIELDS = [
  'id', 'provider_id', 'product_name', 'category', 'part_category', 'brand', 'model_number', 'part_number',
  'location', 'quantity', 'service_type', 'payment_mode', 'equipment_condition', 'warranty',
  'created_at', 'updated_at', 'last_updated', 'relevance_score',
];
const publicProduct = (p) => Object.fromEntries(PUBLIC_PRODUCT_FIELDS.filter(f => f in p).map(f => [f, p[f]]));
const productsFor = (user, products) => {
  if (user?.role === 'buyer') return products.map(maskSeller);
  if (user?.role === 'reseller') {
    return products.map(p => maskSeller({ ...publicProduct(p), provider_email: p.provider_email, provider_secondary_email: p.provider_secondary_email }));
  }
  return products.map(publicProduct);
};

// Fuzzy search products (typo-tolerant, like Elasticsearch)
router.get('/products/search', optionalAuth, async (req, res) => {
  try {
    const { q } = req.query;
    
    if (!q || q.trim().length === 0) {
      return res.json({ products: [], suggestions: [] });
    }

    const searchTerm = q.trim().toLowerCase();
    const similarityThreshold = 0.15; // Lower = more lenient fuzzy matching

    // Set the similarity threshold for this session
    await sql`SELECT set_limit(${similarityThreshold})`;

    // Fuzzy search using pg_trgm similarity across multiple fields
    // Results are ranked by the best similarity score across all searched fields
    const products = await sql`
      SELECT p.*, pr.email as provider_email, pr.secondary_email as provider_secondary_email, COALESCE(p.payment_mode, pr.payment_mode) AS payment_mode,
             GREATEST(p.updated_at, pr.inventory_verified_at) AS last_updated,
             GREATEST(
               COALESCE(similarity(LOWER(p.product_name), ${searchTerm}), 0),
               COALESCE(similarity(LOWER(COALESCE(p.part_number, '')), ${searchTerm}), 0),
               COALESCE(similarity(LOWER(COALESCE(p.brand, '')), ${searchTerm}), 0),
               COALESCE(similarity(LOWER(COALESCE(p.category, '')), ${searchTerm}), 0)
             ) AS relevance_score
      FROM products p
      JOIN providers pr ON p.provider_id = pr.id
      WHERE pr.frozen_at IS NULL AND (
        LOWER(p.product_name) % ${searchTerm}
        OR LOWER(COALESCE(p.part_number, '')) % ${searchTerm}
        OR LOWER(COALESCE(p.brand, '')) % ${searchTerm}
        OR LOWER(COALESCE(p.category, '')) % ${searchTerm}
        OR LOWER(p.product_name) ILIKE ${'%' + searchTerm + '%'}
        OR LOWER(COALESCE(p.part_number, '')) ILIKE ${'%' + searchTerm + '%'}
      )
      ORDER BY relevance_score DESC, p.product_name ASC
      LIMIT 100
    `;

    // Build unique autocomplete suggestions from matched product names
    const suggestionSet = new Set();
    for (const p of products) {
      if (suggestionSet.size >= 8) break;
      suggestionSet.add(p.product_name);
    }
    const suggestions = [...suggestionSet];

    // Determine "did you mean" — find the best matching product name if input is fuzzy
    let didYouMean = null;
    if (products.length > 0) {
      const topProduct = products[0];
      const topName = topProduct.product_name.toLowerCase();
      // Only show "did you mean" if the search term is clearly different from the match
      if (!topName.includes(searchTerm) && !searchTerm.includes(topName) && topProduct.relevance_score < 0.8) {
        didYouMean = topProduct.product_name;
      }
    }

    res.json({ products: productsFor(req.user, products), suggestions, didYouMean });
  } catch (error) {
    console.error('Fuzzy search error:', error);
    res.status(500).json({ error: 'Internal server error during search' });
  }
});

// Get all products (public; seller details for signed-in buyers only)
router.get('/products', optionalAuth, async (req, res) => {
  try {
    const products = await sql`
      SELECT p.*, pr.email as provider_email, pr.secondary_email as provider_secondary_email, COALESCE(p.payment_mode, pr.payment_mode) AS payment_mode,
             GREATEST(p.updated_at, pr.inventory_verified_at) AS last_updated
      FROM products p
      JOIN providers pr ON p.provider_id = pr.id
      WHERE pr.frozen_at IS NULL
      ORDER BY p.created_at DESC
    `;

    res.json({ products: productsFor(req.user, products) });
  } catch (error) {
    console.error('Products fetch error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Get provider inquiries
router.get('/inquiries', authenticateToken, async (req, res) => {
  try {
    const existingProvider = await sql`
      SELECT id FROM providers WHERE user_id = ${req.user.id}
    `;

    if (existingProvider.length === 0) {
      return res.status(404).json({ error: 'Seller profile not found' });
    }

    const providerId = existingProvider[0].id;

    const inquiries = await sql`
      SELECT i.*, 
             p.product_name, p.part_number, p.category, p.brand, p.model_number, p.equipment_condition, p.quantity,
             b.ship_type, b.email as buyer_email
      FROM inquiries i
      LEFT JOIN products p ON i.product_id = p.id
      JOIN buyers b ON i.buyer_id = b.id
      WHERE i.provider_id = ${providerId}
      ORDER BY i.created_at DESC
    `;

    // Who the buyer is, which vessel it is for and the buyer's Bcc list are private to the buyer
    res.json(inquiries.map(({ bcc, vessel_name, ...i }) => ({
      ...i, buyer_name: buyerName(i.buyer_id), buyer_email: maskEmail(i.buyer_email),
    })));
  } catch (error) {
    console.error('Inquiries fetch error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Mail the seller's quotation to the buyer, for a bulk enquiry (mail_ref) or a single one (inquiry_id)
router.post('/inquiries/quotation', authenticateToken, async (req, res) => {
  try {
    const mailRef = String(req.body.mail_ref || '').trim();
    const inquiryId = mailRef ? null : Number(req.body.inquiry_id);
    if (!mailRef && !(Number.isInteger(inquiryId) && inquiryId > 0)) return res.status(400).json({ error: 'Invalid inquiry.' });
    const intro = String(req.body.intro || '').trim();
    const closing = String(req.body.closing || '').trim();
    const mail = readComposedMail({ ...req.body, body: `${intro}\n${closing}` });
    if (mail.error) return res.status(400).json({ error: mail.error });

    // Only enquiries sent to this seller; items and recipient come from the database
    const rows = await sql`
      SELECT i.id, i.item_details, p.product_name, p.part_number, p.category, p.brand, p.model_number,
             p.equipment_condition, p.quantity, i.buyer_id, i.provider_id, b.email AS buyer_email, pr.email AS seller_email
      FROM inquiries i
      JOIN providers pr ON pr.id = i.provider_id
      JOIN buyers b ON b.id = i.buyer_id
      LEFT JOIN products p ON p.id = i.product_id
      WHERE (i.mail_ref = ${mailRef || null}::text OR i.id = ${inquiryId}::int) AND pr.user_id = ${req.user.id}
      ORDER BY i.id
    `;
    if (rows.length === 0) return res.status(404).json({ error: 'This inquiry is no longer available.' });

    const items = rows.map(({ item_details, ...row }) => ({
      ...row, ...item_details, unit_cost: String(req.body.costs?.[row.id] ?? '').trim().slice(0, 100),
    }));
    if (!items.some(i => i.unit_cost)) return res.status(400).json({ error: 'Please enter a unit cost for at least one item.' });

    try {
      await sendQuotationEmail({ to: rows[0].buyer_email, sellerEmail: rows[0].seller_email, cc: mail.cc, bcc: mail.bcc, subject: mail.subject, intro, closing, items, mailRef, parties: `${sellerName(rows[0].provider_id)} to ${buyerName(rows[0].buyer_id)}` });
    } catch (mailErr) {
      console.error('Quotation email failed:', mailErr.message);
      return res.status(502).json({ error: 'The quotation could not be sent. Please try again later.' });
    }
    res.json({ message: 'Quotation sent.' });
  } catch (error) {
    console.error('Quotation error:', error);
    res.status(500).json({ error: 'Internal server error while sending the quotation.' });
  }
});

// Mail a follow-up written by the seller to the buyer of one of the seller's inquiries
router.post('/inquiries/message', authenticateToken, async (req, res) => {
  try {
    const inquiryId = Number(req.body.inquiry_id);
    if (!Number.isInteger(inquiryId) || inquiryId <= 0) return res.status(400).json({ error: 'Invalid inquiry.' });
    const mail = readComposedMail(req.body);
    if (mail.error) return res.status(400).json({ error: mail.error });

    const [inquiry] = await sql`
      SELECT i.buyer_id, i.provider_id, i.mail_ref, b.email AS buyer_email, pr.email AS seller_email
      FROM inquiries i JOIN providers pr ON pr.id = i.provider_id JOIN buyers b ON b.id = i.buyer_id
      WHERE i.id = ${inquiryId} AND pr.user_id = ${req.user.id}
    `;
    if (!inquiry) return res.status(404).json({ error: 'This inquiry is no longer available.' });

    try {
      await sendSellerMessageToBuyer({ ...mail, to: inquiry.buyer_email, sellerEmail: inquiry.seller_email, mailRef: inquiry.mail_ref, parties: `${sellerName(inquiry.provider_id)} to ${buyerName(inquiry.buyer_id)}` });
    } catch (mailErr) {
      console.error('Seller follow-up failed:', mailErr.message);
      return res.status(502).json({ error: 'The email could not be sent. Please try again later.' });
    }
    res.json({ message: 'Email sent.' });
  } catch (error) {
    console.error('Seller follow-up error:', error);
    res.status(500).json({ error: 'Internal server error while sending the email.' });
  }
});

// Update inquiry status
router.put('/inquiries/:id/status', authenticateToken, async (req, res) => {
  try {
    const inquiryId = req.params.id;
    const { status } = req.body; // 'accepted' or 'rejected'
    
    if (!['accepted', 'rejected'].includes(status)) {
      return res.status(400).json({ error: 'Invalid status' });
    }

    const existingProvider = await sql`
      SELECT id FROM providers WHERE user_id = ${req.user.id}
    `;

    if (existingProvider.length === 0) {
      return res.status(404).json({ error: 'Seller profile not found' });
    }
    const providerId = existingProvider[0].id;

    // Verify this inquiry belongs to this provider
    const inquiryQuery = await sql`
      SELECT id FROM inquiries WHERE id = ${inquiryId} AND provider_id = ${providerId}
    `;
    if (inquiryQuery.length === 0) {
      return res.status(403).json({ error: 'Not authorized for this inquiry' });
    }

    await sql`
      UPDATE inquiries 
      SET status = ${status}
      WHERE id = ${inquiryId}
    `;

    res.json({ message: `Inquiry marked as ${status}` });
  } catch (error) {
    console.error('Inquiry status update error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Update a single product
router.put('/products/:id', authenticateToken, async (req, res) => {
  try {
    const productId = req.params.id;
    const {
      product_name, category, brand, model_number,
      part_number, manufactured_at, location, price,
      quantity, description, additional_info, media_link
    } = req.body;

    // Get provider for this user
    const existingProvider = await sql`
      SELECT id FROM providers WHERE user_id = ${req.user.id}
    `;
    if (existingProvider.length === 0) {
      return res.status(404).json({ error: 'Seller profile not found' });
    }
    const providerId = existingProvider[0].id;

    // Verify product belongs to this provider
    const productQuery = await sql`
      SELECT id FROM products WHERE id = ${productId} AND provider_id = ${providerId}
    `;
    if (productQuery.length === 0) {
      return res.status(403).json({ error: 'Not authorized to edit this product' });
    }

    await sql`
      UPDATE products SET
        product_name = ${product_name},
        category = ${category},
        brand = ${brand || null},
        model_number = ${model_number || null},
        part_number = ${part_number || null},
        serial_number = ${req.body.serial_number || req.body.serialNumber || null},
        manufactured_at = ${manufactured_at || null},
        location = ${location || null},
        price = ${price},
        quantity = ${quantity || 0},
        description = ${description || null},
        additional_info = ${additional_info || null},
        media_link = ${media_link || null},
        equipment_condition = ${req.body.equipment_condition || req.body.equipmentCondition || 'New'},
        service_type = ${req.body.service_type || 'Supply'},
        payment_mode = ${req.body.payment_mode || 'pre-payment'},
        warranty = ${req.body.warranty || null},
        part_category = ${req.body.part_category || req.body.partCategory || 'Spare Part'},
        department = ${req.body.department || null},
        updated_at = NOW()
      WHERE id = ${productId}
    `;

    res.json({ message: 'Product updated successfully' });
  } catch (error) {
    console.error('Product update error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Delete a single product
router.delete('/products/:id', authenticateToken, async (req, res) => {
  try {
    const productId = req.params.id;
    // Get provider for this user
    const existingProvider = await sql`SELECT id FROM providers WHERE user_id = ${req.user.id}`;
    if (existingProvider.length === 0) return res.status(404).json({ error: 'Seller profile not found' });
    const providerId = existingProvider[0].id;

    // Verify product belongs to this provider
    const productQuery = await sql`SELECT id FROM products WHERE id = ${productId} AND provider_id = ${providerId}`;
    if (productQuery.length === 0) return res.status(403).json({ error: 'Not authorized to delete this product' });

    await sql`DELETE FROM products WHERE id = ${productId}`;
    res.json({ message: 'Product deleted successfully' });
  } catch (error) {
    console.error('Product delete error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Bulk update service type
router.post('/products/bulk-update-service-type', authenticateToken, async (req, res) => {
  try {
    const { ids, serviceType } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) return res.status(400).json({ error: 'No product IDs provided' });
    if (!serviceType) return res.status(400).json({ error: 'Service Type is required' });

    const existingProvider = await sql`SELECT id FROM providers WHERE user_id = ${req.user.id}`;
    if (existingProvider.length === 0) return res.status(404).json({ error: 'Seller profile not found' });
    const providerId = existingProvider[0].id;

    await sql`UPDATE products SET service_type = ${serviceType}, updated_at = NOW() WHERE id = ANY(${ids}) AND provider_id = ${providerId}`;

    res.json({ message: 'Products updated successfully' });
  } catch (error) {
    console.error('Bulk update error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Bulk update payment mode
router.post('/products/bulk-update-payment-mode', authenticateToken, async (req, res) => {
  try {
    const { ids, paymentMode } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) return res.status(400).json({ error: 'No product IDs provided' });
    if (!paymentMode) return res.status(400).json({ error: 'Payment mode is required' });

    const existingProvider = await sql`SELECT id FROM providers WHERE user_id = ${req.user.id}`;
    if (existingProvider.length === 0) return res.status(404).json({ error: 'Seller profile not found' });
    const providerId = existingProvider[0].id;

    await sql`UPDATE products SET payment_mode = ${paymentMode}, updated_at = NOW() WHERE id = ANY(${ids}) AND provider_id = ${providerId}`;

    res.json({ message: 'Products updated successfully' });
  } catch (error) {
    console.error('Bulk update payment mode error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Bulk update equipment condition
router.post('/products/bulk-update-condition', authenticateToken, async (req, res) => {
  try {
    const { ids, condition } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) return res.status(400).json({ error: 'No product IDs provided' });
    if (!condition) return res.status(400).json({ error: 'Equipment condition is required' });

    const existingProvider = await sql`SELECT id FROM providers WHERE user_id = ${req.user.id}`;
    if (existingProvider.length === 0) return res.status(404).json({ error: 'Seller profile not found' });
    const providerId = existingProvider[0].id;

    await sql`UPDATE products SET equipment_condition = ${condition}, updated_at = NOW() WHERE id = ANY(${ids}) AND provider_id = ${providerId}`;

    res.json({ message: 'Products updated successfully' });
  } catch (error) {
    console.error('Bulk update condition error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// "Apply all": set one column to the same value on many of the seller's products
const oneOf = (...options) => (v) => options.includes(v);
const textUpTo = (max) => (v) => v.length <= max;
const APPLY_ALL = {
  warranty:            { ok: textUpTo(100), run: (v, ids, pid) => sql`UPDATE products SET warranty = ${v}, updated_at = NOW() WHERE id = ANY(${ids}) AND provider_id = ${pid} RETURNING id` },
  location:            { ok: textUpTo(255), run: (v, ids, pid) => sql`UPDATE products SET location = ${v}, updated_at = NOW() WHERE id = ANY(${ids}) AND provider_id = ${pid} RETURNING id` },
  quantity:            { ok: (v) => /^[1-9]\d{0,8}$/.test(v), run: (v, ids, pid) => sql`UPDATE products SET quantity = ${Number(v)}, updated_at = NOW() WHERE id = ANY(${ids}) AND provider_id = ${pid} RETURNING id` },
  manufactured_at:     { ok: oneOf('Yes', 'No'), run: (v, ids, pid) => sql`UPDATE products SET manufactured_at = ${v}, updated_at = NOW() WHERE id = ANY(${ids}) AND provider_id = ${pid} RETURNING id` },
  service_type:        { ok: oneOf('Supply', 'Supply and Service'), run: (v, ids, pid) => sql`UPDATE products SET service_type = ${v}, updated_at = NOW() WHERE id = ANY(${ids}) AND provider_id = ${pid} RETURNING id` },
  payment_mode:        { ok: oneOf('pre-payment', 'credit'), run: (v, ids, pid) => sql`UPDATE products SET payment_mode = ${v}, updated_at = NOW() WHERE id = ANY(${ids}) AND provider_id = ${pid} RETURNING id` },
  equipment_condition: { ok: oneOf('New', 'Refurbished'), run: (v, ids, pid) => sql`UPDATE products SET equipment_condition = ${v}, updated_at = NOW() WHERE id = ANY(${ids}) AND provider_id = ${pid} RETURNING id` },
  part_category:       { ok: oneOf('Spare Part', 'Complete Set'), run: (v, ids, pid) => sql`UPDATE products SET part_category = ${v}, updated_at = NOW() WHERE id = ANY(${ids}) AND provider_id = ${pid} RETURNING id` },
  department:          { ok: textUpTo(255), run: (v, ids, pid) => sql`UPDATE products SET department = ${v}, updated_at = NOW() WHERE id = ANY(${ids}) AND provider_id = ${pid} RETURNING id` },
  category:            { ok: textUpTo(100), run: (v, ids, pid) => sql`UPDATE products SET category = ${v}, updated_at = NOW() WHERE id = ANY(${ids}) AND provider_id = ${pid} RETURNING id` },
  brand:               { ok: textUpTo(100), run: (v, ids, pid) => sql`UPDATE products SET brand = ${v}, updated_at = NOW() WHERE id = ANY(${ids}) AND provider_id = ${pid} RETURNING id` },
  model_number:        { ok: textUpTo(100), run: (v, ids, pid) => sql`UPDATE products SET model_number = ${v}, updated_at = NOW() WHERE id = ANY(${ids}) AND provider_id = ${pid} RETURNING id` },
  product_name:        { ok: textUpTo(255), run: (v, ids, pid) => sql`UPDATE products SET product_name = ${v}, updated_at = NOW() WHERE id = ANY(${ids}) AND provider_id = ${pid} RETURNING id` },
};

router.post('/products/apply-all', authenticateToken, async (req, res) => {
  try {
    const { ids, field } = req.body;
    const value = String(req.body.value ?? '').trim();
    if (!Array.isArray(ids) || ids.length === 0) return res.status(400).json({ error: 'No product IDs provided' });
    const column = Object.hasOwn(APPLY_ALL, field) ? APPLY_ALL[field] : null;
    if (!column) return res.status(400).json({ error: 'This column cannot be filled for all rows' });
    if (!value || !column.ok(value)) return res.status(400).json({ error: 'Please enter a valid value' });

    const [provider] = await sql`SELECT id FROM providers WHERE user_id = ${req.user.id}`;
    if (!provider) return res.status(404).json({ error: 'Seller profile not found' });

    const updated = await column.run(value, ids, provider.id);
    res.json({ updatedCount: updated.length });
  } catch (error) {
    console.error('Apply all error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ─── Sold items ─────────────────────────────────────────────────────────────────
// Marks stock as sold: lowers the quantity, or removes the listing once none are left.
// One statement, all or nothing, so stock and sales history can't drift apart.
router.post('/products/sold', authenticateToken, async (req, res) => {
  try {
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    const isCount = (n) => Number.isInteger(n) && n > 0 && n <= 2147483647;
    if (items.length === 0) return res.status(400).json({ error: 'No items selected' });
    if (!items.every(i => isCount(i?.id) && isCount(i?.quantity)) || new Set(items.map(i => i.id)).size !== items.length) {
      return res.status(400).json({ error: 'Please enter a valid sold quantity for every item' });
    }
    const [provider] = await sql`SELECT id FROM providers WHERE user_id = ${req.user.id}`;
    if (!provider) return res.status(404).json({ error: 'Seller profile not found' });

    const sold = await sql`
      WITH wanted AS (
        SELECT * FROM unnest(${items.map(i => i.id)}::int[], ${items.map(i => i.quantity)}::int[]) AS t(id, sold)
      ), stock AS (
        SELECT p.id, p.provider_id, w.sold, to_jsonb(p) AS snapshot
        FROM products p JOIN wanted w ON w.id = p.id
        WHERE p.provider_id = ${provider.id} AND w.sold <= GREATEST(COALESCE(p.quantity, 0), 1)
        FOR UPDATE OF p
      ), sale AS (
        INSERT INTO product_sales (provider_id, product_id, quantity, snapshot)
        SELECT provider_id, id, sold, snapshot FROM stock
        WHERE (SELECT COUNT(*) FROM stock) = (SELECT COUNT(*) FROM wanted)
        RETURNING product_id, quantity
      ), reduced AS (
        UPDATE products p SET quantity = p.quantity - s.quantity, updated_at = NOW()
        FROM sale s WHERE p.id = s.product_id AND COALESCE(p.quantity, 0) > s.quantity
      ), removed AS (
        DELETE FROM products p USING sale s WHERE p.id = s.product_id AND COALESCE(p.quantity, 0) <= s.quantity
      )
      SELECT product_id, quantity FROM sale
    `;
    if (sold.length === 0) {
      return res.status(409).json({ error: 'Your stock has changed since this page was opened. Refresh and try again.' });
    }
    res.json({ sold });
  } catch (error) {
    console.error('Mark as sold error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/sales', authenticateToken, async (req, res) => {
  try {
    const sales = await sql`
      SELECT s.id, s.product_id, s.quantity, s.sold_at,
             s.snapshot->>'category' AS equipment, s.snapshot->>'brand' AS manufacturer,
             s.snapshot->>'model_number' AS model, s.snapshot->>'product_name' AS part_name,
             s.snapshot->>'part_number' AS part_number, s.snapshot->>'serial_number' AS serial_number,
             s.snapshot->>'part_category' AS part_category, s.snapshot->>'equipment_condition' AS condition,
             s.snapshot->>'department' AS department, s.snapshot->>'location' AS location
      FROM product_sales s JOIN providers p ON p.id = s.provider_id
      WHERE p.user_id = ${req.user.id}
      ORDER BY s.sold_at DESC, s.id DESC
    `;
    res.json({ sales });
  } catch (error) {
    console.error('Sales history error:', error);
    res.status(500).json({ error: 'Failed to load sold items' });
  }
});

// Undo a sale: the quantity goes back on the listing, or the listing is restored as it was
router.delete('/sales/:id', authenticateToken, async (req, res) => {
  try {
    if (!/^\d{1,9}$/.test(req.params.id)) return res.status(400).json({ error: 'Invalid sale' });
    const [undone] = await sql`
      WITH sale AS (
        DELETE FROM product_sales s USING providers pr
        WHERE s.id = ${req.params.id}::int AND pr.id = s.provider_id AND pr.user_id = ${req.user.id}
        RETURNING s.provider_id, s.product_id, s.quantity, s.snapshot
      ), returned AS (
        UPDATE products p SET quantity = COALESCE(p.quantity, 0) + s.quantity, updated_at = NOW()
        FROM sale s WHERE p.id = s.product_id AND p.provider_id = s.provider_id
        RETURNING p.id
      ), restored AS (
        INSERT INTO products
        SELECT (jsonb_populate_record(NULL::products, s.snapshot || jsonb_build_object('quantity', s.quantity, 'updated_at', NOW()))).*
        FROM sale s WHERE NOT EXISTS (SELECT 1 FROM returned)
      )
      SELECT product_id FROM sale
    `;
    if (!undone) return res.status(404).json({ error: 'This sale was already undone' });
    res.json({ message: 'Sale undone' });
  } catch (error) {
    console.error('Undo sale error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Delete bulk products
router.post('/products/bulk-delete', authenticateToken, async (req, res) => {
  try {
    const { ids } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) return res.status(400).json({ error: 'No product IDs provided' });

    const existingProvider = await sql`SELECT id FROM providers WHERE user_id = ${req.user.id}`;
    if (existingProvider.length === 0) return res.status(404).json({ error: 'Seller profile not found' });
    const providerId = existingProvider[0].id;

    await sql`DELETE FROM products WHERE id = ANY(${ids}) AND provider_id = ${providerId}`;
    res.json({ message: 'Products deleted successfully' });
  } catch (error) {
    console.error('Bulk delete error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Bulk update multiple products
router.post('/products/bulk-update', authenticateToken, async (req, res) => {
  try {
    const { products } = req.body;
    if (!Array.isArray(products) || products.length === 0) return res.status(400).json({ error: 'No products provided' });

    const existingProvider = await sql`SELECT id FROM providers WHERE user_id = ${req.user.id}`;
    if (existingProvider.length === 0) return res.status(404).json({ error: 'Seller profile not found' });
    const providerId = existingProvider[0].id;

    for (const p of products) {
      if (!p.id || String(p.id).startsWith('temp_')) {
        await sql`
          INSERT INTO products (
            provider_id, product_name, category, brand, model_number, part_number, serial_number, manufactured_at, location, price, quantity, description, additional_info, media_link, equipment_condition, service_type, payment_mode, warranty, part_category, department
          )
          VALUES (
            ${providerId}, 
            ${p.product_name || ''}, 
            ${p.category || ''}, 
            ${p.brand || null}, 
            ${p.model_number || null}, 
            ${p.part_number || null}, 
            ${p.serial_number || p.serialNumber || null}, 
            ${p.manufactured_at || null}, 
            ${p.location || null}, 
            ${p.price || 0}, 
            ${p.quantity || 0}, 
            ${p.description || null}, 
            ${p.additional_info || null}, 
            ${p.media_link || null}, 
            ${p.equipment_condition || 'New'}, 
            ${p.service_type || 'Supply'}, 
            ${p.payment_mode || 'pre-payment'}, 
            ${p.warranty || null},
            ${p.part_category || p.partCategory || 'Spare Part'},
            ${p.department || null}
          )
        `;
      } else {
        await sql`
          UPDATE products SET
            product_name = ${p.product_name},
            category = ${p.category},
            brand = ${p.brand || null},
            model_number = ${p.model_number || null},
            part_number = ${p.part_number || null},
            serial_number = ${p.serial_number || p.serialNumber || null},
            manufactured_at = ${p.manufactured_at || null},
            location = ${p.location || null},
            price = ${p.price || 0},
            quantity = ${p.quantity || 0},
            description = ${p.description || null},
            additional_info = ${p.additional_info || null},
            media_link = ${p.media_link || null},
            equipment_condition = ${p.equipment_condition || 'New'},
            service_type = ${p.service_type || 'Supply'},
            payment_mode = ${p.payment_mode || 'pre-payment'},
            warranty = ${p.warranty || null},
            part_category = ${p.part_category || p.partCategory || 'Spare Part'},
            department = ${p.department || null},
            updated_at = NOW()
          WHERE id = ${p.id} AND provider_id = ${providerId}
        `;
      }
    }
    
    if (products.some(p => !p.id || String(p.id).startsWith('temp_'))) {
      await sql`
        UPDATE providers
        SET has_uploaded_stock = TRUE,
            inventory_verified_at = COALESCE(inventory_verified_at, NOW())
        WHERE id = ${providerId}
      `;
    }

    res.json({ message: 'Products updated successfully' });
  } catch (error) {
    console.error('Bulk update error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Delete all products
router.delete('/products', authenticateToken, async (req, res) => {
  try {
    const existingProvider = await sql`SELECT id FROM providers WHERE user_id = ${req.user.id}`;
    if (existingProvider.length === 0) return res.status(404).json({ error: 'Seller profile not found' });
    const providerId = existingProvider[0].id;

    await sql`DELETE FROM products WHERE provider_id = ${providerId}`;
    res.json({ message: 'All products deleted successfully' });
  } catch (error) {
    console.error('Delete all error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ─── GET /intelligence — Seller Intelligence ────────────────────────────────────
// Stock totals for this seller plus, for every Equipment / Manufacturer / Model the
// seller stocks, how many buyer vessels have it installed ("live ships") and how much
// of the same thing the whole marketplace holds.
// Matching is on normalised text (case, spaces and punctuation ignored): same
// manufacturer + same model number. When the seller left the model blank, equipment
// name is used in its place.
router.get('/intelligence', authenticateToken, async (req, res) => {
  try {
    const providerRows = await sql`SELECT id FROM providers WHERE user_id = ${req.user.id}`;
    if (providerRows.length === 0) return res.status(403).json({ error: 'Only registered sellers can view Seller Intelligence.' });
    const providerId = providerRows[0].id;

    const [marketProducts, specs] = await Promise.all([
      sql`SELECT p.id, p.provider_id, p.product_name, p.part_number, p.category, p.brand, p.model_number, p.quantity, p.equipment_condition, p.part_category
          FROM products p JOIN providers pr ON pr.id = p.provider_id
          WHERE pr.frozen_at IS NULL OR pr.id = ${providerId}`,
      sql`SELECT ship_id, equipment, manufacturer, model FROM buyer_specifications WHERE ship_id IS NOT NULL`,
    ]);

    const norm = (v) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const kind = (p) => (norm(p.part_category) === 'completeset' ? 'set' : 'spare');
    const isRefurb = (p) => norm(p.equipment_condition).includes('refurb');
    const qty = (p) => Number(p.quantity) || 0;
    // Model number identifies the equipment; fall back to equipment name when no model was given
    const matchKey = (equipment, manufacturer, model) =>
      norm(model) ? `m:${norm(manufacturer)}|${norm(model)}` : `e:${norm(manufacturer)}|${norm(equipment)}`;

    // Installed base: distinct vessels per key
    const shipsByKey = new Map();
    for (const s of specs) {
      for (const key of new Set([matchKey(s.equipment, s.manufacturer, s.model), matchKey(s.equipment, s.manufacturer, '')])) {
        if (!shipsByKey.has(key)) shipsByKey.set(key, new Set());
        shipsByKey.get(key).add(s.ship_id);
      }
    }

    // Whole-market supply per type + key
    const marketByKey = new Map();
    for (const p of marketProducts) {
      const key = `${kind(p)}#${matchKey(p.category, p.brand, p.model_number)}`;
      const m = marketByKey.get(key) || { units: 0, listings: 0, sellers: new Set() };
      m.units += qty(p);
      m.listings += 1;
      m.sellers.add(p.provider_id);
      marketByKey.set(key, m);
    }

    const mine = marketProducts.filter(p => p.provider_id === providerId);

    const summary = { total_units: 0, total_listings: mine.length, new_spares: 0, refurbished_spares: 0, new_sets: 0, refurbished_sets: 0 };
    for (const p of mine) {
      summary.total_units += qty(p);
      const field = `${isRefurb(p) ? 'refurbished' : 'new'}_${kind(p) === 'set' ? 'sets' : 'spares'}`;
      summary[field] += qty(p);
    }

    // Group this seller's stock into Equipment / Manufacturer / Model rows
    const groups = new Map();
    for (const p of mine) {
      const t = kind(p);
      const key = matchKey(p.category, p.brand, p.model_number);
      const gk = `${t}#${key}`;
      if (!groups.has(gk)) {
        groups.set(gk, {
          type: t, key,
          equipment: (p.category || '').trim(), manufacturer: (p.brand || '').trim(), model: (p.model_number || '').trim(),
          own_units: 0, own_listings: 0, names: new Map(),
        });
      }
      const g = groups.get(gk);
      g.own_units += qty(p);
      g.own_listings += 1;
      if (!g.equipment && p.category) g.equipment = p.category.trim();
      const name = t === 'set'
        ? [p.brand, p.model_number].map(v => (v || '').trim()).filter(Boolean).join(' ') || (p.product_name || '').trim()
        : (p.product_name || '').trim() || (p.part_number ? `Part No. ${p.part_number.trim()}` : '');
      if (name && !g.names.has(name.toLowerCase())) g.names.set(name.toLowerCase(), name);
    }

    const rows = [...groups.values()].map(g => {
      const market = marketByKey.get(`${g.type}#${g.key}`) || { units: 0, listings: 0, sellers: new Set() };
      return {
        type: g.type,
        equipment: g.equipment,
        manufacturer: g.manufacturer,
        model: g.model,
        live_ships: shipsByKey.get(g.key)?.size || 0,
        own_units: g.own_units,
        own_listings: g.own_listings,
        names: [...g.names.values()],
        market_units: market.units,
        market_listings: market.listings,
        market_sellers: market.sellers.size,
        other_sellers: [...market.sellers].filter(id => id !== providerId).length,
      };
    }).sort((a, b) => b.live_ships - a.live_ships || b.own_units - a.own_units || a.equipment.localeCompare(b.equipment));

    res.json({
      summary,
      spares: rows.filter(r => r.type === 'spare'),
      sets: rows.filter(r => r.type === 'set'),
    });
  } catch (error) {
    console.error('Error building seller intelligence:', error);
    res.status(500).json({ error: 'Failed to load Seller Intelligence' });
  }
});

export default router;
