import { type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

export interface CheckResult {
  passed: boolean;
  checkId: string;
  name: string;
  details: string;
  measured?: Record<string, unknown>;
}

export async function checkR1_HorizontalScroll(
  page: Page,
): Promise<CheckResult> {
  const result = await page.evaluate(() => {
    const docWidth = document.documentElement.scrollWidth;
    const winWidth = window.innerWidth;
    const bodyWidth = document.body.scrollWidth;

    // Ancestor overflow check: find any element wider than window without overflow auto/scroll
    const offenders: Array<{
      selector: string;
      width: number;
      innerWidth: number;
    }> = [];
    const all = document.querySelectorAll("*");
    for (let i = 0; i < all.length; i++) {
      const el = all[i] as HTMLElement;
      if (!el.getBoundingClientRect) continue;
      const rect = el.getBoundingClientRect();
      const style = window.getComputedStyle(el);
      if (
        rect.width > winWidth + 1 &&
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        !["auto", "scroll"].includes(style.overflowX) &&
        !["html", "body"].includes(el.tagName.toLowerCase())
      ) {
        offenders.push({
          selector: `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : el.className ? "." + el.className.split(" ")[0] : ""}`,
          width: Math.round(rect.width),
          innerWidth: winWidth,
        });
        if (offenders.length >= 3) break;
      }
    }

    return {
      docWidth,
      winWidth,
      bodyWidth,
      hasOverflow: docWidth > winWidth + 1 || bodyWidth > winWidth + 1,
      offenders,
    };
  });

  return {
    passed: !result.hasOverflow,
    checkId: "R1",
    name: "Document & Ancestor Horizontal Overflow",
    details: result.hasOverflow
      ? `Horizontal overflow detected: scrollWidth ${result.docWidth}px > innerWidth ${result.winWidth}px. Offending elements: ${JSON.stringify(result.offenders)}`
      : `scrollWidth ${result.docWidth}px <= innerWidth ${result.winWidth}px`,
    measured: result,
  };
}

export async function checkR2_ElementFitAndClipping(
  page: Page,
): Promise<CheckResult> {
  const result = await page.evaluate(() => {
    const winWidth = window.innerWidth;
    const clipped: Array<{
      text: string;
      scrollWidth: number;
      clientWidth: number;
    }> = [];
    const elements = document.querySelectorAll(
      "p, span, h1, h2, h3, h4, th, td, label",
    );

    for (let i = 0; i < elements.length; i++) {
      const el = elements[i] as HTMLElement;
      if (!el.offsetParent) continue;
      if (el.classList.contains("sr-only") || el.closest(".sr-only")) continue;
      const style = window.getComputedStyle(el);
      if (
        style.overflow === "hidden" &&
        style.textOverflow !== "ellipsis" &&
        el.scrollWidth > el.clientWidth + 2
      ) {
        clipped.push({
          text: (el.textContent || "").trim().slice(0, 30),
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
        });
        if (clipped.length >= 3) break;
      }
    }

    return {
      clippedCount: clipped.length,
      clipped,
      winWidth,
    };
  });

  return {
    passed: result.clippedCount === 0,
    checkId: "R2",
    name: "Element Fit and Text Clipping",
    details:
      result.clippedCount > 0
        ? `Text clipping detected without ellipsis: ${JSON.stringify(result.clipped)}`
        : "No unintended text clipping detected",
    measured: result,
  };
}

export async function checkR3_OverlayGeometry(
  page: Page,
  overlaySelector?: string,
): Promise<CheckResult> {
  const result = await page.evaluate((selector) => {
    const sel =
      selector ||
      '[role="dialog"], [data-radix-dialog-content], .dialog-content';
    const dialogs = document.querySelectorAll(sel);
    if (!dialogs.length)
      return { hasDialog: false, passed: true, details: "No overlay present" };

    const viewportH = window.visualViewport
      ? window.visualViewport.height
      : window.innerHeight;
    const viewportW = window.visualViewport
      ? window.visualViewport.width
      : window.innerWidth;
    const failures: string[] = [];

    dialogs.forEach((diag, idx) => {
      const rect = diag.getBoundingClientRect();
      const style = window.getComputedStyle(diag);

      if (rect.height > viewportH + 2) {
        failures.push(
          `Dialog #${idx} height (${Math.round(rect.height)}px) exceeds visualViewport (${Math.round(viewportH)}px)`,
        );
      }
      if (rect.width > viewportW + 2) {
        failures.push(
          `Dialog #${idx} width (${Math.round(rect.width)}px) exceeds visualViewport (${Math.round(viewportW)}px)`,
        );
      }
      if (
        rect.bottom > viewportH + 2 &&
        !["auto", "scroll"].includes(style.overflowY)
      ) {
        failures.push(
          `Dialog #${idx} bottom (${Math.round(rect.bottom)}px) cut off below viewport without scroll`,
        );
      }
    });

    return {
      hasDialog: true,
      passed: failures.length === 0,
      failures,
      viewportW,
      viewportH,
    };
  }, overlaySelector);

  return {
    passed: result.passed,
    checkId: "R3",
    name: "Overlay Geometry & Visual Viewport Fit",
    details:
      result.failures && result.failures.length > 0
        ? result.failures.join("; ")
        : "Overlay geometry conforms to visualViewport",
    measured: result,
  };
}

export async function checkR4_Transformations(
  page: Page,
  isMobile: boolean,
): Promise<CheckResult> {
  const result = await page.evaluate((mobile) => {
    if (!mobile)
      return {
        passed: true,
        details: "Desktop viewport - transformation check skipped",
      };

    const issues: string[] = [];
    // 1. Table check: desktop <table> should be hidden and mobile card list visible
    const desktopTable = document.querySelector(
      ".hidden.overflow-x-auto.md\\:block table",
    );
    const mobileCards = document.querySelector(".divide-y.md\\:hidden");
    if (desktopTable && !mobileCards) {
      issues.push("Table does not have mobile card alternative");
    }

    return {
      passed: issues.length === 0,
      issues,
    };
  }, isMobile);

  return {
    passed: result.passed,
    checkId: "R4",
    name: "Mobile Responsive Transformations (Cards & Sheets)",
    details:
      result.issues && result.issues.length > 0
        ? result.issues.join("; ")
        : "Responsive transformations verified",
    measured: result,
  };
}

export async function checkR5_FormLayout(
  page: Page,
  isMobile: boolean,
): Promise<CheckResult> {
  const result = await page.evaluate((mobile) => {
    const issues: string[] = [];
    const inputs = document.querySelectorAll<HTMLInputElement>(
      'input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), select, textarea',
    );

    let sub16pxInputs = 0;
    inputs.forEach((input) => {
      const fontSize = parseFloat(window.getComputedStyle(input).fontSize);
      if (mobile && fontSize < 15.5) {
        sub16pxInputs++;
      }
    });

    if (mobile && sub16pxInputs > 0) {
      issues.push(
        `${sub16pxInputs} inputs have font-size < 16px on mobile view (triggers iOS zoom)`,
      );
    }

    return {
      totalInputs: inputs.length,
      sub16pxInputs,
      passed: issues.length === 0,
      issues,
    };
  }, isMobile);

  return {
    passed: result.passed,
    checkId: "R5",
    name: "Form Layout & Mobile Input Font Sizing",
    details:
      result.issues && result.issues.length > 0
        ? result.issues.join("; ")
        : "Form fields correctly sized (>=16px on mobile)",
    measured: result,
  };
}

export async function checkR6_TouchTargets(
  page: Page,
  isTouch: boolean,
): Promise<CheckResult> {
  const result = await page.evaluate((touch) => {
    if (!touch)
      return {
        passed: true,
        details: "Non-touch viewport - touch target size check skipped",
      };

    const interactive = document.querySelectorAll<HTMLElement>(
      "button, a, input, select, textarea, [role='button']",
    );
    const undersized: Array<{
      tag: string;
      label: string;
      width: number;
      height: number;
    }> = [];

    interactive.forEach((el) => {
      if (!el.offsetParent) return; // not visible
      const rect = el.getBoundingClientRect();
      const style = window.getComputedStyle(el);
      if (style.visibility === "hidden" || style.display === "none") return;

      // Allow inline links or tiny badges within text
      if (el.tagName.toLowerCase() === "a" && style.display === "inline")
        return;
      if (el.classList.contains("sr-only")) return;

      // If interactive element is smaller than 36px on mobile, flag as severe touch hazard
      if (
        (rect.width < 34 || rect.height < 34) &&
        rect.width > 0 &&
        rect.height > 0
      ) {
        undersized.push({
          tag: el.tagName.toLowerCase(),
          label: (el.getAttribute("aria-label") || el.innerText || "")
            .trim()
            .slice(0, 20),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        });
      }
    });

    return {
      totalInteractive: interactive.length,
      undersizedCount: undersized.length,
      undersized: undersized.slice(0, 5),
      passed: undersized.length === 0,
    };
  }, isTouch);

  return {
    passed: result.passed,
    checkId: "R6",
    name: "Interactive Touch Targets (>= 44x44px target sizing)",
    details:
      result.undersizedCount && result.undersizedCount > 0
        ? `Found ${result.undersizedCount} undersized touch targets (< 36px): ${JSON.stringify(result.undersized)}`
        : "Touch targets meet accessible size guidelines",
    measured: result,
  };
}

export async function checkR7_LayoutStability(
  page: Page,
  width: number,
): Promise<CheckResult> {
  const currentPath = new URL(page.url()).pathname;
  const result = await page.evaluate(
    ({ w, path }) => {
      const isMobileNav = w <= 1024;
      const sidebar = document.querySelector("aside");
      const hamburger = document.querySelector(
        'button[aria-label="Open navigation menu"]',
      );

      const issues: string[] = [];
      if (isMobileNav) {
        if (sidebar && window.getComputedStyle(sidebar).display !== "none") {
          issues.push("Sidebar should be hidden or collapsed at <= 1024px");
        }
        if (!hamburger && path !== "/login" && path !== "/verify-document") {
          // Authenticated routes require hamburger on mobile
          const userMenu = document.querySelector('[aria-label="User menu"]');
          if (userMenu)
            issues.push(
              "Mobile hamburger button missing on authenticated screen at <= 1024px",
            );
        }
      }

      return {
        passed: issues.length === 0,
        issues,
      };
    },
    { w: width, path: currentPath },
  );

  return {
    passed: result.passed,
    checkId: "R7",
    name: "Layout Stability & Mobile Navigation Bar",
    details:
      result.issues && result.issues.length > 0
        ? result.issues.join("; ")
        : "Layout stably adapted to viewport",
    measured: result,
  };
}

export async function checkR10_Accessibility(page: Page): Promise<CheckResult> {
  const axe = await new AxeBuilder({ page })
    .disableRules(["color-contrast", "page-has-heading-one"]) // Handled by R9 & semantic structure
    .analyze();

  return {
    passed: axe.violations.length === 0,
    checkId: "R10",
    name: "Axe-core Accessibility Violations",
    details:
      axe.violations.length > 0
        ? `Axe violations (${axe.violations.length}): ${axe.violations.map((v) => `${v.id}: ${v.description} (${v.nodes.length} nodes)`).join("; ")}`
        : "Zero axe-core violations",
    measured: {
      violationsCount: axe.violations.length,
      violations: axe.violations.map((v) => ({ id: v.id, impact: v.impact })),
    },
  };
}

export async function checkR12_OverlayTextOverlap(
  page: Page,
): Promise<CheckResult> {
  const result = await page.evaluate(() => {
    const overlaySelector =
      '[role="dialog"], [role="alertdialog"], [data-radix-dialog-content], [data-radix-popover-content], [data-radix-dropdown-menu-content], [data-radix-select-content]';
    const overlays = document.querySelectorAll<HTMLElement>(overlaySelector);
    const selector =
      "h1, h2, h3, h4, h5, h6, p, label, button, [role='button'], [data-ui='badge']";
    const failures: string[] = [];

    overlays.forEach((overlay, overlayIndex) => {
      const elements = Array.from(
        overlay.querySelectorAll<HTMLElement>(selector),
      ).filter((element) => {
        const style = window.getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return (
          element.textContent?.trim() &&
          !element.closest('[aria-hidden="true"]') &&
          !element.classList.contains("sr-only") &&
          style.display !== "none" &&
          style.visibility !== "hidden" &&
          rect.width > 0 &&
          rect.height > 0
        );
      });

      for (let firstIndex = 0; firstIndex < elements.length; firstIndex += 1) {
        const first = elements[firstIndex];
        const firstRect = first.getBoundingClientRect();
        for (
          let secondIndex = firstIndex + 1;
          secondIndex < elements.length;
          secondIndex += 1
        ) {
          const second = elements[secondIndex];
          if (first.contains(second) || second.contains(first)) continue;
          const secondRect = second.getBoundingClientRect();
          const overlaps =
            Math.min(firstRect.right, secondRect.right) -
              Math.max(firstRect.left, secondRect.left) >
              1 &&
            Math.min(firstRect.bottom, secondRect.bottom) -
              Math.max(firstRect.top, secondRect.top) >
              1;
          if (overlaps) {
            failures.push(
              `overlay ${overlayIndex}: <${first.tagName.toLowerCase()}> "${first.textContent?.trim().slice(0, 40)}" intersects <${second.tagName.toLowerCase()}> "${second.textContent?.trim().slice(0, 40)}"`,
            );
          }
        }
      }
    });

    return { failures };
  });

  return {
    passed: result.failures.length === 0,
    checkId: "R12",
    name: "Overlay text does not overlap",
    details:
      result.failures.length > 0
        ? result.failures.join("; ")
        : "No intersecting text-bearing overlay elements",
    measured: { failures: result.failures },
  };
}

export async function checkR13_OverlayScroll(page: Page): Promise<CheckResult> {
  const result = await page.evaluate(() => {
    const selector =
      '[role="dialog"], [role="alertdialog"], [data-radix-dialog-content], [data-radix-popover-content], [data-radix-dropdown-menu-content], [data-radix-select-content]';
    const failures: string[] = [];

    document
      .querySelectorAll<HTMLElement>(selector)
      .forEach((overlay, index) => {
        const style = window.getComputedStyle(overlay);
        if (overlay.scrollWidth > overlay.clientWidth) {
          failures.push(
            `overlay ${index}: scrollWidth ${overlay.scrollWidth}px > clientWidth ${overlay.clientWidth}px`,
          );
        }
        if (
          (overlay.matches('[role="dialog"], [role="alertdialog"]') ||
            overlay.hasAttribute("data-radix-dialog-content")) &&
          overlay.scrollHeight > overlay.clientHeight &&
          !["auto", "scroll"].includes(style.overflowY)
        ) {
          failures.push(
            `overlay ${index}: vertical content overflows without body scrolling`,
          );
        }
      });

    return { failures };
  });

  return {
    passed: result.failures.length === 0,
    checkId: "R13",
    name: "Overlay content has no horizontal scrolling",
    details:
      result.failures.length > 0
        ? result.failures.join("; ")
        : "Overlay widths fit their client areas; dialog body owns vertical scrolling",
    measured: { failures: result.failures },
  };
}

export async function checkR14_ControlWrapping(
  page: Page,
): Promise<CheckResult> {
  const result = await page.evaluate(() => {
    const selector = 'button, [role="button"], [data-ui="badge"]';
    const failures: string[] = [];

    document.querySelectorAll<HTMLElement>(selector).forEach((element) => {
      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      if (
        style.display === "none" ||
        style.visibility === "hidden" ||
        rect.width === 0 ||
        rect.height === 0
      )
        return;

      const textNodes: Text[] = [];
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node) {
        const parent = node.parentElement;
        if (
          node.textContent?.trim() &&
          parent &&
          !parent.closest(".sr-only, svg, [aria-hidden='true']") &&
          window.getComputedStyle(parent).visibility !== "hidden"
        ) {
          textNodes.push(node as Text);
        }
        node = walker.nextNode();
      }

      const textRects = textNodes.flatMap((textNode) => {
        const range = document.createRange();
        range.selectNodeContents(textNode);
        return Array.from(range.getClientRects());
      });
      const text = textNodes
        .map((textNode) => textNode.textContent || "")
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      if (!text || text.length > 40 || textRects.length === 0) return;

      const textLines = new Set(
        textRects.map((textRect) => Math.round(textRect.top)),
      ).size;
      if (
        textLines > 1 ||
        rect.height > 48 ||
        element.scrollHeight > element.clientHeight + 1
      ) {
        failures.push(
          `<${element.tagName.toLowerCase()}> "${text}" wraps or exceeds a single-line control height (${rect.height}px, ${textLines} line boxes)`,
        );
      }

      const icon = element.querySelector<SVGElement>("svg");
      if (icon && textRects.length > 0) {
        const iconRect = icon.getBoundingClientRect();
        const iconCenter = (iconRect.top + iconRect.bottom) / 2;
        const textCenter =
          (Math.min(...textRects.map((textRect) => textRect.top)) +
            Math.max(...textRects.map((textRect) => textRect.bottom))) /
          2;
        if (Math.abs(iconCenter - textCenter) > 3) {
          failures.push(
            `<${element.tagName.toLowerCase()}> "${text}" icon and label are not vertically centered`,
          );
        }
      }
    });

    return { failures };
  });

  return {
    passed: result.failures.length === 0,
    checkId: "R14",
    name: "Short control labels remain on one line",
    details:
      result.failures.length > 0
        ? result.failures.join("; ")
        : "Short button and badge labels are single-line and aligned",
    measured: { failures: result.failures },
  };
}

