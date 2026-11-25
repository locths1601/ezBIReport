import { expect, test } from './fixtures';

test('report preview, save, publish and the same published artifact in host', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const name = `Regional sales ${Date.now()}`;
  await page.goto('http://127.0.0.1:5173');
  await expect(page.getByRole('combobox', { name: 'Published dataset' })).toHaveAttribute('data-value', 'sales.orders');
  await page.getByLabel('REPORT TITLE').fill(name);
  await page.getByRole('button', { name: 'Refresh preview' }).click();
  await expect(page.getByRole('cell', { name: 'North', exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: '300', exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: '200', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(page.locator('.drp-notice-success')).toContainText('Draft saved');
  await page.getByRole('button', { name: 'Publish report' }).click();
  await expect(page.getByRole('dialog', { name: 'Ready to publish?' })).toBeVisible();
  await page.getByRole('button', { name: 'Publish now' }).click();
  await expect(page.locator('.drp-notice-success')).toContainText('Published.');
  await page.screenshot({ path: 'artifacts/screenshots/studio.png', fullPage: true });
  await page.getByRole('button', { name: 'View published' }).click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: '300', exact: true })).toBeVisible();
  await page.goto('http://127.0.0.1:5174');
  await page.getByRole('button', { name: new RegExp(name) }).click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'North', exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: '300', exact: true })).toBeVisible();
  await page.screenshot({ path: 'artifacts/screenshots/host-report.png', fullPage: true });
  expect(errors).toEqual([]);
});

test('dashboard preset publishes KPI, bar and table with consistent totals', async ({ page }) => {
  const name = `Dashboard ${Date.now()}`;
  await page.goto('http://127.0.0.1:5173');
  await expect(page.getByRole('combobox', { name: 'Published dataset' })).toHaveAttribute('data-value', 'sales.orders');
  await page.locator('.drp-kind-toggle').getByRole('button', { name: /Dashboard/ }).click();
  await page.getByLabel('DASHBOARD TITLE').fill(name);
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(page.locator('.drp-notice-success')).toContainText('Draft saved');
  await page.getByRole('button', { name: 'Publish report' }).click();
  await expect(page.locator('.drp-notice-success')).toContainText('Published.');
  await page.getByRole('button', { name: 'View published' }).click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  await expect(page.locator('.drp-visual-kpi')).toContainText('500');
  await expect(page.locator('.drp-visual-bar')).toContainText('North');
  await expect(page.locator('.drp-visual-table')).toContainText('300');
  await page.screenshot({ path: 'artifacts/screenshots/dashboard.png', fullPage: true });
});

test('dashboard builder adds widgets, adjusts layout, and displays line and pie charts in viewer', async ({ page }) => {
  const name = `Custom BI ${Date.now()}`;
  await page.goto('http://127.0.0.1:5173');
  await page.locator('.drp-kind-toggle').getByRole('button', { name: /Dashboard/ }).click();
  await page.getByLabel('DASHBOARD TITLE').fill(name);
  await page.getByRole('button', { name: 'Add Line chart' }).click();
  await page.getByRole('button', { name: 'Add Pie chart' }).click();
  await expect(page.locator('.drp-visual-line svg:not([aria-hidden="true"])')).toBeVisible();
  await expect(page.locator('.drp-visual-pie svg:not([aria-hidden="true"])')).toBeVisible();
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(page.locator('.drp-notice-success')).toContainText('Draft saved');
  await page.getByRole('button', { name: 'Publish report' }).click();
  await expect(page.locator('.drp-notice-success')).toContainText('Published.');
  await page.getByRole('button', { name: 'View published' }).click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  await expect(page.locator('.drp-visual-line svg:not([aria-hidden="true"])')).toBeVisible();
  await expect(page.locator('.drp-visual-pie svg:not([aria-hidden="true"])')).toBeVisible();
});

