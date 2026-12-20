/* Barn IDE credits server (Firebase Cloud Functions).
 *
 *   agent      the app sends an agent request here when the user pays with credits. The server holds the
 *              Anthropic key, sends the request, works out what it cost and takes that many credits off.
 *   credits    the user's balance.
 *   revenuecat RevenueCat calls this after a credit pack is bought (or refunded) on Google Play.
 *   report     "Report this reply" from the app (Google Play asks AI apps to have one).
 *
 * 1 credit = 1 US cent of Anthropic cost. Packs (Google Play product IDs → credits) are in PACKS.
 * Secrets (set once with "firebase functions:secrets:set NAME"): ANTHROPIC_API_KEY, REVENUECAT_WEBHOOK_AUTH.
 */
const { onRequest } = require('firebase-functions/v2/https');
const { defineSecret } = require('firebase-functions/params');
const logger = require('firebase-functions/logger');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');

initializeApp();
const db = getFirestore();

const ANTHROPIC_API_KEY = defineSecret('ANTHROPIC_API_KEY');
const REVENUECAT_WEBHOOK_AUTH = defineSecret('REVENUECAT_WEBHOOK_AUTH');

/* Anthropic list prices, US dollars per million tokens (check https://platform.claude.com/docs/en/about-claude/pricing
   when you change models). Ultra uses the stronger model, so it uses credits about twice as fast. */
const MODELS = {
  normal: { id: 'claude-sonnet-5-5', maxTokens: 12000, input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.2 },
  ultra: { id: 'claude-opus-5-5', maxTokens: 32000, input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 }
};
const CREDITS_PER_DOLLAR = 100;
const MIN_TO_START = 2;                 // a request needs at least this many credits to start
const PACKS = {                         // Google Play product ID → credits
  barn_credits_100: 100,                // $1.99
  barn_credits_275: 275,                // $4.99
  barn_credits_575: 575,                // $9.99
  barn_credits_1200: 1200               // $19.99
};

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const users = uid => db.collection('users').doc(uid);

async function signedInUid(req) {
  const m = /^Bearer (.+)$/.exec(req.get('Authorization') || '');
  if (!m) throw new HttpError(401, 'Not signed in');
  try { return (await getAuth().verifyIdToken(m[1])).uid; }
  catch { throw new HttpError(401, 'Sign-in expired, try again'); }
}
function fail(res, e) {
  if (e instanceof HttpError) return res.status(e.status).json({ error: e.message });
  logger.error(e);
  return res.status(500).json({ error: 'Server error' });
}
async function balanceOf(uid) {
  const s = await users(uid).get();
  return s.exists ? (s.data().credits || 0) : 0;
}

exports.agent = onRequest({ cors: true, secrets: [ANTHROPIC_API_KEY], timeoutSeconds: 540, memory: '256MiB', maxInstances: 20 }, async (req, res) => {
  try {
    if (req.method !== 'POST') throw new HttpError(405, 'POST only');
    const uid = await signedInUid(req);
    const { mode, system, tools, messages } = req.body || {};
    const m = MODELS[mode === 'ultra' ? 'ultra' : 'normal'];
    if (!Array.isArray(messages) || !messages.length) throw new HttpError(400, 'No messages');

    const balance = await balanceOf(uid);
    if (balance < MIN_TO_START) return res.status(402).json({ error: 'Out of credits', balance });
    // never let one reply cost more output than the balance can pay for
    const affordable = Math.floor((balance / CREDITS_PER_DOLLAR) / m.output * 1e6);
    const maxTokens = Math.max(256, Math.min(m.maxTokens, affordable));

    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': ANTHROPIC_API_KEY.value(), 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: m.id, max_tokens: maxTokens, system, tools, messages })
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      logger.warn('Anthropic error', r.status, data && data.error);
      throw new HttpError(r.status === 429 || r.status >= 500 ? 503 : 400, (data.error && data.error.message) || 'The AI service is busy, try again');
    }

    const u = data.usage || {};
    const cost = ((u.input_tokens || 0) * m.input + (u.output_tokens || 0) * m.output +
      (u.cache_creation_input_tokens || 0) * m.cacheWrite + (u.cache_read_input_tokens || 0) * m.cacheRead) / 1e6;
    const used = Math.max(1, Math.ceil(Math.round(cost * CREDITS_PER_DOLLAR * 1e6) / 1e6));   // round away float noise, then up
    const left = await db.runTransaction(async tx => {
      const s = await tx.get(users(uid));
      const now = Math.max(0, (s.exists ? s.data().credits || 0 : 0) - used);
      tx.set(users(uid), { credits: now, usedTotal: FieldValue.increment(used), updated: FieldValue.serverTimestamp() }, { merge: true });
      tx.create(users(uid).collection('usage').doc(), { credits: used, model: m.id, input: u.input_tokens || 0, output: u.output_tokens || 0, at: FieldValue.serverTimestamp() });
      return now;
    });
    res.json({ message: data, creditsUsed: used, balance: left });
  } catch (e) { fail(res, e); }
});

