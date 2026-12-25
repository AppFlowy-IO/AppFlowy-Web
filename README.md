# Workspace navigation and sign-in

[Before and after at full size](full-screens.png) · [Source changes](https://github.com/AppFlowy-IO/AppFlowy-Web/compare/fec3cc8b3489c4511d1577ae6acd1b6c11696171...df852902b1bb0523772eb3a000cdb4565189e946)

![The workspace sidebar in light and dark mode and the desktop sign-in form, before on the left and after on the right](overview.png)

## Recordings

| Flow | Side by side | Before | After |
| --- | --- | --- | --- |
| Sidebar resizing, Search and keyboard shortcuts | [Compare](compare-workspace.mp4) | [Before](before-workspace.mp4) | [After](after-workspace.mp4) |
| Dark mode menus, Rename and Share | [Compare](compare-menus.mp4) | [Before](before-menus.mp4) | [After](after-menus.mp4) |
| Sign-in options and password entry | [Compare](compare-signin.mp4) | [Before](before-signin.mp4) | [After](after-signin.mp4) |
| Dark mode password recovery on a narrow screen | [Compare](compare-phone.mp4) | [Before](before-phone.mp4) | [After](after-phone.mp4) |

The recordings use Chromium, a local test workspace and the same actions on both commits. The desktop viewport was 1280 × 800. The phone viewport was emulated at 390 × 844. The desktop sign-in recording uses a test list of identity providers and exercises the layout without contacting an OAuth provider.

## Motion review

Locations refer to the original files under `src/components` at `fec3cc8b`. Timings use `--af-ease-out`, defined as `cubic-bezier(0.23, 1, 0.32, 1)`, unless specified otherwise.

| # | Severity | Category | Location | Finding | Fix summary |
| --- | --- | --- | --- | --- | --- |
| 1 | High | Direct manipulation | `app/MainLayout.tsx:70`, `_shared/outline/Resizer.tsx:29` | The editor lagged behind the sidebar during a drag. | Apply the same width immediately, capture the pointer and clamp it to the available space. |
| 2 | High | Keyboard navigation | `app/search/ViewList.tsx:114` | Smooth scrolling could trail repeated arrow keys. A minimum list height left blank space. | Scroll directly to the nearest result and size the panel to its contents. |
| 3 | Medium | Position | `ui/dropdown-menu.tsx:43`, `ui/popover.tsx:114`, `ui/dialog.tsx:72` | Popups could scale from the wrong origin and dialog motion competed with centering. | Anchor menus to their triggers and keep dialogs centered. Fade and scale from 97% over 160 ms for menus and 200 ms for dialogs. Dismiss immediately to release focus and scrolling. |
| 4 | Medium | Timing | `ui/tooltip.tsx:64`, `ui/switch.tsx:35` | Instant tooltips still animated, and the switch track transitioned every property. | Fade only delayed hints for 125 ms. Limit switch transitions to track color and thumb position for 150 ms. |
| 5 | Medium | Focus | `login/LoginProvider.tsx:261` | Provider choices appeared one by one. | Show the first choices immediately. Revealing more options by keyboard focuses the first new choice immediately. |

## Opportunities

| # | Location | Today | Purpose | Frequency | Suggested motion |
| --- | --- | --- | --- | --- | --- |
| 1 | `ui/button.tsx:8` | Primary actions had no distinct press state. | Confirm a pointer press | Tens per day | Scale enabled standalone primary and destructive actions to 0.97 in 100 ms and back to 1 in 160 ms using `--af-ease-out`. With reduced motion, change opacity to 0.8 in 100 ms using `ease`. |
| 2 | `login/LoginProvider.tsx:279` | More options delayed access to individual providers. | Connect the disclosure to its additional choices | Infrequent | On pointer activation, fade the group from opacity 0 to 1 in 160 ms using `--af-ease-out`. With reduced motion, use 100 ms and `ease`. |

## Rejected candidates

- **Search and sidebar shortcuts** are frequent keyboard actions. An entrance animation would delay their feedback.
- **Sidebar resizing** needs to follow the pointer even when the drag reverses. Easing the width would recreate the alignment problem.
- **Document lists** carry information that people scan while navigating. Staggering results would move their targets.

## Verdict

Keeping the sidebar and editor together was the most consequential change. In one scripted drag with a direction reversal, the largest separation fell from 105.3 CSS pixels across 157 frames to zero across 159 frames. The remaining motion is brief and reserved for actions and overlays. The two opportunities above are implemented in the comparison build.
