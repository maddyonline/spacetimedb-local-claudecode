import { test, expect, type Page } from '@playwright/test';

// The previous runner test already wrote data to maincloud.
// This e2e test starts the Vite dev server, opens the UI, and verifies
// the session and content blocks are visible.

test.describe('Claude Code Viewer E2E', () => {
  test('shows existing sessions and content blocks from SpacetimeDB', async ({ page }) => {
    // Navigate to the dev server
    await page.goto('http://localhost:5173', { waitUntil: 'networkidle' });

    // Wait for connection
    await expect(page.locator('.header')).toBeVisible({ timeout: 15000 });

    // Should show "Connected" status
    await expect(page.locator('.status-text')).toHaveText('Connected', { timeout: 15000 });

    // Should show sessions in the sidebar
    await expect(page.locator('.session-item').first()).toBeVisible({ timeout: 15000 });

    // At least one session should exist (from our runner test)
    const sessionCount = await page.locator('.session-item').count();
    expect(sessionCount).toBeGreaterThan(0);

    // The most recent session should have "completed" status
    await expect(page.locator('.session-status')).toBeVisible({ timeout: 5000 });

    // Content should show "hello world" text from the runner test
    await expect(page.locator('.text-block pre')).toBeVisible({ timeout: 10000 });
    const textContent = await page.locator('.text-block pre').textContent();
    expect(textContent).toContain('hello world');

    // Take a screenshot for verification
    await page.screenshot({ path: 'e2e-screenshot.png', fullPage: true });
  });

  test('runner creates a new session visible in the UI in real-time', async ({ page }) => {
    await page.goto('http://localhost:5173', { waitUntil: 'networkidle' });
    await expect(page.locator('.status-text')).toHaveText('Connected', { timeout: 15000 });

    // Count existing sessions
    await page.waitForSelector('.session-item', { timeout: 15000 });
    const initialCount = await page.locator('.session-item').count();

    // Run the runner in background (spawn a process)
    const { exec } = await import('child_process');
    const runnerProc = exec(
      'npx tsx runner.ts "what is 2 plus 2? answer with just the number"',
      { cwd: process.cwd(), env: { ...process.env } }
    );

    // Wait for a new session to appear
    await expect(page.locator('.session-item')).toHaveCount(initialCount + 1, {
      timeout: 30000,
    });

    // Wait for text content to appear (the answer)
    await page.waitForTimeout(5000); // give time for streaming to finish

    // Click on the newest session (first in list since sorted desc)
    await page.locator('.session-item').first().click();

    // Should eventually show some text content
    await expect(page.locator('.text-block pre').first()).toBeVisible({
      timeout: 15000,
    });

    // Take a screenshot
    await page.screenshot({ path: 'e2e-realtime-screenshot.png', fullPage: true });

    // Cleanup
    runnerProc.kill();
  });
});
