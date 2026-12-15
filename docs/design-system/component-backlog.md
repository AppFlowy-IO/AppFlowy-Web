# Component backlog

These are feature compositions pending design-system review. This inventory
uses the project component library and recorded interactions. Live Figma
annotations were unavailable during the review.

## Candidate components

| Candidate | Status | Web uses | Composition and locations | First logged |
| --- | --- | --- | --- | --- |
| Labeled checkbox | Discuss | 4 | `TemplateChoiceField` uses `Label`, the database `CheckboxIndicator` and native input semantics. Used twice in `ApplyTemplate`, once in `TemplateTextInput` and once in `TemplateRelationFilter`. | 2026-12-15 |
| Single-choice field | Discuss | 3 | `TemplateSelect` uses `Label`, an outlined `Button` and `DropdownMenuRadioGroup` with selected ticks. Used twice in `TemplateRepeatDialog` and once in `ApplyTemplate`. | 2026-12-15 |
| Labeled radio choice | Watching | 2 | `TemplateChoiceField` combines a native radio group with the template check-circle icons and `Label` for Append and Replace in `ApplyTemplate`. | 2026-12-15 |
| Weekday selector | Watching | 1 | `WeekdayPicker` in `TemplateRepeatDialog` uses seven outlined buttons with selected, disabled and focus states. It requires at least one selection and keeps the same bounds as frequency changes. | 2026-12-15 |

The files above are in [database templates](../../src/components/database/components/template/).
Keep these compositions scoped to templates until their behavior has been
reviewed for wider use.

## Component gaps

| Component | Gap | Current treatment |
| --- | --- | --- |
| `CheckboxIndicator` | Only the visible check mark is shared. | Keep native form behavior, label association, focus, Space and disabled handling in the feature. |
| `Button` | No selectable variant or built-in keyboard focus treatment. | Add an offset focus outline on the standalone action and an inset outline for list items. Weekdays use the theme selection fill with primary text. |
