import { expect, test } from './fixtures';

for (const failure of ['network', '401', '403'] as const) {
  test(`dataset catalog ${failure} is explicit and retry recovers`, async ({ page }) => {
    let attempt = 0;
    await page.route('**/v1/datasets', async route => {
      attempt++;
      if (attempt > 1) return route.fulfill({ json: [] });
      if (failure === 'network') return route.abort('failed');
      return route.fulfill({ status: Number(failure), json: { code: 'access_denied', message: 'Access could not be verified.', correlationId: 'browser-regression' } });
    });
    await page.route('**/v1/artifacts', route => route.fulfill({ json: [] }));
    await page.goto('http://127.0.0.1:5173');
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.getByLabel('Published dataset')).toHaveCount(0);
    await expect(page.getByText('No datasets available')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Save draft', exact: true })).toBeDisabled();
    if (failure === '401') await expect(page.getByText('Sign in to your reporting workspace')).toBeVisible();
    if (failure === '403') await expect(page.getByText('You do not have permission for this action')).toBeVisible();
    if (failure === 'network') await expect(page.getByText(/Check your network connection/)).toBeVisible();
    await page.getByRole('button', { name: 'Try again' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('No datasets available')).toBeVisible();
    expect(attempt).toBe(2);
  });
}

test('empty catalog refresh loads published data and preserves narrow navigation', async ({ page }) => {
  let attempt = 0;
  await page.route('**/v1/datasets', route => { attempt++; return attempt === 1 ? route.fulfill({ json: [] }) : route.continue(); });
  await page.goto('http://127.0.0.1:5173');
  await expect(page.getByText('No datasets available')).toBeVisible();
  await page.screenshot({ path: 'artifacts/screenshots/catalog-empty-desktop.png', fullPage: true });
  await page.getByRole('button', { name: 'Refresh datasets' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('combobox', { name: 'Published dataset' })).toHaveAttribute('data-value', 'sales.orders');
  await page.screenshot({ path: 'artifacts/screenshots/catalog-loaded-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'Data Engineer', exact: false })).toBeVisible();
  await page.screenshot({ path: 'artifacts/screenshots/catalog-loaded-narrow.png', fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('Data Engineer demo capability is unavailable without bypass', async ({ page }) => {
  const adminTokens: string[] = [];
  page.on('request', request => { if (request.url().includes('/v1/admin/')) adminTokens.push(request.headers().authorization ?? ''); });
  await page.goto('http://127.0.0.1:5173');
  await page.getByRole('button', { name: 'Data Engineer', exact: false }).click();
  await expect(page.getByText('Dataset management is not available in this workspace')).toBeVisible();
  await expect(page.getByLabel('Dataset ID')).toHaveCount(0);
  await page.screenshot({ path: 'artifacts/screenshots/dataset-demo-unavailable.png', fullPage: true });
  expect(adminTokens.length).toBeGreaterThan(0);
  expect(adminTokens.every(token => token === 'Bearer drp-demo')).toBe(true);
});
