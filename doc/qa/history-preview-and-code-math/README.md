# Web regression checks · 2026-12-17

Before [`0e5a2301`](https://github.com/AppFlowy-IO/AppFlowy-Web/commit/0e5a2301f7b8ce661d1adcc2b92940d4cb7afd25) · After [`336cbea7`](https://github.com/AppFlowy-IO/AppFlowy-Web/commit/336cbea7a1a0c60898548a71f8b4cdcef5a1c8de)

## F-01 · Missing document version

Playwright drove the real Web editor and history modal in Chromium 145.0.7632.6 at 1280 × 800 on a local development build. A disposable staging owner opened Field Notes. The browser supplied a fixed one-item history list and the same Yjs update from the editor on both builds.

1. Open Version history and check that **Maple trail 417** appears. Close the dialog.
2. For the selected preview GET only, return HTTP 200 with JSON `{"code":-2,"message":"missing collab"}`. Open history again.
3. Check the selected item, error, editor count and Restore at one and ten seconds.
4. Return the original bytes. On the original build, reopen history. On the patched build, click **Retry**. Both builds should display the original marker again. Leave Restore untouched.

| Stage | Before | After |
| --- | --- | --- |
| Initial snapshot | One editor, Restore enabled | One editor, Restore enabled |
| Missing snapshot at 1 s and 10 s | No editor, no alert, Restore enabled | No editor, missing-content alert, Retry available, Restore disabled |
| Recovery | Reopened dialog and fetched list again | Retried only the selected preview. One editor, Restore enabled |

[Before at 10 s](history-before.png) · [After at 10 s](history-after.png) · [Regression tests](../../../src/components/document/history/__tests__/DocumentHistoryModal.test.tsx)

## T-01 · Code rendering and the emoji stylesheet

Playwright Chromium used the presentation fixture at 1440 × 1100. The same test ran on both revisions. The fixture serves the exact global emoji stylesheet GET locally. A different URL, a fetch to that URL and a POST all reached the blocking handler in an independent browser check.

```sh
pnpm exec playwright test -c playwright.presentation.config.ts playwright/e2e/presentation/code-math.spec.ts -g "renders code with the native surface" --workers=1
```

[Before output](code-math-before.png) · [After output](code-math-after.png) · [Playwright spec](../../../playwright/e2e/presentation/code-math.spec.ts)

### Before output

```text
Running 1 test using 1 worker

  ✘  1 playwright/e2e/presentation/code-math.spec.ts:65:1 › renders code with the native surface, local syntax highlighting, language labels and exact whitespace (10.9s)

    Error: expect(received).toEqual(expected) // deep equality

    - Expected  - 1
    + Received  + 3

    - Array []
    + Array [
    +   "https://fonts.googleapis.com/css2?family=Noto+Color+Emoji&display=swap",
    + ]

      101 |   );
      102 |   expect(await page.evaluate(() => 'presentationInjected' in window)).toBe(false);
    > 103 |   expect(external).toEqual([]);
          |                    ^

  1 failed
```

### After output

```text
Running 1 test using 1 worker

  ✓  1 playwright/e2e/presentation/code-math.spec.ts:68:1 › renders code with the native surface, local syntax highlighting, language labels and exact whitespace (9.0s)

  1 passed (11.7s)
```
