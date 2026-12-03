# Import dialog layout diagnosis

## Reproduction setup

- Branch: `ui/fix-import-dialog`
- App/API: local Vite + API stack on `127.0.0.1:5175` / `127.0.0.1:8010`, isolated test database `hardware_store_test`
- Account: `admin@fixture.local` (admin import permission)
- Flow: log in, open Assets, click **Import**, inspect the live dialog
- Browser: headless Chromium and Firefox, viewport height 900px
- No screenshots were captured or saved.
- Theme was toggled between the app's `light` and `dark` root classes. Geometry did not change between themes.
- A `/realtime` websocket 404 appeared in the local test stack; it did not prevent the tested page or dialog from working.

## Before measurements

Dialog and content geometry (header/dropzone/footer boxes use the same horizontal bounds at each viewport):

| Browser  | Viewport | Dialog bounds (x, y, w, h) | Dialog body `scrollWidth/clientWidth` | Title top/bottom | Description top/bottom | Intersects |
| :------- | -------: | :------------------------- | :------------------------------------ | :--------------- | :--------------------- | :--------- |
| Chromium |      360 | 12, 227, 336, 446          | 414 / 334                             | 252 / 273        | 265 / 313              | Yes, 8px   |
| Chromium |      768 | 96, 245, 576, 410          | 774 / 574                             | 270 / 291        | 283 / 315              | Yes, 8px   |
| Chromium |     1440 | 432, 245, 576, 410         | 774 / 574                             | 270 / 291        | 283 / 315              | Yes, 8px   |
| Firefox  |      360 | 12, 227, 336, 446          | 334 / 334                             | 252 / 273        | 265 / 313              | Yes, 8px   |
| Firefox  |      768 | 96, 245, 576, 410          | 574 / 574                             | 270 / 291        | 283 / 315              | Yes, 8px   |
| Firefox  |     1440 | 432, 245, 576, 410         | 574 / 574                             | 270 / 291        | 283 / 315              | Yes, 8px   |

| Browser  | Viewport | Theme | Download button width/height | Text line boxes | Disabled opacity | Disabled text contrast |
| :------- | -------: | :---- | :--------------------------- | --------------: | ---------------: | ---------------------: |
| Chromium |      360 | light | 82.8 / 44px                  |               2 |              0.5 |                 2.28:1 |
| Chromium |      360 | dark  | 82.8 / 44px                  |               2 |              0.5 |                 1.08:1 |
| Chromium |      768 | light | 141 / 36px                   |               2 |              0.5 |                 1.68:1 |
| Chromium |      768 | dark  | 141 / 36px                   |               2 |              0.5 |                 1.12:1 |
| Chromium |     1440 | light | 141 / 36px                   |               2 |              0.5 |                 1.31:1 |
| Chromium |     1440 | dark  | 141 / 36px                   |               2 |              0.5 |                 1.83:1 |
| Firefox  |      360 | light | 82.6 / 44px                  |               2 |              0.5 |                 2.28:1 |
| Firefox  |      360 | dark  | 82.6 / 44px                  |               2 |              0.5 |                 1.19:1 |
| Firefox  |      768 | light | 140.6 / 36px                 |               2 |              0.5 |                 1.95:1 |
| Firefox  |      768 | dark  | 140.6 / 36px                 |               2 |              0.5 |                 2.41:1 |
| Firefox  |     1440 | light | 140.6 / 36px                 |               2 |              0.5 |                 1.53:1 |
| Firefox  |     1440 | dark  | 140.6 / 36px                 |               2 |              0.5 |                 3.28:1 |

Contrast values are the composited foreground/background ratio calculated from computed button colors, the dialog surface, and the disabled opacity. All are below 4.5:1.

The measured horizontal bounds of title, template card, dropzone, and footer were aligned: x=37..323 at 360px, x=121..647 at 768px, and x=457..983 at 1440px. Thus S5's outer horizontal inset mismatch was **not reproduced** in this run; each block inherited the same 24px content padding plus border. The inner card padding and centered dropzone contents are intentional and are not an outer inset discrepancy.

The overflowing element was `input[type=file].sr-only` inside the dropzone. At 360px its box was x=93..427, width 334px; at 768px x=297..871, width 574px; at 1440px x=633..1207, width 574px. It was positioned `absolute`, had computed `width` equal to the full input/container width, `min-width: 0`, `white-space: nowrap`, `margin: -1px`, and `padding: 0 12px`. Chromium included this out-of-bounds box in the dialog content's `scrollWidth`; Firefox clipped it from `scrollWidth`, although its box still extended beyond the dialog.