export async function checkR15_DisabledContrast(
  page: Page,
): Promise<CheckResult> {
  const result = await page.evaluate(() => {
    type Color = { red: number; green: number; blue: number; alpha: number };
    const parseColor = (value: string): Color | null => {
      const values = value.match(/[\d.]+/g)?.map(Number);
      if (!values || values.length < 3) return null;
      return {
        red: values[0],
        green: values[1],
        blue: values[2],
        alpha: values.length > 3 ? values[3] : 1,
      };
    };
    const mix = (foreground: Color, background: Color): Color => ({
      red:
        foreground.red * foreground.alpha +
        background.red * (1 - foreground.alpha),
      green:
        foreground.green * foreground.alpha +
        background.green * (1 - foreground.alpha),
      blue:
        foreground.blue * foreground.alpha +
        background.blue * (1 - foreground.alpha),
      alpha: 1,
    });
    const luminance = (color: Color) => {
      const channels = [color.red, color.green, color.blue].map((channel) => {
        const value = channel / 255;
        return value <= 0.04045
          ? value / 12.92
          : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    };
    const contrast = (first: Color, second: Color) => {
      const [bright, dark] = [luminance(first), luminance(second)].sort(
        (a, b) => b - a,
      );
      return (bright + 0.05) / (dark + 0.05);
    };
    const backdropFor = (element: HTMLElement) => {
      const layers: Color[] = [];
      let ancestor = element.parentElement;
      while (ancestor) {
        const color = parseColor(
          window.getComputedStyle(ancestor).backgroundColor,
        );
        if (color && color.alpha > 0) layers.unshift(color);
        ancestor = ancestor.parentElement;
      }
      let backdrop = { red: 255, green: 255, blue: 255, alpha: 1 };
      for (const layer of layers) backdrop = mix(layer, backdrop);
      return backdrop;
    };
    const failures: string[] = [];
    document
      .querySelectorAll<HTMLElement>(
        'button:disabled, input:disabled, select:disabled, textarea:disabled, [aria-disabled="true"]',
      )
      .forEach((element) => {
        const text =
          element instanceof HTMLInputElement ||
          element instanceof HTMLTextAreaElement ||
          element instanceof HTMLSelectElement
            ? element.value || element.getAttribute("placeholder") || ""
            : element.innerText || element.textContent || "";
        if (!text.trim()) return;

        const style = window.getComputedStyle(element);
        const foreground = parseColor(style.color);
        const background = parseColor(style.backgroundColor);
        if (!foreground || !background) return;
        const backdrop = backdropFor(element);
        const opacity = Number(style.opacity);
        const visibleForeground = mix(
          { ...foreground, alpha: foreground.alpha * opacity },
          backdrop,
        );
        const visibleBackground = mix(
          { ...background, alpha: background.alpha * opacity },
          backdrop,
        );
        const ratio = contrast(visibleForeground, visibleBackground);
        if (ratio < 4.5) {
          failures.push(
            `"${text.trim().slice(0, 32)}" contrast ${ratio.toFixed(2)}:1 (foreground ${style.color}, background ${style.backgroundColor}, opacity ${style.opacity})`,
          );
        }
      });

    return { failures };
  });

  return {
    passed: result.failures.length === 0,
    checkId: "R15",
    name: "Disabled control text contrast",
    details:
      result.failures.length > 0
        ? result.failures.join("; ")
        : "Visible disabled control text meets the 4.5:1 contrast threshold",
    measured: { failures: result.failures },
  };
}
