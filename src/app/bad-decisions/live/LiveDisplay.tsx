"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useWakeLock } from "@/lib/use-wake-lock";
import { fetchWithin } from "@/lib/fetch-within";
import { isNewerBuild } from "@/lib/build";
import { modeQuery, type Space } from "@/lib/space";
import DrinkMenu, { useBrokenImage } from "@/components/DrinkMenu";
import { useMenuRotation } from "@/components/useMenuRotation";
import { DRINK_MENU, readBartenderLook, readCustomLook, type BartenderLook, type CustomLook } from "@/lib/drink-menu";
import { parseLiveBoard, type LiveBoard } from "@/lib/drink-list";
import { menuPages } from "@/lib/menu-rotation";
import { readMenuLayout, type MenuLayout } from "@/lib/menu-layout";
import { readMenuCountdown, type MenuCountdown } from "@/lib/menu-countdown";
import { FORM_QR, boardQr, readShownQr, type ShownQr } from "@/lib/screen-qr";
import BadDecisionIntro, { INTRO_MS } from "@/components/BadDecisionIntro";
import { customStingCache, loadCustomSting, pickQuestionSound, playCustomSting } from "@/lib/custom-sting";
import Explainer from "@/components/Explainer";
import LiveQuestionScreen from "@/components/LiveQuestionScreen";
import { EXPLAINER_STEPS, type ExplainerStep } from "@/lib/explainer";
import { EXPLAINER_SCORE_URL, playExplainerScore, type ExplainerScore } from "@/lib/explainer-audio";
import { DEFAULT_LOOK, screenLook, soundUrl, standardMenuWords, type ScreenSettings } from "@/lib/screen-settings";
import { DEFAULT_SOUND, soundFile } from "@/lib/question-sounds";
import { readPublicMessage } from "@/lib/screen-message";
import ScreenMessage from "@/components/ScreenMessage";

/** How long the mouse can sit still before the pointer is hidden. */
const POINTER_IDLE_MS = 2_500;
/**
 * A poll still unanswered after this is given up, so one stalled request can
 * never stop the screen updating.
 */
const POLL_TIMEOUT_MS = 8_000;
/** Set once this screen has told the site it is out of date, so it says so again when it is up to date. */
const REPORTED_KEY = "pnc-live-reported-old";
/** How often the live screen reports that newer software is available to the host. */
const REPORT_EVERY_MS = 5 * 60_000;
/** After a tap there is no pointer to hide, so the controls stay long enough to reach. */
const TOUCH_IDLE_MS = 5_000;
/** A silent 3, 2, 1 before a newly picked question, so the room sees it coming (the host can change the number or turn it off). */
const COUNTDOWN_STEP_MS = 1_000;
/** A sting still waiting on paused sound after this has missed its beat: it is dropped, never played late. */
const STING_LATE_MS = 1_500;
/** How often the screen asks what is up. The Control Center's mirror is only a glance for the host, so it asks half as often: every poll costs reads against GitHub's limit. */
const POLL_MS = 2_000;
const MIRROR_POLL_MS = 4_000;

