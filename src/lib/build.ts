/**
 * Which deployment is running, so a page left open for hours (the TV on the
 * live screen above all) can tell when the site has been updated under it:
 * screen reports when newer software is available. It keeps its current
 * document running and updates saved content through polling; deployments
 * never trigger a page reload. Empty outside Vercel turns the report off.
 */
export function currentBuild(): string {
  return process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA || "";
}

/** A different deployment is answering than the one this page was served by. */
export function isNewerBuild(pageBuild: string, serverBuild: unknown): serverBuild is string {
  return Boolean(pageBuild) && typeof serverBuild === "string" && Boolean(serverBuild) && serverBuild !== pageBuild;
}

/** What a build id may look like when a screen reports one: Vercel deployment ids and commit hashes. */
const BUILD_ID = /^[A-Za-z0-9_.-]{1,100}$/;

export function cleanBuild(raw: unknown): string {
  return typeof raw === "string" && BUILD_ID.test(raw) ? raw : "";
}

/** A report from a live screen older than this no longer counts: the screen reports again every few minutes while it is out of date. */
export const STALE_REPORT_MS = 12 * 60_000;

/**
 * The newest report from a live screen about its own build, if it says the
 * screen is out of date: an operator-only software-availability note in the
 * Control Center. Null when no screen has reported lately, or the last one
 * to report was up to date. Saved content still updates on an older screen.
 */
export function staleScreen(raw: unknown, build: string, now: number): { at: string } | null {
  if (!build || !raw || typeof raw !== "object") return null;
  const value = raw as { build?: unknown; at?: unknown };
  const reported = cleanBuild(value.build);
  const at = typeof value.at === "string" ? Date.parse(value.at) : NaN;
  if (!reported || reported === build || Number.isNaN(at)) return null;
  const age = now - at;
  return age >= 0 && age < STALE_REPORT_MS ? { at: value.at as string } : null;
}
