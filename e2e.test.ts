import { test, expect } from '@playwright/test';

const BASE_URL = process.env.E2E_URL || 'http://localhost:5174';

test.describe('Claude Code Viewer E2E', () => {
  test('full flow: create conversation, submit prompt, see streaming response', async ({
    page,
  }) => {
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });

    // Wait for connection
    await expect(page.locator('.header')).toBeVisible({ timeout: 15000 });

    // Should show runner count
    await expect(page.locator('.server-status .status-text')).toContainText(
      'runner',
      { timeout: 10000 }
    );

    // Click + to create a new conversation
    await page.locator('.new-conv-btn').click();

    // Type a title
    await page.locator('.new-conv-form input').fill('E2E Test Conversation');
    await page.locator('.new-conv-form button').click();

    // Conversation should appear in sidebar
    await expect(
      page.locator('.session-item', { hasText: 'E2E Test Conversation' })
    ).toBeVisible({ timeout: 5000 });

    // It should be auto-selected, showing the prompt bar
    await expect(page.locator('.prompt-input')).toBeVisible({ timeout: 3000 });

    // Type and submit a prompt
    await page.locator('.prompt-input').fill('say just the number 42, nothing else');
    await page.locator('.send-btn').click();

    // Should show the user prompt in the main area
    await expect(
      page.locator('.prompt-content', {
        hasText: 'say just the number 42',
      })
    ).toBeVisible({ timeout: 5000 });

    // Wait for response — runner should pick up the command and stream output
    // This may take up to 30s for Claude to respond
    await expect(page.locator('.text-block pre').first()).toBeVisible({
      timeout: 60000,
    });

    // Verify the response contains "42"
    await page.waitForTimeout(5000); // let streaming finish
    const responseText = await page.locator('.text-block pre').first().textContent();
    expect(responseText).toContain('42');

    // Conversation status should go back to idle
    await expect(page.locator('.session-status.idle')).toBeVisible({
      timeout: 15000,
    });

    // Take screenshot
    await page.screenshot({ path: 'e2e-full-flow.png', fullPage: true });
  });
});
