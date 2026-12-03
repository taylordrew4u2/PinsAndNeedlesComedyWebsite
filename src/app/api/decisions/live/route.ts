import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { readExplainer, readLineup, readLiveSelection, readMenu, readMenuLayout, readMenuCountdown } from "@/lib/live-store";
import { readDrinks } from "@/lib/live-store";
import { segmentScreen, segmentStatus } from "@/lib/segment";
import { freshExplainer } from "@/lib/explainer";
import { publicSelection } from "@/lib/live-selection";
import { bartenderLookOf, liveCustomLook } from "@/lib/drink-menu";
import { liveMarquee, liveMarqueeLook } from "@/lib/drink-menu";
import { boardDrinks } from "@/lib/drink-list";
import { signedQrSrc } from "@/lib/qr-link";
import { spaceOf, type Space } from "@/lib/space";
import { cleanBuild, currentBuild } from "@/lib/build";
import { Throttle, clientAddress } from "@/lib/throttle";
import { liveWrites, readMessage, readScreen, readSoundTest, writeScreenBuild } from "@/lib/live-store";
import { changedScreen, freshSoundTest, shownQr } from "@/lib/screen-settings";
import { publicMessage } from "@/lib/screen-message";
import { SharedReads } from "@/lib/shared-reads";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };

/** Every record the live screen is drawn from, read alongside each other (the drinks only while the menu is up). */
async function readLiveRecords(space: Space) {
  // The host's screen settings, message and sound test, read alongside the rest and awaited below (a failure there still answers 503).
  const screenReads = Promise.all([readScreen(space), readMessage(space), readSoundTest(space)]);
  screenReads.catch(() => {});
  const [stored, menu, explainer, lineup] = await Promise.all([readLiveSelection(space), readMenu(space), readExplainer(space), readLineup(space)]);
  const [[screenSettings, message, soundTest], drinks, menuLayout, menuCountdown] = await Promise.all([screenReads, menu.on ? readDrinks(space) : null, menu.on ? readMenuLayout(space) : null, menu.on ? readMenuCountdown(space) : null]);
  return { stored, menu, explainer, lineup, screenSettings, message, soundTest, drinks, menuLayout, menuCountdown };
}

/**
 * The TV and the Control Center's mirror poll this every few seconds, each
 * poll seven or eight reads that count against GitHub's per-minute limit. On
 * a warm instance, polls within a second of each other share one set of
 * reads, so a few screens cost about what one does; a write on this instance
 * (the host's press) is never answered from reads taken before it.
 */
const shared = new SharedReads<Awaited<ReturnType<typeof readLiveRecords>>>(1_000);

/**
 * Deliberately public: only the single question explicitly selected by an
 * admin, whether the drink menu is up (and, for the custom one, its colour
 * and the line above the QR), its marquee while it is, and when
 * the host last started the "Intro" explainer (only if recent), and the
 * performer on stage and the set clock while a timed set runs. `?mode=rehearsal` reads the
 * rehearsal's own screen instead.
 */
export async function GET(request: Request) {
  const space = spaceOf(new URL(request.url).searchParams.get("mode"));
  try {
    const { stored, menu, explainer, lineup, screenSettings, message, soundTest, drinks, menuLayout, menuCountdown } = await shared.get(space, liveWrites(), () => readLiveRecords(space));
    const now = Date.now();
    // A running set owns the screen: the performer's name, then only the slot that is up now — never the ones still to come.
    const screen = segmentScreen(lineup, now);
    const selection = screen === undefined ? stored : screen.selection;
    const status = segmentStatus(lineup, now);
    return NextResponse.json({
      ...publicSelection(selection),
      // Which question is up, without saying which submission it is, so a fix to its words is not taken for a new one.
      questionKey: selection ? createHash("sha256").update(selection.submissionId).digest("base64url").slice(0, 16) : null,
      menu: menu.on,
      menuLayout: menu.on ? menuLayout : null,
      menuCountdown: menu.on && menuCountdown?.on ? menuCountdown : null,
      marquee: liveMarquee(menu),
      // The custom menu's look, with its own QR (a host's link as a signed code address, or their picture); null for none.
      // It carries qrOff: true as well: a screen from before this update draws the question-form code unless it sees that,
      // and the question form is never right on the daytime menu (see liveCustomLook).
      menuCustom: menu.on ? liveCustomLook(menu, (link) => signedQrSrc(link)) : null,
      // Tonight's bartender for the standard menu too (the custom one carries its own in menuCustom); null for none.
      menuBartender: menu.on ? bartenderLookOf(menu) : null,
      explainer: freshExplainer(explainer, now),
      performer: screen?.performer ?? null,
      // The deployment answering, so a screen left open across an update knows to reload.
      build: currentBuild(),
      segment: status.running ? { remainingMs: status.remainingMs, nextSwitchMs: status.nextSwitchMs } : null,
      // Only the settings the host changed ({} draws the screen as it always was), their message while it is up, and a recent sound test.
      screen: changedScreen(screenSettings),
      // Where the show screens' QR leads: the question form, or the host's link (a signed code address) or picture.
      screenQr: shownQr(screenSettings, (link) => signedQrSrc(link)),
      message: publicMessage(message),
      soundTest: freshSoundTest(soundTest, now),
      // While a menu is up: how its marquee runs, and the drinks that show (none hidden; one price's drinks on one line unless the host turned that off).
      marqueeLook: liveMarqueeLook(menu),
      drinks: menu.on ? boardDrinks(drinks, menu.samePriceLine) : null,
    }, { headers });
  } catch (error) {
    console.error("[live-show] read failed", error);
    return NextResponse.json({ question: null }, { status: 503, headers });
  }
}

/** A screen reports every few minutes at most; anything faster is not a screen. */
const reports = new Throttle(10, 10 * 60_000);

/**
 * The live screen saying which build it is running: it reports while it is
 * out of date and could not reload itself (in full screen, say), and once
 * more when it is up to date again, so the Control Center can tell the host
 * to reload the TV by hand between sets. Public like the GET, so it only
 * takes a build id, and writes only when the report is news.
 */
export async function POST(request: Request) {
  const space = spaceOf(new URL(request.url).searchParams.get("mode"));
  const address = clientAddress(request);
  if (reports.retryAfter(address)) return new NextResponse(null, { status: 429, headers });
  reports.record(address);
  let body: unknown;
  try { body = await request.json(); } catch {
    return new NextResponse(null, { status: 400, headers });
  }
  const build = cleanBuild((body as { build?: unknown } | null)?.build);
  if (!build || !currentBuild()) return new NextResponse(null, { status: 400, headers });
  try {
    await writeScreenBuild(build, space);
    return new NextResponse(null, { status: 204, headers });
  } catch (error) {
    console.error("[live-show] screen build report failed", error);
    return new NextResponse(null, { status: 503, headers });
  }
}
