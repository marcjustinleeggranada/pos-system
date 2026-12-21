import requireAuth from '../../../middleware/requireAuth';

const { isBakeryStore } = require('../../../lib/bakerySync');

const { resetInsightsData } = require('../../../lib/resetInsightsData');

async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST']);
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (req.role !== 'owner') {
    return res.status(403).json({ error: 'Owner access required' });
  }

  if (isBakeryStore(req.storeId)) {
    return res.status(400).json({
      error: "Love, Nam's sales are copied from its own shop, so the demo data tools are off for this store.",
    });
  }

  try {
    const result = await resetInsightsData();
    return res.status(200).json({
      message:
        'Product costs updated, sales history cleared, and demo sales reloaded for both stores',
      ...result,
    });
  } catch (err) {
    console.error('Reset insights data error:', err);
    return res.status(500).json({ error: err.message || 'Internal server error' });
  }
}

// Vercel stops a function after this many seconds (Hobby plan maximum is 300).
export const config = { maxDuration: 120 };

export default requireAuth(handler);
