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
    const key = "phb-display-settings-v1";
    let value = {};
    try { value = JSON.parse(localStorage.getItem(key) || "{}"); } catch (_) {}
    if (value.density) return;
    localStorage.setItem(key, JSON.stringify({ ...value, density: "comfortable" }));
  });
}

module.exports = { skipProjectTour, useFullScale };
