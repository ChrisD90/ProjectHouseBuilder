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

module.exports = { skipProjectTour };