exports.credits = onRequest({ cors: true, maxInstances: 20 }, async (req, res) => {
  try {
    const uid = await signedInUid(req);
    const s = await users(uid).get();
    const d = s.exists ? s.data() : {};
    res.json({ balance: d.credits || 0, usedTotal: d.usedTotal || 0, packs: PACKS });
  } catch (e) { fail(res, e); }
});

/* RevenueCat webhook. In RevenueCat: Project settings > Integrations > Webhooks, URL = this function's URL,
   Authorization header = the same text you stored as REVENUECAT_WEBHOOK_AUTH. */
exports.revenuecat = onRequest({ secrets: [REVENUECAT_WEBHOOK_AUTH], maxInstances: 10 }, async (req, res) => {
  try {
    if ((req.get('Authorization') || '') !== REVENUECAT_WEBHOOK_AUTH.value()) throw new HttpError(401, 'Bad authorization');
    const ev = (req.body || {}).event || {};
    const credits = PACKS[ev.product_id];
    const uid = ev.app_user_id;
    if (!credits || !uid || String(uid).startsWith('$RCAnonymousID')) return res.status(200).json({ ignored: true });
    let delta = 0;
    if (ev.type === 'NON_RENEWING_PURCHASE') delta = credits;          // a pack was bought
    else if (ev.type === 'CANCELLATION') delta = -credits;             // a pack was refunded
    else return res.status(200).json({ ignored: ev.type });
    await db.runTransaction(async tx => {
      const evRef = db.collection('purchaseEvents').doc(String(ev.id));
      const seen = await tx.get(evRef);
      const s = await tx.get(users(uid));
      if (seen.exists) return;                                          // RevenueCat can send an event twice
      const now = Math.max(0, (s.exists ? s.data().credits || 0 : 0) + delta);
      tx.set(users(uid), { credits: now, boughtTotal: FieldValue.increment(Math.max(0, delta)), updated: FieldValue.serverTimestamp() }, { merge: true });
      tx.set(evRef, { type: ev.type, product: ev.product_id, uid, delta, environment: ev.environment || '', at: FieldValue.serverTimestamp() });
    });
    res.status(200).json({ ok: true });
  } catch (e) { fail(res, e); }
});

exports.report = onRequest({ cors: true, maxInstances: 5 }, async (req, res) => {
  try {
    if (req.method !== 'POST') throw new HttpError(405, 'POST only');
    const uid = await signedInUid(req);
    const { reason, text } = req.body || {};
    await db.collection('reports').add({ uid, reason: String(reason || '').slice(0, 500), text: String(text || '').slice(0, 4000), at: FieldValue.serverTimestamp() });
    res.json({ ok: true });
  } catch (e) { fail(res, e); }
});
