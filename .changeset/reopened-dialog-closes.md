---
"react-confirm-alert": patch
---

Escape and an outside click close a reopened `<ConfirmDialog>` or `<Dialog>` at once. Before, a dialog closed while its button was still waiting and then opened again ignored both until the old work ended. Old work that ends late also no longer lets them close the dialog while its new work is still running.
