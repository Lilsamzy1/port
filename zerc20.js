// zERC20 Checkout for boluogun.xyz  (docs: https://docs.zerc20.io/shops/  and  /developers/checkout-api)
// POST /api/zerc20 {amount:"25.00", ref:"optional note"} -> {url}   creates an invoice, returns the hosted payment page
// GET  /api/zerc20?invoice=<id>                           -> {state} lets the page say "payment received" on return
// The API key stays on the server: set ZERC20_API_KEY in Vercel. Never put it in index.html.
const BASE = process.env.ZERC20_BASE || 'https://pay.v2.zerc20.io';
const SITE = 'https://boluogun.xyz';
const ZUSDC = '0x421976F8270DcA7D3089020c76c672B063bEd3B1'; // mainnet zUSDC (docs, Shops page)
// Networks the payer can choose. Must match what you ticked under "Accepts" in the wallet.
// 8453 = Base, 42161 = Arbitrum One. Override with ZERC20_CHAINS="8453" if you only accept Base.
const CHAINS = (process.env.ZERC20_CHAINS || '8453,42161').split(',').map(s => s.trim()).filter(Boolean);

const send = (res, code, obj) => { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(obj)); };

module.exports = async (req, res) => {
  const key = process.env.ZERC20_API_KEY;
  if (!key) return send(res, 503, { error: 'Payments are not set up yet' });
  const auth = { Authorization: 'Bearer ' + key };

  // Status check when the payer returns with ?invoice=<id>
  if (req.method === 'GET') {
    const id = new URL(req.url, SITE).searchParams.get('invoice') || '';
    if (!/^[A-Za-z0-9_-]{4,100}$/.test(id)) return send(res, 400, { error: 'Bad invoice id' });
    try {
      const r = await fetch(BASE + '/api/invoices/' + encodeURIComponent(id), { headers: auth });
      if (!r.ok) return send(res, r.status === 404 ? 404 : 502, { error: 'Unknown invoice' });
      const d = await r.json();
      return send(res, 200, { state: d.state });
    } catch (e) { return send(res, 502, { error: 'Could not reach zERC20' }); }
  }

  if (req.method !== 'POST') return send(res, 405, { error: 'POST or GET only' });
  let body = req.body;
  if (!body || typeof body === 'string') { try { body = JSON.parse(body || '{}'); } catch (e) { body = {}; } }
  const usd = Number(body.amount);
  if (!(usd >= 1 && usd <= 10000)) return send(res, 400, { error: 'Amount must be between 1 and 10000' });
  const baseUnits = String(Math.round(usd * 100) * 10000); // USDC has 6 decimals: $25.00 -> "25000000"
  const ref = String(body.ref || '').replace(/[^\p{L}\p{N} .,:;'!?&()\-\/#@]/gu, '').trim().slice(0, 80);
  const orderId = ('bo-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6) + (ref ? ' | ' + ref : '')).slice(0, 200);

  try {
    const r = await fetch(BASE + '/api/invoices', {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accept: CHAINS.map(chainId => ({ chainId, token: ZUSDC, amount: baseUnits })),
        orderId,
        redirectUrl: SITE + '/?paid=1#book',
        expiresIn: 3600,
      }),
    });
    const text = await r.text();
    if (!r.ok) {
      console.error('zERC20 invoice failed', r.status, text.slice(0, 500)); // see Vercel -> Logs
      const msg = r.status === 401 ? 'Payment key is not valid' : r.status === 400 ? 'Shop not active or request rejected' : 'Could not create the payment page';
      return send(res, 502, { error: msg });
    }
    let d = {}; try { d = JSON.parse(text); } catch (e) {}
    const inv = d.invoice || d;
    if (!inv.url) { console.error('zERC20 response had no url', text.slice(0, 500)); return send(res, 502, { error: 'Could not create the payment page' }); }
    return send(res, 200, { url: inv.url, id: inv.id });
  } catch (e) {
    console.error('zERC20 request error', e && e.message);
    return send(res, 502, { error: 'Could not reach zERC20' });
  }
};
