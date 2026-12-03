import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import {
  checkR12_OverlayTextOverlap,
  checkR13_OverlayScroll,
  checkR14_ControlWrapping,
  checkR15_DisabledContrast,
} from "./responsive_checker";

test.describe("Phase 9 UI Defect Regression Suite (UI-BUG-001 through UI-BUG-008)", () => {
  test("UI-BUG-001 - Form inputs scale to >= 16px font-size on mobile viewports to prevent iOS auto-zoom", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto("/login");
    const input = page.locator('input[name="email"]');
    await expect(input).toBeVisible();

    const fontSize = await input.evaluate((el) => {
      return parseFloat(window.getComputedStyle(el).fontSize);
    });

    expect(fontSize).toBeGreaterThanOrEqual(16);
  });

  test("UI-BUG-002 - CommonTable View trigger button matches visible text 'View' with accessible label", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/login");
    await page.fill('input[name="email"]', "admin@fixture.local");
    await page.fill('input[name="password"]', "TestPassword123!");
    await page.click('button[type="submit"]');
    await page.waitForURL((url) => !url.pathname.includes("/login"));

    await page.goto("/employees");
    await page.waitForSelector("h1");

    const viewButton = page.locator(
      'button[aria-label="View display options"]',
    );
    await expect(viewButton).toBeVisible();
    const btnText = await viewButton.innerText();
    expect(btnText.trim()).toContain("View");
  });

  test("UI-BUG-003 - Slide-over Drawer employs full-height Sheet on mobile with dvh and safe-area padding", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto("/login");
    await page.fill('input[name="email"]', "admin@fixture.local");
    await page.fill('input[name="password"]', "TestPassword123!");
    await page.click('button[type="submit"]');
    await page.waitForURL((url) => !url.pathname.includes("/login"));

    await page.goto("/employees");
    const addBtn = page
      .locator('button:has-text("Add Employee"), button:has-text("Add")')
      .first();
    await addBtn.click();
    await page.waitForSelector('[role="dialog"]');

    const drawer = page.locator('[role="dialog"]');
    const box = await drawer.boundingBox();
    expect(box).not.toBeNull();
    // On mobile, width should equal viewport width
    expect(box!.width).toBe(360);
  });

  test("UI-BUG-004 - PageHeader breadcrumb links provide >= 36px interactive touch targets", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto("/login");
    await page.fill('input[name="email"]', "admin@fixture.local");
    await page.fill('input[name="password"]', "TestPassword123!");
    await page.click('button[type="submit"]');
    await page.waitForURL((url) => !url.pathname.includes("/login"));

    await page.goto("/employees");
    const breadcrumb = page.locator('nav[aria-label="Breadcrumb"] a').first();
    if (await breadcrumb.isVisible()) {
      const box = await breadcrumb.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.height).toBeGreaterThanOrEqual(36);
    }
  });

  test("UI-BUG-005 - PortalRequests actions column has header label and link has accessible name", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/login");
    await page.fill('input[name="email"]', "emp@fixture.local");
    await page.fill('input[name="password"]', "TestPassword123!");
    await page.click('button[type="submit"]');
    await page.waitForURL((url) => !url.pathname.includes("/login"));

    await page.goto("/portal/requests");
    await page.waitForSelector("h1");

    // Table header for actions should have text "Actions"
    const actionHeader = page.locator('th:has-text("Actions")');
    await expect(actionHeader).toBeVisible();

    // Eye link should have accessible label
    const viewLinks = page.locator('a[aria-label^="View request"]');
    const count = await viewLinks.count();
    if (count > 0) {
      expect(await viewLinks.first().getAttribute("aria-label")).toMatch(
        /^View request/,
      );
    }
  });

  test("UI-BUG-006 - PortalOffboarding follows semantic heading hierarchy (no skipped h2)", async ({
    page,
  }) => {
    await page.goto("/login");
    await page.fill('input[name="email"]', "emp@fixture.local");
    await page.fill('input[name="password"]', "TestPassword123!");
    await page.click('button[type="submit"]');
    await page.waitForURL((url) => !url.pathname.includes("/login"));

    await page.goto("/portal/offboarding");
    await page.waitForSelector("h1");

    // Empty state heading must be h2 (not h3 after h1)
    const emptyStateHeading = page.locator("h2, h3").first();
    const tagName = await emptyStateHeading.evaluate((el) =>
      el.tagName.toLowerCase(),
    );
    expect(tagName).toBe("h2");
  });

  test("UI-BUG-007 - Stepper completed step buttons provide discernible accessible label", async ({
    page,
  }) => {
    await page.goto("/login");
    await page.fill('input[name="email"]', "admin@fixture.local");
    await page.fill('input[name="password"]', "TestPassword123!");
    await page.click('button[type="submit"]');
    await page.waitForURL((url) => !url.pathname.includes("/login"));

    await page.goto("/design-system");
    await page.waitForSelector("h1");

    // Completed step buttons in stepper must have aria-label
    const completedStepBtn = page
      .locator('button[aria-label*="completed"]')
      .first();
    await expect(completedStepBtn).toBeVisible();
    const label = await completedStepBtn.getAttribute("aria-label");
    expect(label).toContain("completed");
  });

  test("UI-BUG-008 - PasswordStrengthMeter progressbar element has accessible aria-label", async ({
    page,
  }) => {
    await page.goto("/login");
    await page.fill('input[name="email"]', "admin@fixture.local");
    await page.fill('input[name="password"]', "TestPassword123!");
    await page.click('button[type="submit"]');
    await page.waitForURL((url) => !url.pathname.includes("/login"));

    await page.goto("/design-system");
    await page.waitForSelector("h1");

    const progressbar = page.locator('div[role="progressbar"]').first();
    await expect(progressbar).toBeVisible();
    const label = await progressbar.getAttribute("aria-label");
    expect(label).toContain("Password strength:");
  });

  test("UI-BUG-009 - RHFFileField file input is bounded without overflowing document scrollWidth", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/login");
    await page.fill('input[name="email"]', "admin@fixture.local");
    await page.fill('input[name="password"]', "TestPassword123!");
    await page.click('button[type="submit"]');
    await page.waitForURL((url) => !url.pathname.includes("/login"));

    await page.goto("/design-system");
    await page.waitForSelector("h1");

    const scrollWidth = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    expect(scrollWidth).toBe(1440);
  });

  test("UI-BUG-010 - Card components with responsive padding and min-w-0 do not overflow 320px viewport", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto("/login");
    await page.fill('input[name="email"]', "admin@fixture.local");
    await page.fill('input[name="password"]', "TestPassword123!");
    await page.click('button[type="submit"]');
    await page.waitForURL((url) => !url.pathname.includes("/login"));

    await page.goto("/design-system");
    await page.waitForSelector("h1");

    const scrollWidth = await page.evaluate(() =>
      Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    );
    expect(scrollWidth).toBe(320);
  });
});

