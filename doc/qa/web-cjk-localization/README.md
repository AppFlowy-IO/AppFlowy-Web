# CJK checks on Web · December 17, 2026

[Recorded values](checks.json) · [Application changes](https://github.com/AppFlowy-IO/AppFlowy-Web/commit/43265983a79ef02766af65cf5f17ff02c0a52e66) · [Recovery test](https://github.com/AppFlowy-IO/AppFlowy-Web/commit/af3faf8874d7e6931b46258cea7c08f513973007)

Playwright drove Chromium 145.0.7632.6 at 1280 × 800 against `pnpm run dev`. Signed-in checks used disposable workspace owners on staging. The account email is masked. Workspace names, test documents and timestamps differ between runs. Compare the controls named in each row.

Signed-in comparisons start from the [December 17 Web build](https://github.com/AppFlowy-IO/AppFlowy-Web/commit/82d36b9c1cd53e5cd0761648c0816c4522de9902). Sign-in and formula checks start from [main at 0e5a2301](https://github.com/AppFlowy-IO/AppFlowy-Web/commit/0e5a2301f7b8ce661d1adcc2b92940d4cb7afd25). The patched build is `43265983`. The history-only check also loaded the preview component from [#821](https://github.com/AppFlowy-IO/AppFlowy-Web/pull/821) on both sides.

<a id="w-06"></a>
## W-06 · Board deletion warning

On a Board with three cards, press Arrow Down to select one card. For three cards, extend the selection twice with Shift + Arrow Down. Press Delete, read the count and press Escape. The test compared the selected count with the visible warning and checked that all three card IDs were unchanged after cancellation.

| Language | Before | After |
| --- | --- | --- |
| Simplified Chinese | [One row implied](w-06-chinese-before.png) | [3 行](w-06-chinese-after.png) |
| Korean | [One row implied](w-06-korean-before.png) | [행 3개](w-06-korean-after.png) |
| Traditional Chinese | [English warning](w-06-traditional-before.png) | [3 列](w-06-traditional-after.png) |

All ten confirmations included the correct number in the selected language. English and Japanese served as controls.

<a id="w-01"></a>
## W-01 · English fallback in CJK controls

Open the indicated surfaces in each regional locale. Compare the visible text with the i18next key and source locale. Then save each preference in Account settings, open the same workspace in a fresh English browser profile and check all ten Add view entries again.

| Surface | Before | After |
| --- | --- | --- |
| Simplified Chinese Add view | [Five English choices](w-01-views-before.png) | [Ten Chinese choices](w-01-views-after.png) |
| Korean row templates | [English options](w-01-row-templates-before.png) | [Korean options](w-01-row-templates-after.png) |
| Traditional Chinese account settings | [English field labels](w-01-settings-before.png) | [Localized fields](w-01-settings-after.png) |
| Korean document actions | [Lock, Find and Version history](w-01-document-before.png) | [All three localized](w-01-document-after.png) |
| Simplified Chinese AI Meeting import | [English upload panel](w-01-meeting-before.png) | [Chinese upload panel](w-01-meeting-after.png) |
| Korean Feed | [English comment placeholder](w-01-feed-before.png) | [Korean placeholder](w-01-feed-after.png) |
| Simplified Chinese sign-in | [Password and terms in English](w-01-sign-in-before.png) | [Chinese actions and terms](w-01-sign-in-after.png) |
| Simplified Chinese history with #821 | [English alert and Retry](w-01-history-before.png) | [Chinese alert and Retry](w-01-history-after.png) |

| Locale | English fallback among 21 visible labels | English fallback among 34 lookups | Saved preference in a fresh English profile |
| --- | --- | --- | --- |
| zh-CN | 16 → 0 | 24 → 0 | zh-CN |
| zh-TW | 16 → 0 | 26 → 0 | zh-TW |
| ko-KR | 16 → 0 | 23 → 0 | ko-KR |
| ja-JP | 0 → 0 | 0 → 0 | ja-JP |

Feed and the history error were separate checks. For the selected history preview GET only, return HTTP 200 with application/json and code `-2`. At 10 seconds, check for the translated error and Retry, with Restore disabled. Remove the override and click Retry. All four locales reopened the same version. The Retry UI belongs to #821. This change supplies the translations.

<a id="w-02"></a>
## W-02 · Names in a new Grid

Use the sidebar to create a blank Grid. Check its tab, three columns and three starter rows. Close the browser context and open the same Grid in a new English profile before saving any account language.

[Before, English defaults](w-02-grid-before.png) · [After, Japanese defaults](w-02-grid-after.png) · [Reopened in English](w-02-reopened.png)

| Creator locale | Tab | Columns preserved on reopen |
| --- | --- | --- |
| zh-CN | 网格 | 名称 · 类型 · 完成 |
| zh-TW | 網格 | 名稱 · 類型 · 完成 |
| ko-KR | 그리드 | 이름 · 유형 · 완료 |
| ja-JP | グリッド | 名前 · 種類 · 完了 |

The V1 recipe accepts the tab name. Web saves the field labels alongside the recipe for recovery, updates only the original English seed and checks the persisted document before opening the Grid. Existing Grids are left alone. Automated tests cover a renamed or retyped field, changed row membership, a second writer, a rejected sync and interrupted creation.

<a id="w-03"></a>
## W-03 · Start week on

Open Account settings and expand the weekday selector. Switch the app language and check the choices again. Sunday and Monday now follow the selected language across the four locales.

[Before, Sunday and Monday](w-03-weekdays-before.png) · [After, 日曜日 and 月曜日](w-03-weekdays-after.png)

<a id="w-04"></a>
## W-04 · Document language

Inspect `document.documentElement.lang` and `element.closest('[lang]').lang` on the sign-in email button and the signed-in language selector. The output captures below show the recorded DOM values. All four pairs now match the resolved locale. Screen reader pronunciation remains untested.

[Before, English inherited throughout](w-04-before.png) · [After, resolved language inherited](w-04-after.png) · [Measurements](checks.json)

<a id="w-05"></a>
## W-05 · Browser language detection

Visit `/login?force=true` in a new signed-out browser context for each tag. Check the language and nine sign-in labels. The five variants below now load matching catalogs. The four regional profiles and an English control also passed.

| Browser | Catalog | Before | After |
| --- | --- | --- | --- |
| ja | ja-JP | [English](w-05-japanese-before.png) | [Japanese](w-05-japanese-after.png) |
| zh-Hant | zh-TW | [English](w-05-traditional-before.png) | [Traditional Chinese](w-05-traditional-after.png) |
| ko | ko-KR | English | Korean |
| zh-Hans | zh-CN | English | Simplified Chinese |
| zh-HK | zh-TW | English | Traditional Chinese |

Hong Kong and Macao use the available Traditional Chinese catalog. Explicit script tags take priority over region. The [hook tests](../../../src/components/main/__tests__/useAppLanguage.test.tsx) also cover Macao and conflicting script and region hints.

<a id="t-02"></a>
## T-02 · Formula date expectations

Run the operator matrix in a separate process per time zone. It compares local formula text to a date and time calculated independently with Intl from each fixture instant. Production formatting is unchanged.

```sh
spec=src/application/database-yjs/fields/formula/__tests__/value-combination-operators.test.ts
for zone in Asia/Singapore Asia/Tokyo America/New_York UTC
do
  TZ="$zone" pnpm exec jest --runInBand --no-coverage --runTestsByPath "$spec"
done
```

[Before, three failures outside UTC](t-02-before.png) · [After, both tests pass in each zone](t-02-after.png) · [Jest output excerpts](checks.json)
