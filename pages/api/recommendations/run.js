import requireAuth from '../../../middleware/requireAuth';

const { runRefinementLoop } = require('../../../lib/refinementLoop');
const { syncBakeryStore } = require('../../../lib/bakerySync');

function mapRecommendationError(err) {
  const message = err.message || 'Internal server error';

  if (message.includes('GEMINI_API_KEY')) {
    return { status: 503, error: message };
  }

  if (
    message.includes('Validation service') ||
    message.includes('fetch failed') ||
    message.includes('unreachable') ||
    message.includes('timed out')
  ) {
    return {
      status: 503,
      error: message,
    };
  }

  if (
    message.toLowerCase().includes('high demand') ||
    message.toLowerCase().includes('try again later') ||
    message.toLowerCase().includes('resource exhausted')
  ) {
    return {
      status: 503,
      error: `${message} Wait a minute and try Run analysis again.`,
    };
  }

  if (
    message.toLowerCase().includes('gemini') ||
    message.includes('API key not valid') ||
    message.includes('INVALID_ARGUMENT') ||
    message.includes('invalid JSON')
  ) {
    return { status: 502, error: message };
  }

  return { status: 500, error: message };
}

async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST']);
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    // Love, Nam: copy in its latest sales first, so the analysis uses them.
    await syncBakeryStore(req.storeId, { force: true });
    const result = await runRefinementLoop(req.storeId);
    return res.status(200).json({
      validatedRecommendations: result.validatedRecommendations ?? [],
      analyticsSummary: result.analyticsSummary,
      // Kept for older cached Insights bundles; not shown in the UI.
      iterationCount: result.iterationCount,
      maxIterations: result.maxIterations,
      iterations: [],
    });
  } catch (err) {
    console.error('Recommendation loop error:', err);
    const mapped = mapRecommendationError(err);
    return res.status(mapped.status).json({ error: mapped.error });
  }
}

// Vercel stops a function after this many seconds (Hobby plan maximum is 300).
export const config = { maxDuration: 300 };

export default requireAuth(handler);
