import { test as base } from '@playwright/test';

/**
 * Studio greets a new user with the onboarding welcome, which covers the page on purpose. Tests of the other
 * journeys open Studio as a returning user; `onboarding.spec.ts` uses the plain `test` to cover the welcome itself.
 */
export const test = base.extend({
  page: async ({ page }, use) => {
    await page.addInitScript(() => {
      try { for (const key of ['demo', 'token']) window.localStorage.setItem(`drp.onboarding.v1:${key}`, JSON.stringify({ welcomed: true, done: [] })); } catch { /* storage blocked */ }
    });
    await use(page);
  },
});

export { expect } from '@playwright/test';