test('dashboard cross-filtering: clicking dimension filters compatible widgets and clear resets', async ({ page }) => {
  const name = `Interactive Dashboard ${Date.now()}`;
  await page.goto('http://127.0.0.1:5173');
  await page.locator('.drp-kind-toggle').getByRole('button', { name: /Dashboard/ }).click();
  await page.getByLabel('DASHBOARD TITLE').fill(name);
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(page.locator('.drp-notice-success')).toContainText('Draft saved');
  await page.getByRole('button', { name: 'Publish report' }).click();
  await expect(page.locator('.drp-notice-success')).toContainText('Published.');
  await page.getByRole('button', { name: 'View published' }).click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();

  // Initially, KPI shows total 500, bar shows North (300) and South (200)
  await expect(page.locator('.drp-visual-kpi')).toContainText('500');
  await expect(page.locator('.drp-visual-bar')).toContainText('North');
  await expect(page.locator('.drp-visual-bar')).toContainText('South');

  // Select 'North' with the keyboard: the chart is one tab stop, Home focuses the first bar.
  const chart = page.getByRole('group', { name: 'Revenue by Region' });
  await expect(chart.locator('svg text', { hasText: 'North' })).toBeVisible();
  await chart.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');

  // Active filter banner appears
  await expect(page.locator('.drp-filter-banner')).toBeVisible();
  await expect(page.locator('.drp-filter-banner')).toContainText('Region: North');

  // KPI is cross-filtered to 300
  await expect(page.locator('.drp-visual-kpi')).toContainText('300');

  // The chart reports North as the selected category
  await expect(page.locator('.drp-visual-bar [data-testid="chart-selection"]')).toHaveText('Selected: North');

  // Click 'Clear filter'
  await page.getByRole('button', { name: /Clear filter/ }).click();

  // Filter banner disappears and KPI restores to 500
  await expect(page.locator('.drp-filter-banner')).toBeHidden();
  await expect(page.locator('.drp-visual-kpi')).toContainText('500');
});

test('host demo: deep linking by artifact ID and URL search param routing', async ({ page }) => {
  const name = `Host Deep Link ${Date.now()}`;
  // 1. Create and publish in Studio
  await page.goto('http://127.0.0.1:5173');
  await page.getByLabel('REPORT TITLE').fill(name);
  await page.getByRole('button', { name: 'Refresh preview' }).click();
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await page.getByRole('button', { name: 'Publish report' }).click();
  await page.getByRole('button', { name: 'Publish now' }).click();
  await expect(page.locator('.drp-notice-success')).toContainText('Published.');
  await page.getByRole('button', { name: 'View published' }).click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();

  // 2. Open in host demo and verify URL query parameter sync
  await page.goto('http://127.0.0.1:5174');
  await expect(page.getByRole('button', { name: new RegExp(name) })).toBeVisible();
  await page.getByRole('button', { name: new RegExp(name) }).click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();

  const url = page.url();
  expect(url).toContain('artifact=');
  const artifactParam = new URL(url).searchParams.get('artifact')!;

  // 3. Direct deep link: reload with ?artifact=<id>
  await page.goto(`http://127.0.0.1:5174?artifact=${artifactParam}`);
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'North', exact: true })).toBeVisible();

  // 4. Click back: returns to library and URL removes artifact param
  await page.getByRole('button', { name: '← Back to workspace' }).click();
  await expect(page.getByText('Your business, in focus.')).toBeVisible();
  expect(page.url()).not.toContain('artifact=');
});

test('host demo: error boundary catches non-existent artifact without crashing shell', async ({ page }) => {
  await page.goto('http://127.0.0.1:5174?artifact=non-existent-artifact-id');
  // Shell header remains rendered and functional
  await expect(page.locator('.drp-host-brand')).toContainText('Northstar');
  // Error notice is displayed
  await expect(page.locator('.drp-notice-error')).toBeVisible();
  // Host navigation still functions
  await page.getByRole('button', { name: 'Reports' }).click();
  await expect(page.getByText('Your business, in focus.')).toBeVisible();
});

