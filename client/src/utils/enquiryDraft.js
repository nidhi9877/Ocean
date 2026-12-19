// Products a visitor picked before signing in. Kept on this device until they log in as a
// buyer: new accounts wait for approval, so that can be days later and in another tab.
const KEY = 'marine_enquiry_draft';
const REQUEST_KEY = 'marine_stock_request_draft'; // the same for a stock request
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export function saveEnquiryDraft(productIds) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ productIds, savedAt: Date.now() }));
    return true;
  } catch {
    return false; // storage blocked: they pick the products again after signing in
  }
}

// Returns the saved product ids and forgets them
export function takeEnquiryDraft() {
  try {
    const draft = JSON.parse(localStorage.getItem(KEY));
    localStorage.removeItem(KEY);
    if (!Array.isArray(draft?.productIds) || Date.now() - draft.savedAt > MAX_AGE_MS) return [];
    return draft.productIds;
  } catch {
    return [];
  }
}

export function saveRequestDraft(request) {
  try {
    localStorage.setItem(REQUEST_KEY, JSON.stringify({ request, savedAt: Date.now() }));
    return true;
  } catch {
    return false;
  }
}

// Returns the saved request and forgets it
export function takeRequestDraft() {
  try {
    const draft = JSON.parse(localStorage.getItem(REQUEST_KEY));
    localStorage.removeItem(REQUEST_KEY);
    return draft?.request?.item && Date.now() - draft.savedAt <= MAX_AGE_MS ? draft.request : null;
  } catch {
    return null;
  }
}