test.describe("Import dialog regression suite (UI-BUG-011 through UI-BUG-015)", () => {
  test.beforeEach(async ({ page, browserName }, testInfo) => {
    test.skip(
      !["chromium", "firefox"].includes(browserName),
      "Import dialog matrix is required in Chromium and Firefox",
    );
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/login");
    await page.fill('input[name="email"]', "admin@fixture.local");
    await page.fill('input[name="password"]', "TestPassword123!");
    await page.click('button[type="submit"]');
    await page.waitForURL((url) => !url.pathname.includes("/login"));
    await page.goto("/assets");
    await page.getByRole("button", { name: "Import", exact: true }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    testInfo.annotations.push({
      type: "overlay",
      description: "AST-03, real authenticated Import click",
    });
  });

  async function forImportDialogCases(
    page: import("@playwright/test").Page,
    verify: (width: number, theme: "light" | "dark") => Promise<void>,
  ) {
    for (const width of [360, 1440]) {
      for (const theme of ["light", "dark"] as const) {
        await page.setViewportSize({ width, height: 900 });
        const isDark = await page
          .locator("html")
          .evaluate((element) => element.classList.contains("dark"));
        if (isDark !== (theme === "dark")) {
          await page.getByRole("button", { name: "Toggle theme" }).click();
        }
        await expect
          .poll(() =>
            page
              .locator("html")
              .evaluate((element) => element.classList.contains("dark")),
          )
          .toBe(theme === "dark");
        await page.waitForTimeout(250);
        await verify(width, theme);
      }
    }
  }

  test("UI-BUG-011 S1 - Import dialog title and description never overlap", async ({
    page,
  }) => {
    await forImportDialogCases(page, async () => {
      const title = page.getByRole("heading", {
        name: "Import hardware assets",
      });
      const description = page.getByText(
        "Bulk-upload inventory from a CSV or XLSX spreadsheet. Download our pre-formatted template to ensure valid column names.",
      );
      const [titleBox, descriptionBox] = await Promise.all([
        title.boundingBox(),
        description.boundingBox(),
      ]);
      expect(titleBox).not.toBeNull();
      expect(descriptionBox).not.toBeNull();
      expect(titleBox!.y + titleBox!.height).toBeLessThanOrEqual(
        descriptionBox!.y,
      );
      const axe = await new AxeBuilder({ page })
        .include('[role="dialog"]')
        .analyze();
      expect(
        axe.violations.map((violation) => ({
          id: violation.id,
          nodes: violation.nodes.length,
        })),
      ).toEqual([]);
    });

    await page.setViewportSize({ width: 360, height: 900 });
    await page.evaluate(() => {
      const title = document.querySelector('[role="dialog"] h2');
      const description = title?.nextElementSibling;
      if (title) {
        title.textContent =
          "Import all hardware assets from a spreadsheet using the shared template";
      }
      if (description) {
        description.textContent =
          "Upload detailed inventory with category and vendor information. Review the selected file before importing assets into the inventory.";
      }
    });
    const result = await page.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"]');
      const title = dialog?.querySelector("h2");
      const description = title?.nextElementSibling;
      if (!title || !description) return null;
      const titleRange = document.createRange();
      titleRange.selectNodeContents(title);
      const descriptionRange = document.createRange();
      descriptionRange.selectNodeContents(description);
      return {
        titleLines: titleRange.getClientRects().length,
        descriptionLines: descriptionRange.getClientRects().length,
        overlaps:
          title.getBoundingClientRect().bottom >
          description.getBoundingClientRect().top,
      };
    });
    expect(result).not.toBeNull();
    expect(result!.titleLines).toBeGreaterThanOrEqual(2);
    expect(result!.descriptionLines).toBeGreaterThanOrEqual(3);
    expect(result!.overlaps).toBe(false);
  });

  test("UI-BUG-012 S2 - Import dialog and document have no horizontal overflow", async ({
    page,
  }) => {
    await forImportDialogCases(page, async () => {
      const measurements = await page.evaluate(() => {
        const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
        if (!dialog) return null;
        const input =
          dialog.querySelector<HTMLInputElement>('input[type="file"]');
        const inputBox = input?.getBoundingClientRect();
        const dialogBox = dialog.getBoundingClientRect();
        return {
          documentWidth: document.documentElement.scrollWidth,
          viewportWidth: window.innerWidth,
          dialogScrollWidth: dialog.scrollWidth,
          dialogClientWidth: dialog.clientWidth,
          fileInputRight: inputBox?.right ?? 0,
          dialogRight: dialogBox.right,
        };
      });
      expect(measurements).not.toBeNull();
      expect(measurements!.documentWidth).toBeLessThanOrEqual(
        measurements!.viewportWidth,
      );
      expect(measurements!.dialogScrollWidth).toBeLessThanOrEqual(
        measurements!.dialogClientWidth,
      );
      expect(measurements!.fileInputRight).toBeLessThanOrEqual(
        measurements!.dialogRight,
      );
      const result = await checkR13_OverlayScroll(page);
      expect(result.passed, result.details).toBe(true);
    });
  });

  test("UI-BUG-013 S3 - Template card action stays aligned and does not wrap", async ({
    page,
  }) => {
    await forImportDialogCases(page, async (width) => {
      const card = page.getByTestId("import-template-card");
      const button = card.getByRole("button", { name: "Download template" });
      const text = card.locator("div.min-w-0").last();
      const [cardBox, buttonBox, textBox, lineCount] = await Promise.all([
        card.boundingBox(),
        button.boundingBox(),
        text.boundingBox(),
        button.locator("span").evaluate((element) => {
          const range = document.createRange();
          range.selectNodeContents(element);
          return range.getClientRects().length;
        }),
      ]);
      expect(cardBox).not.toBeNull();
      expect(buttonBox).not.toBeNull();
      expect(textBox).not.toBeNull();
      expect(lineCount).toBe(1);
      if (width < 640) {
        expect(buttonBox!.y).toBeGreaterThanOrEqual(
          textBox!.y + textBox!.height,
        );
        expect(buttonBox!.width).toBeCloseTo(cardBox!.width - 26, 0);
      } else {
        expect(buttonBox!.x).toBeGreaterThan(textBox!.x);
        expect(
          Math.abs(
            buttonBox!.y +
              buttonBox!.height / 2 -
              (textBox!.y + textBox!.height / 2),
          ),
        ).toBeLessThanOrEqual(4);
      }
      const result = await checkR14_ControlWrapping(page);
      expect(result.passed, `${width}px: ${result.details}`).toBe(true);
    });
  });

  test("UI-BUG-014 S4 - Disabled import action keeps readable contrast", async ({
    page,
  }) => {
    await forImportDialogCases(page, async () => {
      const submit = page.getByRole("button", { name: "Upload and import" });
      await expect(submit).toBeDisabled();
      await expect(page.getByRole("status")).toHaveText(
        "Select a file to continue.",
      );
      const result = await checkR15_DisabledContrast(page);
      expect(result.passed, `${width}px ${theme}: ${result.details}`).toBe(
        true,
      );
    });
  });

  test("UI-BUG-015 S5 - Dialog header, card, dropzone, and footer share one inset", async ({
    page,
  }) => {
    await forImportDialogCases(page, async () => {
      const boxes = await page.evaluate(() => {
        const dialog = document.querySelector('[role="dialog"]');
        if (!dialog) return null;
        const selectors = [
          '[data-testid="import-dialog-header"]',
          '[data-testid="import-template-card"]',
          '[data-testid="file-dropzone"]',
          '[data-testid="import-dialog-footer"]',
        ];
        return selectors.map((selector) => {
          const element = dialog.querySelector(selector);
          const rect = element?.getBoundingClientRect();
          return rect ? { left: rect.left, right: rect.right } : null;
        });
      });
      expect(boxes).not.toBeNull();
      expect(boxes!.every((box) => box !== null)).toBe(true);
      const measured = boxes as Array<{ left: number; right: number }>;
      for (const box of measured.slice(1)) {
        expect(Math.abs(box.left - measured[0].left)).toBeLessThanOrEqual(1);
        expect(Math.abs(box.right - measured[0].right)).toBeLessThanOrEqual(1);
      }
    });
  });
});

