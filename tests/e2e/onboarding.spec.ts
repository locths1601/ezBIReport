import { expect, test } from '@playwright/test';

/** A new user is welcomed, can take a tour on the real screens, and finds the tours again under Help. */
test('a new user is welcomed, takes a tour and finds it again under Help', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:5173');

  const welcome = page.getByRole('dialog', { name: /bạn sẽ làm gì nhiều nhất/ });
  await expect(welcome).toBeVisible();
  await welcome.getByRole('radio', { name: /Làm quen giao diện/ }).click();
  await welcome.getByRole('button', { name: 'Bắt đầu' }).click();

  // Step 1 points at the menu; the ring marks what it explains.
  await expect(page.getByRole('dialog', { name: 'Mọi việc bắt đầu từ menu này' })).toBeVisible();
  await expect(page.locator('.drp-tour-ring')).toBeVisible();
  await expect(page.getByText('1 / 4')).toBeVisible();

  // Arrow keys move through the steps, and the last one finishes the tour.
  for (const title of ['Cần thêm chỗ?', 'Bạn đang ở đâu', 'Trợ giúp luôn ở đây']) {
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('dialog', { name: title })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Xong' }).click();
  await expect(page.locator('.drp-tour-card')).toHaveCount(0);

  // Help lists every tour, with the finished one ticked, and the count drops.
  await page.getByRole('button', { name: /^Trợ giúp/ }).click();
  const menu = page.getByRole('menu', { name: 'Trợ giúp' });
  await expect(menu.getByText(/đã xem 1\/4/)).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: /Làm quen giao diện.*đã xem/s })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: /Xem và xuất báo cáo.*chưa xem/s })).toBeVisible();
  await page.keyboard.press('Escape');

  // Reloading does not greet the same person again.
  await page.reload();
  await expect(page.getByRole('dialog', { name: /bạn sẽ làm gì nhiều nhất/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Trợ giúp/ })).toBeVisible();
  expect(errors).toEqual([]);
});
