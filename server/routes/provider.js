import { Router } from 'express';
import { sql } from '../db.js';
import { authenticateToken, optionalAuth } from '../middleware/auth.js';
import { validateCompanyEmail } from '../utils/emailValidator.js';
import jwt from 'jsonwebtoken';
import { getFreezeStatus, getSellerStockStatus } from '../utils/sellerActivity.js';
import { sendUnfreezeRequestAlert } from '../utils/email.js';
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
    ]).then(([products, specs]) => [...products, ...specs]);
    const entry = { at: Date.now(), rows };
    suggestCache = entry;
    rows.catch(() => { if (suggestCache === entry) suggestCache = null; });
  }
  return suggestCache.rows;
}

router.get('/suggestions', authenticateToken, async (req, res) => {
  if (req.user.role !== 'seller' && req.user.role !== 'provider') {
    return res.status(403).json({ error: 'Suggestions are available for seller accounts only.' });
  }
  const { field, q } = req.query;
  if (!Object.hasOwn(SUGGEST_FIELDS, field)) return res.status(400).json({ error: 'Unknown field' });
  try {
    res.json({ suggestions: rankSuggestions(await getSuggestRows(), field, String(q ?? '').slice(0, 100), req.query) });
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
            ${p.serviceType || 'Supply'},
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
// server. Seller identity and contact details go to signed-in buyers, who need them to
// send an enquiry.
const PUBLIC_PRODUCT_FIELDS = [
  'id', 'provider_id', 'product_name', 'category', 'part_category', 'brand', 'model_number', 'part_number',
  'location', 'quantity', 'service_type', 'payment_mode', 'equipment_condition', 'warranty',
  'created_at', 'updated_at', 'last_updated', 'relevance_score',
];
const productsFor = (user, products) => user?.role === 'buyer'
  ? products
  : products.map(p => Object.fromEntries(PUBLIC_PRODUCT_FIELDS.filter(f => f in p).map(f => [f, p[f]])));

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
      SELECT p.*, pr.company_name, pr.contact_person, pr.email as provider_email, pr.secondary_email as provider_secondary_email, COALESCE(p.payment_mode, pr.payment_mode) AS payment_mode,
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
      SELECT p.*, pr.company_name, pr.contact_person, pr.email as provider_email, pr.secondary_email as provider_secondary_email, COALESCE(p.payment_mode, pr.payment_mode) AS payment_mode, u.username as provider_username,
             GREATEST(p.updated_at, pr.inventory_verified_at) AS last_updated
      FROM products p
      JOIN providers pr ON p.provider_id = pr.id
      JOIN users u ON pr.user_id = u.id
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
             p.product_name, p.part_number,
             b.ship_name, b.imo_number, b.ship_type, b.email as buyer_email, b.phone as buyer_phone,
             u.username as buyer_username
      FROM inquiries i
      LEFT JOIN products p ON i.product_id = p.id
      JOIN buyers b ON i.buyer_id = b.id
      JOIN users u ON b.user_id = u.id
      WHERE i.provider_id = ${providerId}
      ORDER BY i.created_at DESC
    `;

    res.json(inquiries);
  } catch (error) {
    console.error('Inquiries fetch error:', error);
    res.status(500).json({ error: 'Internal server error' });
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
    console.error('Bulk update condition error:', error);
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
