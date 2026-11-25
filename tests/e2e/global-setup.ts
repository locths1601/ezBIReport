import { request } from '@playwright/test';

// The suite drives Studio with the development demo identity against the Demo store (sales.orders and
// the other fixtures). `reuseExistingServer` means a dev server already listening on these ports is used
// as-is - including the SQL-mode launchers (`api-sql`, `studio-jwt`), where every spec then stalls on the
// sign-in page or an empty catalog until it times out. These probes turn that into one clear message.
// A port nobody answers is not an error here: Playwright starts that server itself right after.

const API = 'http://127.0.0.1:5050';
const STUDIO = 'http://127.0.0.1:5173';
const STOP = 'Stop it (Browser pane: preview_stop, or close the terminal running it) and run the tests again - Playwright starts the right one itself.';

async function reachable(context: Awaited<ReturnType<typeof request.newContext>>, url: string, headers?: Record<string, string>) {
  try { return await context.get(url, { timeout: 4_000, ...(headers ? { headers } : {}) }); } catch { return null; }
}

export default async function globalSetup() {
  const context = await request.newContext();
  try {
    // The same credential Studio uses in development demo mode; any other mode rejects it.
    const datasets = await reachable(context, `${API}/v1/datasets`, { Authorization: 'Bearer drp-demo' });
    if (datasets) {
      if (datasets.status() === 401) {
        throw new Error(`The API already running on ${API} rejects the development demo identity (401).\n`
          + `These tests need it started with --Authentication:Mode Demo --Store:Mode Demo; the \`api-sql\` launcher is not that. ${STOP}`);
      }
      if (!datasets.ok()) throw new Error(`The API already running on ${API} answered ${datasets.status()} for /v1/datasets. ${STOP}`);
      const body = await datasets.text();
      if (!body.includes('sales.orders')) {
        throw new Error(`The API already running on ${API} serves a catalog without the demo fixtures (sales.orders).\n`
          + `These tests need --Store:Mode Demo, not a SQL metadata database. ${STOP}`);
      }
    }

    const studio = await reachable(context, STUDIO);
    if (studio?.ok()) {
      // Vite injects the env object into the transformed entry: `import.meta.env = {… "VITE_DRP_AUTH_MODE": "jwt"}`.
      // Only the quoted key is the injected value; the source line that reads the flag is unquoted.
      const entry = await reachable(context, `${STUDIO}/src/main.tsx`);
      const mode = entry?.ok() ? /"VITE_DRP_AUTH_MODE"\s*:\s*"([^"]*)"/.exec(await entry.text())?.[1] : undefined;
      if (mode === 'jwt') {
        throw new Error(`The Studio dev server already running on ${STUDIO} is in DRP sign-in mode (VITE_DRP_AUTH_MODE=jwt).\n`
          + `Every spec would stop at the sign-in page. ${STOP}`);
      }
    }
  } finally {
    await context.dispose();
  }
}