## Causes identified before changes

1. **S1 — title/description overlap:** [AssetImportDialog.tsx](../apps/web/src/components/assets/AssetImportDialog.tsx#L66) renders the title directly before a paragraph with `-mt-2` at line 67. The negative 8px margin moves the description into the title's 21px line box. The asset dialog bypasses the shared header structure.
2. **S2 — horizontal overflow:** [AssetImportDialog.tsx](../apps/web/src/components/assets/AssetImportDialog.tsx#L102) uses the shared `Input` with `sr-only` at line 109, but the dropzone label is not a positioning/clipping boundary. [input.tsx](../apps/web/src/components/ui/input.tsx#L25) gives every input `w-full`; the absolutely positioned screen-reader-only file input therefore retains a full content width and extends outside the dialog. [dialog.tsx](../apps/web/src/components/ui/dialog.tsx#L39) sets `overflow-y-auto`, which computes horizontal overflow as `auto`.
3. **S3 — template action wraps:** [AssetImportDialog.tsx](../apps/web/src/components/assets/AssetImportDialog.tsx#L72) uses a `justify-between` flex row without `min-w-0` on the text child or a no-wrap action button. The button's default white-space is `normal`, so its label splits into two lines at both tested breakpoints.
4. **S4 — disabled text contrast:** [button.tsx](../apps/web/src/components/ui/button.tsx#L45) applies `disabled:opacity-50` to every button. Compositing the primary foreground and background at 50% over the dialog surface produces the measured sub-4.5:1 ratios above.
5. **S5 — horizontal inset mismatch:** not reproduced; measured outer bounds align at all three widths. Shared `DialogContent` supplies the common padding in [dialog.tsx](../apps/web/src/components/ui/dialog.tsx#L39). The shared layout will preserve and make this alignment explicit.

## Overlay inventory in scope

`docs/UI_INVENTORY.md` lists these dialog/drawer/sheet IDs. The shared `DialogContent` primitive underlies direct dialogs and the `Drawer`/`ActionDialogLayout` wrappers; changing it can affect all entries.

| Area                   | Inventory IDs                                                     |
| :--------------------- | :---------------------------------------------------------------- |
| Navigation             | `NAV-02`                                                          |
| Employees              | `EMP-02`, `EMP-03`, `EMP-09`                                      |
| Master data            | `MD-02`, `MD-04`, `MD-06`, `MD-08`, `MD-10`                       |
| Assets and maintenance | `AST-02` through `AST-09`, `AST-12`, `AST-13`                     |
| Software               | `SFT-02`, `SFT-04`, `SFT-05`, `SFT-06`                            |
| Credentials            | `CRD-02` through `CRD-06`, `CRD-08`, `CRD-10`, `CRD-12`, `CRD-15` |
| Requests               | `REQ-03`, `REQ-07`                                                |
| Offboarding            | `OFF-02`, `OFF-04`                                                |
| Reports                | `REP-03`, `REP-04`, `REP-05`                                      |
| Users                  | `USR-02`                                                          |
| Universal overlays     | `UNI-03`, `UNI-04`                                                |

The code search also found shared `DialogContent` use in `pages/DesignSystem.tsx`, `pages/ReportPage.tsx`, `components/maintenance/CompleteMaintenanceDialog.tsx`, `components/common/TableFilters/TableFilterPanel.tsx`, `components/common/Drawer.tsx`, both navigation dialogs in `components/layout/AppShell.tsx`, and the direct asset/software dialogs. `UNI-02` covers the filter panel; the design-system demonstration and AppShell quick-navigation dialog are not separately listed as dialog IDs in the current inventory. The complete search also found `ActionDialogLayout` consumers in employee, credential, request, and credential-access-log modules; these are represented by their respective inventory IDs above.

## Planned shared remediation

- Use the shared dialog header/title/description structure and reserve close-button space.
- Keep the file picker accessible and keyboard-operable while constraining its actual hit target to the visible select control; share the dropzone behavior with employee imports.
- Make the template card responsive, keep its action label on one line, and stack the action on narrow screens.
- Replace opacity-only disabled styling with explicit token-based disabled colors and provide an actionable disabled reason.
- Keep dialog content within the shared inset, prevent horizontal scrolling, and retain Radix focus, Escape, return-focus, and scroll-lock behavior.