test('report designer: add a column, filter rows and undo without SQL', async ({ page }) => {
  await page.goto('http://127.0.0.1:5173');
  await expect(page.getByRole('cell', { name: 'South', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Category, Text' }).click();
  await expect(page.getByRole('columnheader', { name: 'Category' })).toBeVisible();
  await page.getByRole('tab', { name: /Filters/ }).click();
  await page.getByRole('button', { name: '+ Add filter' }).click();
  await page.getByLabel('Filter 1 value').fill('North');
  await expect(page.getByRole('button', { name: 'Region is North' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'South', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('cell', { name: 'South', exact: true }).first()).toBeVisible();
});

test('dashboard visual designer: switch type without losing fields, show as table, focus and click to filter', async ({ page }) => {
  await page.goto('http://127.0.0.1:5173');
  await page.locator('.drp-kind-toggle').getByRole('button', { name: /Dashboard/ }).click();
  const bar = page.locator('.drp-visual-bar');
  await expect(bar.locator('svg text', { hasText: 'North' })).toBeVisible();

  // KPI cards cannot show a category; the field is set aside and returns with the bar chart.
  await bar.getByRole('button', { name: 'Revenue by Region', exact: true }).click();
  await page.getByRole('radio', { name: 'KPI card', exact: true }).click();
  await expect(page.getByText(/1 field is set aside/)).toBeVisible();
  await page.getByRole('radio', { name: 'Bar chart', exact: true }).click();
  await expect(bar.locator('svg text', { hasText: 'South' })).toBeVisible();

  // Show as table and back.
  await bar.getByRole('button', { name: 'Show Revenue by Region as a table' }).click();
  await expect(bar.getByRole('table')).toContainText('North');
  await bar.getByRole('button', { name: 'Show Revenue by Region as a chart' }).click();
  await expect(bar.locator('svg text', { hasText: 'North' })).toBeVisible();

  // Clicking the North bar with the mouse cross-filters the other visuals.
  const northBar = await bar.locator('svg path').evaluateAll(nodes => nodes
    .map(node => node.getBoundingClientRect())
    .filter(rect => rect.width > 20 && rect.height > 10 && rect.height < 60)
    .map(rect => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }))[0]);
  expect(northBar).toBeTruthy();
  await page.mouse.click(northBar!.x, northBar!.y);
  await expect(page.locator('.drp-filter-banner')).toContainText('Region: North');
  await expect(page.locator('.drp-visual-kpi')).toContainText('300');
  await page.getByRole('button', { name: /Clear filter/ }).click();
  await expect(page.locator('.drp-visual-kpi')).toContainText('500');

  // Focus mode opens the visual large and Escape returns to the dashboard.
  await bar.getByRole('button', { name: 'Focus on Revenue by Region' }).click();
  const dialog = page.getByRole('dialog', { name: 'Revenue by Region', exact: true });
  await expect(dialog.locator('svg text', { hasText: 'North' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.screenshot({ path: 'artifacts/screenshots/dashboard-designer.png', fullPage: true });
});

test('dashboard canvas: drag and resize visuals with the mouse, undo, save and reopen the layout', async ({ page }) => {
  const name = `Grid layout ${Date.now()}`;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('http://127.0.0.1:5173');
  await page.locator('.drp-kind-toggle').getByRole('button', { name: /Dashboard/ }).click();
  await page.getByRole('button', { name: 'Dismiss quick-start guide' }).click();
  await page.getByLabel('DASHBOARD TITLE').fill(name);
  const cell = (title: string) => page.locator('.drp-bi-cell', { has: page.getByRole('button', { name: title, exact: true }) });
  await expect(cell('Revenue by Region')).toHaveAttribute('data-layout', '4,0,8,4');

  // Drag the table by its handle to the top of the canvas.
  const handle = page.getByRole('button', { name: 'Move Region and Revenue' });
  const grid = await page.locator('.drp-bi-grid').boundingBox();
  const from = await handle.boundingBox();
  await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2);
  await page.mouse.down();
  await page.mouse.move(from!.x + 10, grid!.y + 30, { steps: 8 });
  await page.mouse.up();
  await expect(cell('Region and Revenue')).toHaveAttribute('data-layout', '0,0,12,4');
  await expect(cell('Revenue by Region')).toHaveAttribute('data-layout', '4,4,8,4');

  // Make the bar chart two rows taller with its corner handle.
  const bar = cell('Revenue by Region');
  await bar.hover();
  const corner = await bar.locator('.drp-bi-resize-handle').boundingBox();
  await page.mouse.move(corner!.x + 8, corner!.y + 8);
  await page.mouse.down();
  await page.mouse.move(corner!.x + 8, corner!.y + 8 + 2 * 76, { steps: 8 });
  await page.mouse.up();
  await expect(bar).toHaveAttribute('data-layout', '4,4,8,6');

  // Undo the resize, redo it, then save and reopen the draft.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(bar).toHaveAttribute('data-layout', '4,4,8,4');
  await page.keyboard.press('Control+y');
  await expect(bar).toHaveAttribute('data-layout', '4,4,8,6');
  await page.screenshot({ path: 'artifacts/screenshots/dashboard-editor-desktop.png' });
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(page.locator('.drp-notice-success')).toContainText('Draft saved');
  await page.getByRole('button', { name: 'New report' }).click();
  await page.locator('.drp-library-section').getByText(name).click();
  await expect(page.getByRole('main', { name: 'Dashboard canvas' })).toBeVisible();
  await expect(cell('Region and Revenue')).toHaveAttribute('data-layout', '0,0,12,4');
  await expect(cell('Revenue by Region')).toHaveAttribute('data-layout', '4,4,8,6');

  // Full screen hides the page chrome; Escape returns.
  await page.getByRole('button', { name: /Full screen/ }).click();
  await expect(page.locator('.drp-library-section')).toBeHidden();
  await page.screenshot({ path: 'artifacts/screenshots/dashboard-editor-fullscreen.png' });
  await page.keyboard.press('Escape');
  await expect(page.locator('.drp-library-section')).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole('main', { name: 'Dashboard canvas' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'artifacts/screenshots/dashboard-editor-mobile.png' });
});

test('dashboard v2: gallery visuals, legend, slicer filtering, publish and view', async ({ page }) => {
  const name = `Visual gallery ${Date.now()}`;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('http://127.0.0.1:5173');
  await page.locator('.drp-kind-toggle').getByRole('button', { name: /Dashboard/ }).click();
  await page.getByRole('button', { name: 'Dismiss quick-start guide' }).click();
  await page.getByLabel('DASHBOARD TITLE').fill(name);
  const add = async (label: string) => {
    await page.getByRole('button', { name: 'More visuals' }).click();
    await page.getByRole('dialog', { name: 'All visuals' }).getByRole('button', { name: `Add ${label}`, exact: true }).click();
  };
  await add('Donut chart');
  await add('Gauge');
  await add('Line and column chart');
  await add('Slicer');
  await expect(page.locator('.drp-visual-donut svg:not([aria-hidden="true"])')).toBeVisible();
  await expect(page.locator('.drp-visual-gauge svg:not([aria-hidden="true"])')).toBeVisible();
  const slicer = page.locator('.drp-visual-slicer');
  await expect(slicer.getByRole('checkbox', { name: 'North' })).toBeVisible();

  // The slicer filters the KPI card.
  await slicer.getByRole('checkbox', { name: 'North' }).check();
  await expect(page.locator('.drp-filter-banner')).toContainText('Region: North');
  await expect(page.locator('.drp-visual-kpi')).toContainText('300');
  await slicer.getByRole('button', { name: 'Clear selection' }).click();
  await expect(page.locator('.drp-visual-kpi')).toContainText('500');
  await page.getByRole('main', { name: 'Dashboard canvas' }).evaluate(element => element.scrollIntoView());
  await page.waitForTimeout(700); // let chart animations finish before the screenshot
  await page.screenshot({ path: 'artifacts/screenshots/dashboard-v2-gallery.png' });

  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(page.locator('.drp-notice-success')).toContainText('Draft saved');
  await page.getByRole('button', { name: 'Publish report' }).click();
  await expect(page.locator('.drp-notice-success')).toContainText('Published.');
  await page.getByRole('button', { name: 'View published' }).click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  await expect(page.locator('.drp-visual-donut svg:not([aria-hidden="true"])')).toBeVisible();
  const published = page.locator('.drp-visual-slicer');
  await published.getByRole('checkbox', { name: 'South' }).check();
  await expect(page.locator('.drp-filter-banner')).toContainText('Region: South');
  await expect(page.locator('.drp-visual-kpi')).toContainText('200');
  await page.screenshot({ path: 'artifacts/screenshots/dashboard-v2-viewer.png', fullPage: true });
});

test('analysis: group dates by month, drill to days, add a page, publish and drill in the viewer', async ({ page }) => {
  const name = `Analysis ${Date.now()}`;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('http://127.0.0.1:5173');
  await page.locator('.drp-kind-toggle').getByRole('button', { name: /Dashboard/ }).click();
  await page.getByRole('button', { name: 'Dismiss quick-start guide' }).click();
  await page.getByLabel('DASHBOARD TITLE').fill(name);
  await page.getByRole('button', { name: 'Add Line chart' }).click();
  await page.getByRole('tab', { name: 'Analytics' }).click();
  await page.getByRole('combobox', { name: 'Group Order date by' }).click();
  await page.getByRole('option', { name: 'Month', exact: true }).click();
  const line = page.locator('.drp-visual-line');
  await expect(line.locator('svg text', { hasText: 'Jan 2026' })).toBeVisible();

  await page.getByLabel(/Drill through smaller periods/).check();
  await line.getByRole('button', { name: /Drill down on click/ }).click();
  const chart = line.getByRole('group', { name: /Revenue over Order date/ });
  await chart.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await expect(line.locator('.drp-drill-crumbs')).toContainText('Jan 2026 ›');
  await expect(line.locator('svg text', { hasText: '2026-01-03' })).toBeVisible();
  await page.screenshot({ path: 'artifacts/screenshots/dashboard-drill.png' });
  await line.getByRole('button', { name: /Drill up/ }).click();
  await expect(line.locator('.drp-drill-crumbs')).not.toContainText('›');

  await page.getByRole('button', { name: 'Add page' }).click();
  await expect(page.getByRole('tab', { name: 'Page 2' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: 'Page 1' }).click();
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(page.locator('.drp-notice-success')).toContainText('Draft saved');
  await page.getByRole('button', { name: 'Publish report' }).click();
  await expect(page.locator('.drp-notice-success')).toContainText('Published.');
  await page.getByRole('button', { name: 'View published' }).click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Page 2' })).toBeVisible();

  const published = page.locator('.drp-visual-line');
  await published.getByRole('button', { name: /Drill down on click/ }).click();
  const publishedChart = published.getByRole('group', { name: /Revenue over Order date/ });
  await publishedChart.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await expect(published.locator('svg text', { hasText: '2026-01-03' })).toBeVisible();
  await page.screenshot({ path: 'artifacts/screenshots/dashboard-pages-viewer.png', fullPage: true });
});

test('data sources: list the fixture connection, test it and see its datasets (ADR-021)', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:5173');
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: /Data sources/ }).click();
  await expect(page.getByRole('heading', { name: 'Data sources', level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: /development-fixtures/ })).toBeVisible();
  const view = page.getByRole('region', { name: 'Sample orders' });
  await expect(view.getByRole('cell', { name: 'sales.orders' })).toBeVisible();
  await expect(view.getByText('v1')).toBeVisible();
  await expect(page.getByText('No credential needed')).toBeVisible();
  await page.getByRole('button', { name: 'Test connection' }).click();
  await expect(page.getByText('Connection healthy')).toBeVisible();
  await page.screenshot({ path: 'artifacts/screenshots/data-sources.png', fullPage: true });
  await page.getByRole('button', { name: '+ Register connection' }).click();
  await expect(page.getByText('Registering connections is not available in this workspace')).toBeVisible();
  await expect(page.locator('body')).not.toContainText('env:DRP_');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await view.getByRole('button', { name: 'New dataset from this object' }).click();
  await expect(page.getByRole('heading', { name: 'Trusted data starts here.' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('HR records: data source, dataset and the published "Quản lý hồ sơ nhân sự" dashboard (TC-HR-10, TC-HR-15, TC-HR-16)', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  // TC-HR-10: the HR fixture source lists the HR dataset.
  await page.goto('http://127.0.0.1:5173');
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: /Data sources/ }).click();
  await page.getByRole('button', { name: /hr-records/ }).click();
  const hrView = page.getByRole('region', { name: 'Hồ sơ nhân sự' });
  await expect(hrView.getByRole('cell', { name: 'hr.employees' })).toBeVisible();
  await page.screenshot({ path: 'artifacts/screenshots/hr-data-source.png', fullPage: true });

  // TC-HR-15: the published dashboard renders its pages with the expected figures.
  await page.setViewportSize({ width: 1440, height: 1400 });
  await page.goto('http://127.0.0.1:5174?artifact=hr-records-dashboard');
  await expect(page.getByRole('heading', { name: 'Quản lý hồ sơ nhân sự', exact: true })).toBeVisible();
  for (const name of ['Tổng quan nhân sự', 'Tình trạng hồ sơ', 'Biến động nhân sự']) await expect(page.getByRole('tab', { name })).toBeVisible();
  await expect(page.getByText('Chỉ số chính')).toBeVisible();
  await expect(page.getByText('Nhân sự theo phòng ban', { exact: true })).toBeVisible();
  await expect(page.locator('body')).toContainText('51');
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'artifacts/screenshots/hr-dashboard-overview.png', fullPage: true });

  await page.getByRole('tab', { name: 'Tình trạng hồ sơ' }).click();
  await expect(page.getByText('Nhân sự cần bổ sung hồ sơ')).toBeVisible();
  await expect(page.getByRole('cell', { name: /^NV\d{3}$/ }).first()).toBeVisible();
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'artifacts/screenshots/hr-dashboard-records.png', fullPage: true });

  // TC-HR-16: the movement page includes resigned employees.
  await page.getByRole('tab', { name: 'Biến động nhân sự' }).click();
  await expect(page.getByText('Tổng hồ sơ (gồm đã nghỉ)')).toBeVisible();
  await expect(page.locator('body')).toContainText('60');
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'artifacts/screenshots/hr-dashboard-movement.png', fullPage: true });
  expect(errors).toEqual([]);
});
