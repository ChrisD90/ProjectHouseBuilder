/* Technical layout checks for the card specs. They replace pixel screenshots, which differ
   between browsers, fonts and machines, with properties that must hold everywhere. */
const { expect } = require("../../frontend/node_modules/@playwright/test");

/** Starts the page in the requested Mantine colour scheme. */
async function useTheme(page, theme, width) {
  await page.setViewportSize({ width, height: 950 });
  await page.addInitScript(
    (theme) => localStorage.setItem("mantine-color-scheme-value", theme),
    theme,
  );
}

/** The page renders the requested theme and nothing scrolls sideways. */
async function expectPage(page, theme) {
  await expect(page.locator("html")).toHaveAttribute(
    "data-mantine-color-scheme",
    theme,
  );
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    )
    .toBe(true);
}

/** The card lies inside the viewport and its content does not overflow it. */
async function expectCard(card) {
  await expect(card).toBeVisible();
  const box = await card.boundingBox();
  const viewport = card.page().viewportSize();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
  expect(box.width).toBeGreaterThan(0);
  const overflow = await card.evaluate((node) => ({
    width: node.scrollWidth - node.clientWidth,
    height: node.scrollHeight - node.clientHeight,
  }));
  expect(
    overflow.width,
    "card content overflows horizontally",
  ).toBeLessThanOrEqual(1);
  expect(
    overflow.height,
    "card content overflows vertically",
  ).toBeLessThanOrEqual(1);
}

/** The text is shown in full: not cut off, not hidden, not squeezed to nothing. */
async function expectFullText(locator, text) {
  await expect(locator).toBeVisible();
  await expect(locator).toHaveText(text);
  const fit = await locator.evaluate((node) => ({
    width: node.scrollWidth - node.clientWidth,
    height: node.scrollHeight - node.clientHeight,
  }));
  expect(fit.width, text + " is cut off").toBeLessThanOrEqual(1);
  expect(fit.height, text + " is cut off").toBeLessThanOrEqual(1);
}

/** WCAG contrast of the text colour against the first opaque background behind it. */
async function contrast(locator) {
  return locator.evaluate((node) => {
    const parse = (value) => {
      const match = value.match(/rgba?\(([^)]+)\)/);
      if (!match) return null;
      const [r, g, b, a = 1] = match[1]
        .split(/[ ,/]+/)
        .filter(Boolean)
        .map(Number);
      return { r, g, b, a };
    };
    const luminance = ({ r, g, b }) => {
      const channel = (c) => {
        c /= 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    };
    // Blend translucent layers from the page background up to the element.
    const layers = [];
    for (let current = node; current; current = current.parentElement) {
      const color = parse(getComputedStyle(current).backgroundColor);
      if (color && color.a > 0) layers.push(color);
      if (color && color.a >= 1) break;
    }
    let background = { r: 255, g: 255, b: 255 };
    for (const layer of layers.reverse())
      background = {
        r: layer.r * layer.a + background.r * (1 - layer.a),
        g: layer.g * layer.a + background.g * (1 - layer.a),
        b: layer.b * layer.a + background.b * (1 - layer.a),
      };
    const text = parse(getComputedStyle(node).color);
    const foreground = {
      r: text.r * text.a + background.r * (1 - text.a),
      g: text.g * text.a + background.g * (1 - text.a),
      b: text.b * text.a + background.b * (1 - text.a),
    };
    const [light, dark] = [luminance(foreground), luminance(background)].sort(
      (a, b) => b - a,
    );
    return (light + 0.05) / (dark + 0.05);
  });
}

/** Text meets WCAG AA: 4.5:1 for normal text, 3:1 for large or secondary labels. */
async function expectReadable(locator, minimum = 4.5) {
  const ratio = await contrast(locator);
  expect(ratio, "contrast " + ratio.toFixed(2) + ":1").toBeGreaterThanOrEqual(
    minimum,
  );
}

module.exports = {
  useTheme,
  expectPage,
  expectCard,
  expectFullText,
  expectReadable,
};
