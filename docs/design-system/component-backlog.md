# Component backlog

These are feature compositions pending design-system review. The review
used the December 15, 2026 offline Design System 2.0 guides, the project
component library and recorded interactions.

## Candidate components

| Candidate | Status | Web uses | Composition and locations | First logged |
| --- | --- | --- | --- | --- |
| Person mention preview | Watching | 4 | `_shared/profile/ProfileHoverCard.tsx` combines Tooltip, Avatar, PreviewBanner and profile Markdown for document bodies, row bodies, row titles and Text properties. The trigger supplies the person and workspace. The shared card checks access before showing contact details. | 2026-12-22 |
| Page mention preview | Watching | 2 | Row title and Text property in `CellMentionPreviews.tsx` use Tooltip, PageIcon and ViewCoverContent with the outline path. | 2026-12-22 |
| Labeled checkbox | Discuss | 4 | `TemplateChoiceField` uses `Label`, the database `CheckboxIndicator` and native input semantics. Used twice in `ApplyTemplate`, once in `TemplateTextInput` and once in `TemplateRelationFilter`. | 2026-12-15 |
| Single-choice field | Discuss | 4 | `TemplateSelect` uses `Label`, an outlined `Button` and `DropdownMenuRadioGroup` with selected ticks. Used twice in `TemplateRepeatDialog`, once in `ApplyTemplate` and once for the transcript language in `MeetingNotesPanel`. | 2026-12-15 |
| Truncated label | Discuss | 10 | `TemplateLabel` uses `Tooltip` for clipped names and default captions in the menu, the two-line editor banner, Repeat, Apply and the single-choice fields. It also handles keyboard focus on the enclosing control. | 2026-12-15 |
| Dynamic property choice | Watching | 1 | `RowPropertyCell` pairs a `Button` and `Tooltip` with `TemplatePropertyOptions`. Dates, people and self-relations use the same control. `DropdownMenuItemTick` marks the selected choice, including the fixed value. | 2026-12-16 |
| Weekday selector | Watching | 1 | `WeekdayPicker` in `TemplateRepeatDialog` uses seven outlined buttons and weekday tooltips with selected, disabled and focus states. It keeps a programmatic group label and a consistent type weight for all seven days. At least one day must stay selected. Its bounds stay fixed when the frequency changes. | 2026-12-15 |

The template components above are in [database templates](../../src/components/database/components/template/).
Keep these compositions scoped to templates until their behavior has been
reviewed for wider use.

## Presentation settings

| Candidate | Status | Web uses | Composition and locations | First logged |
| --- | --- | --- | --- | --- |
| Selectable button group | Watching | 2 | Design and slide count in `SlideGenerationSetup` use outlined buttons with pressed states and semantic selection colors. | 2026-12-16 |
| Presentation checkboxes | Watching | 2 | Template reuse and database properties use `Label`, native checkbox semantics and `CheckboxIndicator`. | 2026-12-16 |

## AI Meeting

| Candidate | Status | Web uses | Composition and locations | First logged |
| --- | --- | --- | --- | --- |
| Meeting destination picker | Watching | 2 | `MeetingDestinationPicker` combines an outlined button, popover, search input and choices with a selected tick. It displays page paths and database names for the default location and recurring meeting rules. | 2026-12-21 |
| Recurring meeting rule | Watching | 1 | `MeetingFilingSettings` combines the Calendar series list and destination picker with Edit and Remove actions in the Filing tab. | 2026-12-21 |
| Meeting section picker | Watching | 1 | `AIMeetingBlock` uses the language selector's native select pattern with section icons in narrow columns, matching Desktop’s 480px breakpoint. | 2026-12-21 |
| Recording controls | Watching | 2 | `MeetingRecordingControls` combines an elapsed timer with pause, resume and stop buttons in the meeting and the floating bar. | 2026-12-21 |
| Meeting recovery | Watching | 1 | `RecoveryActions` groups transcript recovery, audio download and a discard confirmation using `AlertDialog`. | 2026-12-21 |
| Speaker editor | Watching | 1 | `SpeakerPicker` combines a speaker name button and tooltip with a popover, editable name, workspace member results and actions for one segment or all matching segments. | 2026-12-21 |

## Inline notices

| Candidate | Status | Web uses | Composition and locations | First logged |
| --- | --- | --- | --- | --- |
| Dismissible warning | Watching | 2 | [ClientCompatibilityBanner](../../src/components/app/compatibility/ClientCompatibilityBanner.tsx) and [DeckSourceWarning](../../src/components/presentation/DeckSourceWarning.tsx) use a warning icon, a status message and a labeled ghost button to dismiss the notice. The deck preview combines warnings for the displayed version. | 2026-12-23 |

## Component gaps

| Component | Gap | Current treatment |
| --- | --- | --- |
| `CheckboxIndicator` | Only the visible check mark is shared. | Keep native form behavior, label association, focus, Space and disabled handling in the feature. |
| `Button` | No selectable variant or built-in keyboard focus treatment. | Use the row menu for Apply template and an inset focus outline for saved choices. Weekdays use the theme selection fill with primary text. |
| Primary button contrast | White text on the default blue fill measures 2.32:1 in the template dialog. | Review the shared foreground and background tokens across Web and Flutter before changing either client. |
| Resizable instructions | `TextareaAutosize` controls height and disables manual resizing. | Keep the native three-row textarea with Web field tokens and vertical resizing. |
| Template upload and palette | File selection and native color inputs have no equivalent shared controls. | Preserve the native pickers and use existing Web tokens and icons. |
| Presentation disclosures | No shared disclosure with native details behavior. | Keep `details` and `summary` with the AppFlowy chevron for More settings. |
| Document breadcrumb | The header collapses by item count and has no current-page hint. Flutter's document block collapses by available width. | `BreadcrumbBlock.tsx` combines the shared title resolver, ghost buttons, tooltips and a dropdown for hidden ancestors. One Web use, watching since 2026-12-17. |