export default function LiveDisplay({ showQr, space = "live", build = "" }: { showQr: boolean; space?: Space; build?: string }) {
  const [question, setQuestion] = useState<string | null>(null);
  const [name, setName] = useState<string | null>(null);
  // The control center can put the drink menu up over everything, between sets.
  const [menu, setMenu] = useState(false);
  // Bumped whenever the screen switches (menu on/off, screen cleared, the Intro starting or ending): plays the wipe.
  const [wipe, setWipe] = useState(0);
  // Which menu was up at the last poll: entering or leaving the menu transitions; changing its style updates in place.
  const menuSeen = useRef<string | undefined>(undefined);
  const [marquee, setMarquee] = useState<string | null>(null);
  // The custom menu's look, its own QR included; null for the standard menu.
  const [menuCustom, setMenuCustom] = useState<CustomLook | null>(null);
  // Tonight's bartender for the standard menu (the custom menu carries its own).
  const [menuBartender, setMenuBartender] = useState<BartenderLook | null>(null);
  const [menuLayout, setMenuLayout] = useState<MenuLayout | null>(null);
  const [menuCountdown, setMenuCountdown] = useState<MenuCountdown | null>(null);
  // The show screens' QR: the question form until a poll says the host picked their own link or picture.
  const [screenQr, setScreenQr] = useState<ShownQr>(FORM_QR);
  // The host's drinks and the marquee's speed and colour; the printed menu at the usual pace until the first poll says otherwise.
  const [board, setBoard] = useState<LiveBoard>(() => parseLiveBoard(null));
  // A newly picked question gets a drum roll first; the screen opening on one does not.
  const [intro, setIntro] = useState(false);
  const shown = useRef<string | null | undefined>(undefined);
  const introTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // The number up during the countdown before a new question; null when none is running.
  const [countdown, setCountdown] = useState<number | null>(null);
  const countdownTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  // The timed segment's end, on this screen's own clock; null when none is running.
  const [segmentEnd, setSegmentEnd] = useState<number | null>(null);
  // The performer whose set is starting: their name holds the screen for its first two minutes.
  const [performer, setPerformer] = useState<string | null>(null);
  const performerSeen = useRef<string | null | undefined>(undefined);
  const [segmentLeft, setSegmentLeft] = useState(0);
  // Browsers only allow sound after someone taps or clicks the page once; until then the button below asks for it.
  const audio = useRef<AudioContext | null>(null);
  // The host's "Intro" explainer: which step is up, and the start time last acted on (undefined until the first poll).
  const [explainer, setExplainer] = useState<ExplainerStep | null>(null);
  const explainerSeen = useRef<string | null | undefined>(undefined);
  const explainerTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const [soundOn, setSoundOn] = useState(false);
  // The Control Center's mirror is this page in a frame: it stays silent so the host's laptop does not echo the room.
  const [mirrored, setMirrored] = useState(true);
  const [pointerIdle, setPointerIdle] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  // Known only in the browser; the server renders without the button.
  const [canGoFullscreen, setCanGoFullscreen] = useState(false);
  // The host's settings from the Control Center (the defaults until a poll says otherwise), whether they muted the sting, and which sound plays how loud.
  const [settings, setSettings] = useState<ScreenSettings>(DEFAULT_LOOK);
  const muted = useRef(false);
  const soundChoice = useRef<{ volume: number; url: string }>({ volume: DEFAULT_LOOK.stingVolume, url: soundUrl(DEFAULT_LOOK) });
  // Starts loading the chosen sound and the default; the screen's audio calls it the moment it exists, before any poll.
  const preloadSounds = useRef(() => {});
  // The host's own message, over the question or set until they take it down; and the last "Test sound" acted on.
  const [message, setMessage] = useState<{ text: string; color: string } | null>(null);
  const messageSeen = useRef<boolean | undefined>(undefined);
  const soundTestSeen = useRef<string | null | undefined>(undefined);
  // The message or the drink menu is over the question (as of the last poll), and a new question is waiting under them for its countdown.
  const covered = useRef(false);
  const held = useRef(false);
  // The Intro explainer is playing here, on this screen's own timers: a new question waits under it too.
  const explaining = useRef(false);
  // How the latest poll brings in a held question, so the explainer ending can start it in the same moment it goes.
  const arriveHeld = useRef<(() => void) | null>(null);
  useWakeLock();

  useEffect(() => {
    let disposed = false;
    let pending = false;
    const controller = new AbortController();
    // The chosen sound and the default, fetched and decoded on this screen's audio as soon as a poll names them, so they are ready by the time a question goes up.
    const sounds = customStingCache((url) => {
      const context = audio.current;
      return context ? loadCustomSting(context, url, controller.signal) : Promise.reject(new Error("No audio yet"));
    });
    const defaultSound = soundFile(DEFAULT_SOUND);
    let score: ExplainerScore | null = null;
    let scoreWaiting = false;
    let explainerStartedAt: number | null = null;
    // A late audio unlock joins the visuals where they are. Suspending the
    // context stops the old source so a resumed tab cannot play an old beat.
    const syncScore = () => {
      const context = audio.current;
      if (disposed || !explaining.current || explainerStartedAt === null || context?.state !== "running") {
        score?.stop();
        score = null;
        return;
      }
      if (score) {
        score.setVolume(muted.current ? 0 : soundChoice.current.volume / 100);
        return;
      }
      if (muted.current) return;
      const buffer = sounds.ready(EXPLAINER_SCORE_URL);
      if (buffer) {
        score = playExplainerScore(context, buffer, {
          elapsedMs: Date.now() - explainerStartedAt,
          volume: soundChoice.current.volume / 100,
        });
      } else if (!scoreWaiting) {
        scoreWaiting = true;
        void sounds.within(EXPLAINER_SCORE_URL, 20_000).then((loaded) => {
          scoreWaiting = false;
          if (loaded) syncScore();
        });
      }
    };
    // Only a screen with sound loads them: the Control Center's mirror never plays one.
    const preload = () => {
      if (!audio.current) return;
      sounds.want(soundChoice.current.url);
      sounds.want(defaultSound);
      sounds.want(EXPLAINER_SCORE_URL);
      syncScore();
    };
    preloadSounds.current = preload;
    /**
     * Plays the sting if sound is on: the sound the host picked, at their
     * volume. Ready and with sound running, it plays at once. Otherwise it
     * waits, up to STING_LATE_MS: for a context the browser paused to
     * resume, and for a sound still loading (just picked, or the screen
     * only just opened), with the default standing in for one that failed
     * or is slow. Past that the beat passes silently. A browser that wants
     * a tap first holds every resume until then and lets them all go at
     * once, so only a sting asked for just now plays then, and none the host
     * has muted since: no pile of stings in one blast mid-set.
     */
    const sting = () => {
      const context = audio.current;
      if (!context || muted.current) return;
      const { volume, url } = soundChoice.current;
      const play = (sound: AudioBuffer) => {
        playCustomSting(context, sound, { volume: volume / 100 });
      };
      const ready = sounds.ready(url);
      if (ready && context.state === "running") {
        play(ready);
        return;
      }
      const asked = Date.now();
      void Promise.all([
        pickQuestionSound(sounds, url, defaultSound, STING_LATE_MS),
        context.state === "running" ? null : context.resume().catch(() => {}),
      ]).then(([sound]) => {
        if (sound && context.state === "running" && !muted.current && Date.now() - asked < STING_LATE_MS) play(sound);
      });
    };
    /** The score follows the whole intro; the real sting still plays on its own cue. */
    const runExplainer = () => {
      explainerTimers.current.forEach(clearTimeout);
      explainerTimers.current = [];
      score?.stop();
      score = null;
      explainerStartedAt = Date.now();
      explaining.current = true;
      syncScore();
      setWipe((count) => count + 1);
      let delay = 0;
      for (const { step, ms } of EXPLAINER_STEPS) {
        explainerTimers.current.push(setTimeout(() => {
          setExplainer(step);
          if (step === "intro") sting();
        }, delay));
        delay += ms;
      }
      explainerTimers.current.push(setTimeout(() => {
        explaining.current = false;
        explainerStartedAt = null;
        syncScore();
        setExplainer(null);
        setWipe((count) => count + 1);
        // A question picked while it played comes in now, in this same update, so it never shows bare first.
        if (held.current && !covered.current) arriveHeld.current?.();
      }, delay));
    };
    // A poll lined up for the moment the next segment slot goes up, so it lands on time rather than up to a poll late.
    let switchTimer: ReturnType<typeof setTimeout> | undefined;
    // Software availability is only a report to the host. This document never
    // reloads itself: successful polls update its current content in place.
    let lastReport = 0;
    // The Control Center's mirror is not the TV: it never reports, and leaves the TV's note alone.
    const framed = window.self !== window.top;
    /** Tell the site which build this screen runs, for the Control Center. */
    const report = (running: string) => {
      void fetch(`/api/decisions/live${modeQuery(space)}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ build: running }),
      }).catch(() => {});
    };
    const refresh = async () => {
      if (pending) return;
      pending = true;
      try {
        const { response, text } = await fetchWithin(`/api/decisions/live${modeQuery(space)}`, { cache: "no-store" }, POLL_TIMEOUT_MS, controller.signal);
        // Only a real answer changes the screen. A failed poll — venue wifi
        // dropping a request, the server briefly busy — keeps what is up, so
        // the question doesn't blink off mid-bit; the next poll catches up.
        if (!response.ok) return;
        const data = JSON.parse(text);
        if (disposed) return;
        // The host's settings, missing from an older server's answer: then the defaults, the screen as it always was.
        const setup = screenLook(data?.screen);
        muted.current = !setup.sound;
        soundChoice.current = { volume: setup.stingVolume, url: soundUrl(setup) };
        preload();
        setSettings((current) => JSON.stringify(current) === JSON.stringify(setup) ? current : setup);
        // An older server sends no QR choice: then the question form, at the size its settings say.
        const nextQr = readShownQr(data?.screenQr) ?? { ...FORM_QR, size: setup.qrSize };
        setScreenQr((current) => JSON.stringify(current) === JSON.stringify(nextQr) ? current : nextQr);
        const countFrom = setup.countdown ? setup.countdownFrom : 0;
        const nextMenu = data?.menu === true;
        const nextMessage = readPublicMessage(data?.message);
        covered.current = nextMenu || nextMessage !== null;
        // The Intro first, so a question picked in the same moment waits under it rather than playing its sting beneath it.
        const explainerAt = typeof data?.explainer === "string" ? data.explainer : null;
        if (explainerAt !== explainerSeen.current) {
          // One that was already running when this screen opened is not replayed.
          const opening = explainerSeen.current === undefined;
          explainerSeen.current = explainerAt;
          if (explainerAt && !opening) runExplainer();
        }
        const next = typeof data?.question === "string" ? data.question : null;
        // Which question it is, not its words: the host fixing a typo on screen is the same question, with no second countdown or sting.
        const nextKey = next === null ? null : typeof data?.questionKey === "string" && data.questionKey ? data.questionKey : next;
        const previous = shown.current;
        shown.current = nextKey;
        /** The countdown, then the sting and the drum roll: a new question arriving where the room can see it. */
        const arrive = () => {
          held.current = false;
          setCountdown(countFrom || null);
          // Silent 3, 2, 1; the sting and the drum roll come in on the beat after "1".
          for (let n = countFrom - 1; n >= 1; n -= 1) {
            countdownTimers.current.push(setTimeout(() => setCountdown(n), (countFrom - n) * COUNTDOWN_STEP_MS));
          }
          const reveal = () => {
            setCountdown(null);
            // The host put a message or the menu up, or started the Intro, during the countdown: no sting under it; it all starts again when they come down.
            if (covered.current || explaining.current) { held.current = true; return; }
            sting();
            const play = setup.intro && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
            setIntro(play);
            if (play) introTimer.current = setTimeout(() => setIntro(false), INTRO_MS);
          };
          // With the countdown off, straight in, in this same update, so the question never flashes up before its intro.
          if (countFrom) countdownTimers.current.push(setTimeout(reveal, countFrom * COUNTDOWN_STEP_MS));
          else reveal();
        };
        arriveHeld.current = next !== null ? arrive : null;
        if (nextKey !== previous) {
          // A changed screen ends any countdown or intro; a newly picked question (not the one up when the screen opened) starts one.
          clearTimeout(introTimer.current);
          countdownTimers.current.forEach(clearTimeout);
          countdownTimers.current = [];
          setIntro(false);
          setCountdown(null);
          held.current = false;
          // One that comes up under the host's message, the drink menu or the Intro (a set moving on, or the moment before they come down) waits for them.
          if (previous !== undefined && next !== null) {
            if (covered.current || explaining.current) held.current = true;
            else arrive();
          }
          // A cleared screen wipes; a new question has its own countdown and intro.
          if (previous && next === null) setWipe((count) => count + 1);
        } else if (held.current && next !== null && !covered.current && !explaining.current) {
          // What covered it came down: now its countdown and sting, as the room first sees it.
          arrive();
        }
        setQuestion(next);
        setName(next && setup.names && typeof data?.name === "string" && data.name.trim() ? data.name.trim() : null);
        const nextPerformer = typeof data?.performer === "string" && data.performer.trim() ? data.performer.trim() : null;
        // A name going up or coming down wipes, like any other screen change.
        if (performerSeen.current !== undefined && nextPerformer !== performerSeen.current && !(performerSeen.current && next)) setWipe((count) => count + 1);
        performerSeen.current = nextPerformer;
        setPerformer(nextPerformer);
        const custom = nextMenu ? readCustomLook(data?.menuCustom) : null;
        const which = nextMenu ? (custom ? "custom" : "standard") : "off";
        if (menuSeen.current !== undefined && (which === "off") !== (menuSeen.current === "off")) setWipe((count) => count + 1);
        menuSeen.current = which;
        // Keep the same object while nothing changed, so the board does not re-render every poll.
        setMenuCustom((current) => current && custom && JSON.stringify(current) === JSON.stringify(custom) ? current : custom);
        const tonight = nextMenu ? readBartenderLook(data?.menuBartender) : null;
        setMenuBartender((current) => current && tonight && JSON.stringify(current) === JSON.stringify(tonight) ? current : tonight);
        const layout = nextMenu ? readMenuLayout(data?.menuLayout) : null;
        setMenuLayout((current) => JSON.stringify(current) === JSON.stringify(layout) ? current : layout);
        const nextCountdown = nextMenu ? readMenuCountdown(data?.menuCountdown) : null;
        const showtime = nextCountdown?.on ? nextCountdown : null;
        setMenuCountdown((current) => JSON.stringify(current) === JSON.stringify(showtime) ? current : showtime);
        setMenu(nextMenu);
        setMarquee(typeof data?.marquee === "string" && data.marquee ? data.marquee : null);
        const nextBoard = parseLiveBoard(data);
        setBoard((current) => (JSON.stringify(current) === JSON.stringify(nextBoard) ? current : nextBoard));
        const segment = data?.segment && typeof data.segment.remainingMs === "number" ? data.segment as { remainingMs: number; nextSwitchMs: number } : null;
        setSegmentEnd(segment ? Date.now() + segment.remainingMs : null);
        clearTimeout(switchTimer);
        if (segment && segment.nextSwitchMs < 2_500) {
          // If a regular poll is still out at that moment, try again just after it.
          const onTime = () => { if (pending) switchTimer = setTimeout(onTime, 100); else void refresh(); };
          switchTimer = setTimeout(onTime, segment.nextSwitchMs + 150);
        }
        // The host's message going up or coming down wipes, like the drink menu; new words while it is up just fade in.
        if (messageSeen.current !== undefined && (nextMessage !== null) !== messageSeen.current) setWipe((count) => count + 1);
        messageSeen.current = nextMessage !== null;
        setMessage((current) => current && nextMessage && current.text === nextMessage.text && current.color === nextMessage.color ? current : nextMessage);
        const soundTestAt = typeof data?.soundTest === "string" ? data.soundTest : null;
        if (soundTestAt !== soundTestSeen.current) {
          // "Test sound" plays the sting once, nothing else; like the Intro, a tap from before this screen opened is not replayed.
          const opening = soundTestSeen.current === undefined;
          soundTestSeen.current = soundTestAt;
          if (soundTestAt && !opening) {
            sting();
          }
        }
        // Keep the same page, audio context and fullscreen session across
        // deployments. A newer software version is only an operator reminder;
        // saved screen content continues updating through these same polls.
        if (!framed && isNewerBuild(build, data?.build)) {
          const now = Date.now();
          if (now - lastReport > REPORT_EVERY_MS) {
            lastReport = now;
            report(build);
            try { localStorage.setItem(REPORTED_KEY, "1"); } catch { /* the note expires on its own */ }
          }
        } else if (!framed && build && data?.build === build) {
          // Up to date again after saying it was not: say so, and the Control Center's reminder goes away.
          let reported = false;
          try { reported = localStorage.getItem(REPORTED_KEY) === "1"; if (reported) localStorage.removeItem(REPORTED_KEY); } catch { /* nothing to clear */ }
          if (reported) report(build);
        }
      } catch {
        // Offline, timed out or aborted: leave the screen as it is.
      } finally { pending = false; }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), framed ? MIRROR_POLL_MS : POLL_MS);
    const resume = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    return () => {
      disposed = true;
      preloadSounds.current = () => {};
      controller.abort();
      clearTimeout(introTimer.current);
      clearTimeout(switchTimer);
      countdownTimers.current.forEach(clearTimeout);
      explainerTimers.current.forEach(clearTimeout);
      explaining.current = false;
      score?.stop();
      score = null;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
    };
  }, [space, build]);

  // The segment clock ticks on its own between polls.
  useEffect(() => {
    if (segmentEnd === null) return;
    const tick = () => setSegmentLeft(Math.max(0, segmentEnd - Date.now()));
    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [segmentEnd]);

  // Sound starts by itself where the browser allows autoplay for this site; otherwise the first tap, click or key press turns it on.
  useEffect(() => {
    const framed = window.self !== window.top;
    // Known only in the browser; the server renders as the mirror (silent, no button).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMirrored(framed);
    if (framed) return;
    const unlock = () => {
      const Context = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Context) return;
      if (!audio.current) {
        const context = new Context();
        // Safari and iPads pause audio when the screen locks or the tab is hidden: the button comes back to say so.
        // Only the current context reports: a replaced or closed one must not flip the button back on.
        context.onstatechange = () => {
          if (audio.current !== context) return;
          setSoundOn(context.state === "running");
          preloadSounds.current();
        };
        audio.current = context;
        preloadSounds.current();
      }
      const context = audio.current;
      context.resume().then(
        () => {
          if (audio.current !== context) return;
          setSoundOn(context.state === "running");
          preloadSounds.current();
        },
        () => { if (audio.current === context) setSoundOn(false); },
      );
    };
    // Try at once: a browser set to allow autoplay here starts sound with no tap. A blocked one just waits for the first tap.
    const tap = () => unlock();
    unlock();
    window.addEventListener("pointerdown", tap);
    window.addEventListener("keydown", tap);
    return () => {
      window.removeEventListener("pointerdown", tap);
      window.removeEventListener("keydown", tap);
      const context = audio.current;
      audio.current = null;
      void context?.close();
    };
  }, []);

  // The pointer vanishes when the mouse is still, so it never sits on the
  // projected screen, and comes back the moment the mouse moves.
  useEffect(() => {
    let timer = setTimeout(() => setPointerIdle(true), POINTER_IDLE_MS);
    // A mouse moving, or a finger tapping (an iPad has no pointer to move),
    // brings the controls back.
    const moved = (event: PointerEvent) => {
      setPointerIdle(false);
      clearTimeout(timer);
      timer = setTimeout(() => setPointerIdle(true), event.pointerType === "mouse" ? POINTER_IDLE_MS : TOUCH_IDLE_MS);
    };
    window.addEventListener("pointermove", moved);
    window.addEventListener("pointerdown", moved);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointermove", moved);
      window.removeEventListener("pointerdown", moved);
    };
  }, []);

  // Full screen three ways: the button (shown while the mouse moves), the F
  // key, or a double-click anywhere. Safari on iPad only has the webkit-
  // prefixed calls, so both are tried.
  useEffect(() => {
    // Reads the browser's capabilities, which the server cannot know.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCanGoFullscreen(canFullscreen());
    const sync = () => setFullscreen(Boolean(fullscreenElement()));
    const key = (event: KeyboardEvent) => {
      if ((event.key === "f" || event.key === "F") && !event.metaKey && !event.ctrlKey && !event.altKey) toggleFullscreen();
    };
    document.addEventListener("fullscreenchange", sync);
    document.addEventListener("webkitfullscreenchange", sync);
    window.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      document.removeEventListener("webkitfullscreenchange", sync);
      window.removeEventListener("keydown", key);
    };
  }, []);

  const qrSrc = `/api/decisions/live/qr${modeQuery(space)}`;
  // The host's own link or picture that won't load is swapped for the question form's code, at the same size, until it loads again:
  // the room always has a code to scan, never a broken image.
  const ownQrBroken = useBrokenImage(screenQr.kind === "form" ? null : screenQr.src);
  const usableQr: ShownQr = ownQrBroken ? { ...FORM_QR, size: screenQr.size } : screenQr;
  // The question form's code comes from this screen's own address (it knows its space); the host's link or picture from the poll.
  const showQrCode: ShownQr = usableQr.kind === "form" ? { ...usableQr, src: qrSrc } : usableQr;
  // The standard menu's words go with the code that is really up: the question form's own when it stands in for the host's.
  const menuWords = standardMenuWords(usableQr.kind === "form" ? { ...settings, qrKind: "" } : settings);
  // The question form's own code failing (a server hiccup) is left off the corner and the Intro until it loads, never drawn broken.
  const formQrBroken = useBrokenImage(showQr && showQrCode.kind === "form" ? showQrCode.src : null);
  const cornerQr = showQr && !formQrBroken ? boardQr(showQrCode, "corner") : null;
  const explainerQr = showQr && !formQrBroken ? boardQr(showQrCode, "explainer") : null;
  // The custom (daytime) menu turns its pages on this screen's own clock: the full board, then its sections a page at a time, then the full board again.
  // The standard menu never turns. The drinks keep the same object between polls while unchanged, so the pages do too.
  const pages = useMemo(() => menuPages(board.drinks ?? DRINK_MENU), [board.drinks]);
  const daytime = menu && menuCustom !== null;
  const { page } = useMenuRotation(pages, menuCustom?.rotate ?? null, daytime);

  return (
    <>
    {menu ? (
      <main className={`pnc-screen-in select-none ${pointerIdle ? "cursor-none" : ""}`} aria-label="Live show" onDoubleClick={toggleFullscreen}>
        <DrinkMenu
          qr={showQr ? boardQr(showQrCode, "menu") : null}
          words={menuWords}
          marquee={marquee}
          custom={menuCustom}
          bartender={menuBartender}
          layout={menuLayout}
          countdown={menuCountdown}
          drinks={board.drinks ?? undefined}
          marqueeSpeed={board.marqueeSpeed}
          marqueeColor={board.marqueeColor}
          page={daytime ? page : null}
        />
      </main>
    ) : (
    <LiveQuestionScreen
      question={!message && !intro && countdown === null ? question : null}
      name={name}
      namePrefix={settings.namePrefix}
      qr={cornerQr}
      qrSize={showQrCode.size}
      className={pointerIdle ? "cursor-none" : ""}
      onDoubleClick={toggleFullscreen}
      cornerContent={space === "rehearsal" ? (
        <p className="fixed left-3 top-3 rounded bg-amber-300 px-3 py-1 text-sm font-bold uppercase tracking-widest text-black sm:left-4 sm:top-4">
          Rehearsal
        </p>
      ) : null}
    >
      {message ? (
        // The host's own message goes over the question or the set until they take it down.
        <div key={`${message.color}${message.text}`} className="pnc-screen-in h-full w-full">
          <ScreenMessage text={message.text} color={message.color} />
        </div>
      ) : !question && performer && !intro && countdown === null ? (
        <div key={performer} className="pnc-screen-in w-full text-center">
          <p className="font-[family-name:var(--pnc-heading)] text-[min(4vw,5vh)] uppercase tracking-[0.3em] text-[#ff2e4d]">{settings.stageLabel}</p>
          <h1 className="mt-[0.2em] break-words font-[family-name:var(--pnc-heading)] text-[min(11vw,20vh)] leading-none">{performer}</h1>
        </div>
      ) : null}
    </LiveQuestionScreen>
    )}
    {countdown !== null && !menu && !message && !explainer ? (
      <div className="fixed inset-0 z-40 flex items-center justify-center bg-black text-white" aria-hidden="true">
        <span key={countdown} className="pnc-countdown font-[family-name:var(--pnc-heading)] font-bold tabular-nums leading-none">{countdown}</span>
      </div>
    ) : null}
    {intro && !menu && !message && !explainer ? <BadDecisionIntro word={settings.introWord} /> : null}
    {explainer ? <Explainer step={explainer} qr={explainerQr} cornerQr={cornerQr} qrSize={showQrCode.size} look={settings} /> : null}
    {/* The show's clocks and prompts stay off the daytime menu: nothing about the show is on it. */}
    {segmentEnd !== null && settings.timer && !daytime ? (
      <p className="pointer-events-none fixed bottom-3 left-1/2 z-40 -translate-x-1/2 rounded-md bg-black/70 px-3 py-1 font-[family-name:var(--pnc-heading)] text-lg tabular-nums text-white/80 sm:bottom-4 sm:text-2xl" aria-hidden="true">
        {segmentClock(segmentLeft)}
      </p>
    ) : null}
    {wipe ? <div key={wipe} className="pnc-wipe" aria-hidden="true" /> : null}
    {/* Outside <main>, so it is not read out with the question. Not while the host has muted the sound on purpose, nor over the daytime menu, which plays none. */}
    {!mirrored && !soundOn && settings.sound && !daytime ? (
      <button
        type="button"
        onDoubleClick={(event) => event.stopPropagation()}
        className={`fixed bottom-16 left-3 z-30 rounded-md border border-[#ff2e4d] bg-black/80 px-4 py-2 text-sm font-semibold text-white sm:bottom-[4.5rem] sm:left-4`}
      >
        {settings.soundOffPrompt}
      </button>
    ) : null}
    {canGoFullscreen && !(fullscreen && pointerIdle) ? (
      <button
        type="button"
        onClick={toggleFullscreen}
        onDoubleClick={(event) => event.stopPropagation()}
        className={`fixed bottom-3 left-3 rounded-md border border-white/30 bg-black/70 px-4 py-2 text-sm text-white transition-opacity sm:bottom-4 sm:left-4 ${pointerIdle ? "pointer-events-none opacity-0" : "opacity-100"}`}
      >
        {fullscreen ? settings.fullscreenExit : settings.fullscreenEnter}
      </button>
    ) : null}
    </>
  );
}

/** m:ss, rounded up so it reads 12:00 at the start and 0:00 only at the very end. */
function segmentClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

type WebkitDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => void;
};
type WebkitElement = HTMLElement & { webkitRequestFullscreen?: () => void };

function fullscreenElement(): Element | null {
  return document.fullscreenElement ?? (document as WebkitDocument).webkitFullscreenElement ?? null;
}

function canFullscreen(): boolean {
  if (typeof document === "undefined") return false;
  const root = document.documentElement as WebkitElement;
  return Boolean(root.requestFullscreen || root.webkitRequestFullscreen);
}

function toggleFullscreen(): void {
  const doc = document as WebkitDocument;
  const root = document.documentElement as WebkitElement;
  try {
    if (fullscreenElement()) {
      if (document.exitFullscreen) void document.exitFullscreen().catch(() => {});
      else doc.webkitExitFullscreen?.();
    } else if (root.requestFullscreen) {
      void root.requestFullscreen().catch(() => {});
    } else {
      root.webkitRequestFullscreen?.();
    }
  } catch {
    // Refused (not triggered by a click or key): nothing to do.
  }
}
