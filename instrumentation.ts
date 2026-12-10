/**
 * Next.js instrumentation hook — runs once on server startup.
 * Starts the Ryan's Cloud Hub agent (health/security telemetry) on the Node
 * server only. Guarded so it never touches the Edge runtime, and the agent
 * itself no-ops unless HUB_URL / RC_INGEST_KEY / HUB_SITE_ID are set.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    // Open the database (and run migrations/seeds) at boot rather than on the
    // first visitor's request. Fail-silent: a problem here surfaces on the
    // request path exactly as before, never as a failed startup.
    try {
      const { getDb } = await import('@/lib/db');
      getDb();
    } catch (e) {
      console.error('[startup] database warm-up failed:', (e as Error)?.message ?? e);
    }
    // Delete bookings 12 months after the last club day (data retention rule).
    try {
      const { startRetention } = await import('@/lib/retention');
      startRetention();
    } catch (e) {
      console.error('[startup] retention job failed to start:', (e as Error)?.message ?? e);
    }
    const { startHubAgent } = await import('@/lib/hub-agent');
    startHubAgent();
  }
}
