import { test, expect } from '@playwright/test';
import {
  AddPageSelectors,
  ModelSelectorSelectors,
  PageSelectors,
  SidebarSelectors,
  ChatSelectors,
  byTestId,
} from '../../support/selectors';
import { generateRandomEmail } from '../../support/test-config';
import { signInAndWaitForApp } from '../../support/auth-flow-helpers';
import { expectChatMessageBoxText } from '../../support/chat-message-box';
import { expandSpace } from '../../support/page/flows';

/**
 * Chat Input Tests
 * Migrated from: cypress/e2e/chat/chat-input.cy.ts
 */
test.describe('Chat Input Tests', () => {
  let testEmail: string;

  test.beforeEach(async () => {
    testEmail = generateRandomEmail();
  });

  test('tests chat input UI controls', async ({ page, request }) => {
    page.on('pageerror', (err) => {
      if (
        err.message.includes('No workspace or service found') ||
        err.message.includes('View not found') ||
        err.message.includes('WebSocket') ||
        err.message.includes('connection') ||
        err.message.includes('Failed to load models') ||
        err.message.includes('Minified React error')
      ) {
        return;
      }
    });

    await signInAndWaitForApp(page, request, testEmail);

    await expect(SidebarSelectors.pageHeader(page)).toBeVisible({ timeout: 30000 });
    await expect(PageSelectors.items(page).first()).toBeAttached({ timeout: 30000 });
    await page.waitForTimeout(2000);

    await expandSpace(page);
    await page.waitForTimeout(1000);

    await PageSelectors.items(page).first().hover({ force: true });
    await page.waitForTimeout(1000);

    await AddPageSelectors.inlineAddButton(page).first().click({ force: true });
    await expect(AddPageSelectors.addAIChatButton(page)).toBeVisible();
    await AddPageSelectors.addAIChatButton(page).click();

    await page.waitForTimeout(2000);
    await expect(ChatSelectors.aiChatContainer(page)).toBeVisible({ timeout: 30000 });

    // Test 1: Format toggle
    const formatGroupExists = await ChatSelectors.formatGroup(page).count();
    if (formatGroupExists > 0) {
      await ChatSelectors.formatToggle(page).click();
      await expect(ChatSelectors.formatGroup(page)).toHaveCount(0);
    }

    await expect(ChatSelectors.formatToggle(page)).toBeVisible({ timeout: 30000 });
    await ChatSelectors.formatToggle(page).click();
    await expect(ChatSelectors.formatGroup(page)).toBeAttached();
    const buttonCount = await ChatSelectors.formatGroup(page).locator('button').count();
    expect(buttonCount).toBeGreaterThanOrEqual(4);
    await ChatSelectors.formatToggle(page).click();
    await expect(ChatSelectors.formatGroup(page)).toHaveCount(0);

    // Test 2: Model selector
    await expect(ModelSelectorSelectors.button(page)).toBeVisible();
    await ModelSelectorSelectors.button(page).click();
    await expect(ModelSelectorSelectors.options(page).first()).toBeAttached();
    await page.mouse.click(0, 0);

    // Test 3: Browse prompts
    await ChatSelectors.browsePromptsButton(page).click();
    const browsePromptsDialog = page.getByRole('dialog', { name: 'Browse prompts' });

    await expect(browsePromptsDialog).toBeAttached();
    await expect(browsePromptsDialog).toBeVisible();

    const card = browsePromptsDialog.getByRole('group', { name: 'Rewrite Content', exact: true });
    const preview = card.getByRole('button', { name: /^Rewrite Content/ });
    const usePrompt = card.getByRole('button', { name: 'Use prompt', exact: true });

    await preview.hover();
    await expect(usePrompt).toHaveCSS('opacity', '1');
    const previewBox = await preview.boundingBox();
    const actionBox = await usePrompt.boundingBox();

    expect(previewBox!.x + previewBox!.width).toBeLessThanOrEqual(actionBox!.x);
    await page.mouse.move(0, 0);
    await preview.focus();
    await page.keyboard.press('Tab');
    await expect(usePrompt).toBeFocused();
    await expect(usePrompt).toHaveCSS('opacity', '1');

    await page.keyboard.press('Escape');
    await expect(browsePromptsDialog).not.toBeAttached();

    // Test 4: Related views
    await ChatSelectors.relatedViewsButton(page).click();
    await expect(ChatSelectors.relatedViewsPopover(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(ChatSelectors.relatedViewsPopover(page)).toHaveCount(0);
  });

  test('tests chat input message handling', async ({ page, request }) => {
    page.on('pageerror', (err) => {
      if (
        err.message.includes('No workspace or service found') ||
        err.message.includes('View not found') ||
        err.message.includes('WebSocket') ||
        err.message.includes('connection') ||
        err.message.includes('Failed to load models') ||
        err.message.includes('Minified React error')
      ) {
        return;
      }
    });

    await signInAndWaitForApp(page, request, testEmail);

    await expect(SidebarSelectors.pageHeader(page)).toBeVisible({ timeout: 30000 });
    await expect(PageSelectors.items(page).first()).toBeAttached({ timeout: 30000 });
    await page.waitForTimeout(2000);

    await expandSpace(page);
    await page.waitForTimeout(1000);

    await PageSelectors.items(page).first().hover({ force: true });
    await page.waitForTimeout(1000);

    await AddPageSelectors.inlineAddButton(page).first().click({ force: true });
    await expect(AddPageSelectors.addAIChatButton(page)).toBeVisible();
    await AddPageSelectors.addAIChatButton(page).click();

    await page.waitForTimeout(3000);
    await expect(ChatSelectors.aiChatContainer(page)).toBeVisible({ timeout: 30000 });

    // Mock API endpoints
    await page.route('**/api/chat/**/message/question{,?**}', async (route) => {
      const postData = route.request().postDataJSON();
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 0,
          data: {
            message_id: Date.now().toString(),
            content: postData?.content || 'Test message',
            chat_id: 'test-chat-id',
          },
          message: 'success',
        }),
      });
    });

    await page.route('**/api/chat/**/answer/stream{,?**}', async (route) => {
      await route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
        body: 'data: {"content":"Test response","type":"message"}\n\n',
      });
    });

    // The plain input, or the editor with an @ menu where the server allows mentions.
    const messageBox = ChatSelectors.messageBox(page);
    const clearDraft = async () => {
      // fill('') can send Delete before Slate receives the browser's selectionchange.
      await messageBox.press('ControlOrMeta+a');
      await messageBox.evaluate(() => new Promise<number>((resolve) => requestAnimationFrame(resolve)));
      await messageBox.press('Backspace');
      await expectChatMessageBoxText(page, '');
    };

    // Test 1: Check the message box exists and is ready
    await expect(messageBox).toBeVisible();
    await expectChatMessageBoxText(page, '');

    // Test 2: Keyboard interactions
    await expect(messageBox).toBeEnabled();
    await messageBox.fill('First line');
    await expectChatMessageBoxText(page, /First line/);

    await page.waitForTimeout(500);

    await messageBox.press('Shift+Enter');
    await messageBox.type('Second line');
    await expectChatMessageBoxText(page, /First line\nSecond line/);

    // Test 3: The message box grows with its lines
    const initialBox = await messageBox.boundingBox();
    const initialHeight = initialBox?.height ?? 0;

    await clearDraft();
    await messageBox.fill('Line 1');
    await messageBox.press('Shift+Enter');
    await messageBox.type('Line 2');
    await messageBox.press('Shift+Enter');
    await messageBox.type('Line 3');
    await messageBox.press('Shift+Enter');
    await messageBox.type('Line 4');

    await page.waitForTimeout(500);

    const newBox = await messageBox.boundingBox();
    const newHeight = newBox?.height ?? 0;
    expect(newHeight).toBeGreaterThanOrEqual(initialHeight);

    // Test 4: Button states
    const sendButton = ChatSelectors.sendButton(page);

    await clearDraft();
    await expect(sendButton).toBeDisabled();
    await messageBox.fill('Test message');
    await expect(sendButton).toBeEnabled();

    // Test 5: Message sending
    await messageBox.fill('Hello world');
    await page.waitForTimeout(500);

    const questionPromise = page.waitForRequest('**/api/chat/**/message/question{,?**}');
    await sendButton.click();
    await questionPromise;

    await page.waitForTimeout(2000);
    await expect(messageBox).toBeVisible();
    await expectChatMessageBoxText(page, '');

    // Test 6: Special characters
    await page.waitForTimeout(1000);
    const specialMessage = 'Test with special: @#$%';
    await expect(messageBox).toBeEnabled();
    await messageBox.fill(specialMessage);
    await page.waitForTimeout(500);
    await expectChatMessageBoxText(page, specialMessage);

    // Test 7: Enter sends message
    await clearDraft();

    const questionPromise2 = page.waitForRequest('**/api/chat/**/message/question{,?**}');
    await messageBox.fill('Quick test');
    await messageBox.press('Enter');
    await questionPromise2;

    await page.waitForTimeout(2000);
    await expectChatMessageBoxText(page, '');

    // Test 8: Typing on after sending starts the next question
    let saveQuestion = () => {};
    const saving = new Promise<void>((resolve) => {
      saveQuestion = resolve;
    });

    await page.route('**/api/chat/**/message/question{,?**}', async (route) => {
      await saving;
      await route.fallback();
    });
    await expect(sendButton).toBeVisible();
    await messageBox.fill('When does the harbor open?');
    await messageBox.press('Enter');
    await messageBox.pressSequentially('And when does it close?');
    await expectChatMessageBoxText(page, 'And when does it close?');

    const questionSaved = page.waitForResponse('**/api/chat/**/message/question{,?**}');

    saveQuestion();
    await questionSaved;
    await page.waitForTimeout(2000);
    await expectChatMessageBoxText(page, 'And when does it close?');
  });
});