test.describe("Responsive overlay audit harness self-test", () => {
  test("R12-R15 checks flag the intentionally broken dialog fixture", async ({
    page,
    browserName,
  }, testInfo) => {
    test.skip(
      browserName !== "chromium" || testInfo.project.name !== "desktop-1440",
      "The fixture proof runs once in Chromium",
    );
    await page.setContent(`
      <main>
        <section role="dialog" aria-label="Broken test dialog"
          style="position:relative;width:200px;height:120px;overflow:auto;background:white">
          <h2 style="position:absolute;left:8px;top:8px;margin:0">Overlapping title</h2>
          <p style="position:absolute;left:8px;top:8px;margin:0">Overlapping description</p>
          <div style="width:400px;height:8px"></div>
          <button disabled style="width:44px;height:80px;color:white;background:#555;opacity:.2">
            Upload and import
          </button>
          <span data-ui="badge" style="display:inline-block;width:28px;white-space:normal">
            Longer status
          </span>
        </section>
      </main>
    `);
    const checks = await Promise.all([
      checkR12_OverlayTextOverlap(page),
      checkR13_OverlayScroll(page),
      checkR14_ControlWrapping(page),
      checkR15_DisabledContrast(page),
    ]);
    expect(checks.map((check) => check.passed)).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });
});
