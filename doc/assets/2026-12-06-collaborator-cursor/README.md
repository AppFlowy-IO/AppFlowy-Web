# Collaborator cursor overlap · December 6, 2026

Two browser sessions edited adjacent paragraphs in the same document. Watch the end of “North marker. Amber dispatch ready.” as the second session types on the South line. The patched editor keeps the first line readable. Hovering or keyboard-focusing the small marker opens the original compact name popup above the caret, in the collaborator’s color.

![Cropped comparison of the two paragraphs as both sessions type](preview.gif)

| Original editor | Patched editor |
| --- | --- |
| [Watch the full before recording](before.mp4) | [Watch the full after recording](after.mp4) |
| The name overlaps the last 27.31 × 10.61 CSS pixels of the North text. | The marker clears the North text by 6.39 CSS pixels. On hover, the name appears in a 110.59 × 24 pixel popup with the same purple fill as the caret. Moving away dismisses it. |

## Reproduction

1. Open the same document in two independent Web sessions. Use a 1280 × 800 viewport and 100% zoom. Start with three paragraphs containing “North marker.”, “South marker.” and “Retain this line.”
2. In the first session, append “ Amber dispatch ready.” to the North paragraph and keep the document open.
3. In the second session, append “ Coral intake ready.” to the South paragraph. Observe the name or marker from the first session.
4. On the patched build, hover or keyboard-focus the marker to inspect the name. Confirm both paragraphs remain editable.

The recordings show the observer’s browser. Each recording used a fresh document, one disposable account and two isolated Chromium sessions with independently generated device IDs. Both local Web builds used the staging Cloud for authentication, document sync and remote cursor updates. Both sessions received the other edit. The accounts were deleted after recording, and fresh sign-in was rejected.

The before recording uses Web commit `d23bc6ad`. The full-frame MP4s preserve the original viewport. The animated preview crops those recordings to the affected text. Automated Chromium tests cover both a caret and a ranged selection, including a narrow viewport, a long name, keyboard dismissal, and clicking into the editor beside the caret.
