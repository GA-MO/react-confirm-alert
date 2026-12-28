---
'react-confirm-alert': patch
---

A prompt stays busy while an async `validate` or `onSubmit` runs, as `confirm` does with `onConfirm`: Escape, Cancel and outside clicks wait. Before, `prompt()` could resolve `null` for work that `validate` went on to finish, and `<ConfirmDialog kind="prompt">` could call `onSubmit` after it was closed, or once more for every click on OK.
