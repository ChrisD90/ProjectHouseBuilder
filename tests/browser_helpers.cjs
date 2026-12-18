/* Shared helpers for browser tests. */

/** New projects open the welcome tour, which covers every dialog. Mark it skipped via the API. */
async function skipProjectTour(request, base, projectId) {
  const headers = { "X-PHB-Project": String(projectId) };
  const state = await (await request.get(base + "/api/project-onboarding", { headers })).json();
  if (state.status !== "pending") return;
  const response = await request.put(base + "/api/project-onboarding", {
    headers,
    data: { action: "skip", step: state.step || 0, token: state.token },
  });
  if (!response.ok()) throw Error("Tour konnte nicht übersprungen werden: " + (await response.text()));
}

/**
 * Compact density zooms the shell to 80 %. Playwright then misplaces clicks inside the legacy
 * iframes (real mouse input hits correctly). Tests that click in iframes use full scale.
 * Only sets density when the test has not chosen one, so later display changes survive reloads.
 */
async function useFullScale(target) {
  await target.addInitScript(() => {
    // Runs in every frame; some (about:blank, PDF viewers) have no storage.
    try {
      const key = "phb-display-settings-v1";
      const value = JSON.parse(localStorage.getItem(key) || "{}");
      if (!value.density) localStorage.setItem(key, JSON.stringify({ ...value, density: "comfortable" }));
    } catch (_) {}
  });
}

/**
 * Real pointer click on an element inside (nested) iframes of the zoomed shell.
 * Playwright adds the iframe offset unscaled, so its own click misses under CSS zoom;
 * here the offset is taken from the iframe box and the inner point is scaled.
 */
async function clickInFrame(locator) {
  await locator.waitFor({ state: "visible" });
  await locator.scrollIntoViewIfNeeded();
  const element = await locator.elementHandle();
  // Inner point and whether the element itself receives a pointer there.
  const probe = () =>
    element.evaluate((node) => {
      const rect = node.getBoundingClientRect();
      const x = rect.x + rect.width / 2,
        y = rect.y + rect.height / 2;
      const hit = document.elementFromPoint(x, y);
      return { x, y, hit: !!hit && (hit === node || node.contains(hit)) };
    });
  const project = async (inner) => {
    let frame = await element.ownerFrame(),
      point = { x: inner.x, y: inner.y },
      open = true;
    while (frame.parentFrame()) {
      const host = await frame.frameElement();
      const box = await host.boundingBox();
      const edge = await host.evaluate((node) => ({ left: node.clientLeft, top: node.clientTop, width: node.offsetWidth }));
      const scale = box.width / (edge.width || box.width);
      const local = { x: edge.left + point.x * 1, y: edge.top + point.y * 1 };
      // The host must be on top at that spot and not inert (e.g. while the shell loads).
      open =
        open &&
        (await host.evaluate((node, at) => {
          const rect = node.getBoundingClientRect(),
            scale = rect.width / (node.offsetWidth || rect.width);
          const hit = document.elementFromPoint(rect.x + at.x * scale, rect.y + at.y * scale);
          return hit === node && !node.closest("[inert]");
        }, local));
      point = { x: box.x + local.x * scale, y: box.y + local.y * scale };
      frame = frame.parentFrame();
    }
    return { point, page: frame.page(), open };
  };
  let last = null;
  for (let attempt = 0; attempt < 40; attempt++) {
    const inner = await probe();
    const { point, page, open } = await project(inner);
    // Click only once the element is hit-testable and its position stayed put.
    if (inner.hit && open && last && Math.abs(last.x - point.x) < 0.5 && Math.abs(last.y - point.y) < 0.5) {
      await page.mouse.click(point.x, point.y);
      return;
    }
    last = point;
    await page.waitForTimeout(50);
  }
  throw Error("clickInFrame: element did not settle at a clickable position");
}

module.exports = { skipProjectTour, useFullScale, clickInFrame };
