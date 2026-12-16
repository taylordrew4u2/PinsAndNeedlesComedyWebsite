"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Submission } from "@/lib/types";
import type { LiveSelection } from "@/lib/live-selection";
import { NO_MENU_VIEW, customSettingsOf, marqueeSavedNotice, readBartenderLook, readMenuView, type CustomMenuSettings, type MarqueeChange, type MenuStyle, type MenuView } from "@/lib/drink-menu";
import { boardQr } from "@/lib/screen-qr";
import BartenderField, { type BartenderChange } from "./BartenderField";
import CustomMenuCard from "./CustomMenuCard";
import DrinkListCard from "./DrinkListCard";
import MarqueeCard from "./MarqueeCard";
import MenuLayoutCard, { type MenuLayoutHandle } from "./MenuLayoutCard";
import { readMenuLayout, type MenuLayout } from "@/lib/menu-layout";
import { DEFAULT_MENU_COUNTDOWN, readMenuCountdown, type MenuCountdown } from "@/lib/menu-countdown";
import MenuCountdownCard from "./MenuCountdownCard";
import { boardDrinks, parseDrinkList, type DrinkList } from "@/lib/drink-list";
import { menuPages } from "@/lib/menu-rotation";
import type { SavePhase } from "@/lib/save-state";
import { EXPLAINER_MS } from "@/lib/explainer";
import { NAME_MAX, PRELOAD_MAX } from "@/lib/decisions";
import { clockText, durationWords, parseLineup, seenCards, slottedIds, timingOf, typedNames, type Lineup, type SegmentStatus } from "@/lib/segment";
import LineupPanel, { applyDrop, clockFor, firstEmptySlot, type Drag, type LineupInput } from "./LineupPanel";
import { useWakeLock } from "@/lib/use-wake-lock";
import { listedNotice } from "@/lib/listed-performers";
import { fetchWithin, gaveUp } from "@/lib/fetch-within";
import { isNewerBuild } from "@/lib/build";
import LiveMirror from "./LiveMirror";
import MenuQrSizeCard from "./MenuQrSizeCard";
import MessageCard from "./MessageCard";
import ScreenSettingsCard from "./ScreenSettingsCard";
import ScreenWordsCard from "./ScreenWordsCard";
import ShowQrCard from "./ShowQrCard";
import TestSoundButton from "./TestSoundButton";
import { SavePill } from "./SaveBadge";
import { SCREEN_TEXT, parseScreenSettings, previewQr, standardMenuWords, stingName, type ScreenSettings } from "@/lib/screen-settings";
import { parseMessage, type MessageChange, type ScreenMessage } from "@/lib/screen-message";
import { screenStatus } from "@/lib/screen-status";
import QuestionEditor from "./QuestionEditor";
import QuestionSearch from "./QuestionSearch";
import QuestionsManager from "./QuestionsManager";
import { matchesSearch, onScreenQuestion, withEdit, type QuestionChange } from "@/lib/questions";
import { openCard } from "./open-card";

type State = {
  /** The performers' cards: names and questions, filled in ahead. */
  lineup: Lineup;
  /**
   * The cards whose name in `lineup` was typed on this page and has not come back from the server yet. A
   * save sends such a name as the host's own, whatever the server holds: the save that carried it first
   * may have failed, and the name still shows here.
   */
  typed?: string[];
  /** The set running now, as of `segmentAt`. */
  segment: SegmentStatus;
  /** When this page received `segment`, so the clock can keep ticking between polls. */
  segmentAt: number;
  submissions: Submission[];
  shown: Submission[];
  archived: Submission[];
  /** The records behind questions waiting in a card; missing from an older server. */
  inSets?: Submission[];
  selected: LiveSelection | null;
  truncated: boolean;
  questionsOpen: boolean;
  manualOpen: boolean;
  pageLive: boolean;
  /** How the live screen behaves and what it says ("" words are the defaults). Missing from an older server. */
  screen?: ScreenSettings;
  /** The host's own message for the live screen, up or saved for later. */
  message?: ScreenMessage;
  /** The TV reported that newer screen software is available; saved content still updates live. */
  staleScreen?: { at: string } | null;
  /** The host pressed "Close questions now" and it still holds. */
  manualClosed: boolean;
  /** The host's drink list, shown by both menus; null while it is the printed menu. */
  drinks: DrinkList | null;
  /** Shared positions for both drink menus; missing on an older server. */
  menuLayout?: MenuLayout | null;
  /** The optional showtime clock shared by both menus. */
  menuCountdown?: MenuCountdown;
} & MenuView;
/** The one open editor: which question, and where it was opened (the waiting list, the shown list, or the "On screen" box). */
type Editing = { at: "pile" | "shown" | "screen"; id: string };
/** What the server answers a change with: any of these, read as each change needs. Every menu answer is a whole MenuView. */
type Change = Partial<Pick<State, "selected" | "questionsOpen" | "manualOpen" | "pageLive" | "segment" | "lineup">> & Partial<MenuView> & { drawn?: Submission; submission?: Submission };

const API = "/api/admin/run-show";
const PILE_API = "/api/admin/decisions";
/** How often the pile is checked. New questions show up within this. */
const POLL_MS = 4_000;
/** How often tonight's lineup on the website is checked for performers to add. */
const LISTED_EVERY_MS = 5 * 60_000;
/** A change the page makes by itself gives up sooner than one the host pressed. */
const BACKGROUND_TIMEOUT_MS = 20_000;
/** Forwarded texts are collected on the way past, but not on every poll. */
const INGEST_EVERY_MS = 30_000;
const PING_KEY = "pnc-control-center-ping";
/** A poll still unanswered after this is given up, so one stalled request never freezes the page. */
const POLL_TIMEOUT_MS = 15_000;
/**
 * A press is given up after this: just past the longest the server lets an
 * action run, so a slow one (archiving a big pile, adding many questions)
 * still lands, and only a request that will never answer frees the buttons.
 */
const CHANGE_TIMEOUT_MS = 65_000;
/** Given up on a press: the server may still have done it, so the host checks before pressing again. */
/**
 * A change whose request failed outright: the phone's connection dropped. Said
 * plainly, since the browser's own words ("Failed to fetch" on a laptop, "Load
 * failed" on an iPhone) mean nothing to a host mid-show.
 */
const OFFLINE = "Couldn't reach the server. Check this phone's connection, then try again.";
const NO_ANSWER = "No answer from the server yet. It may still have gone through: check the screen and the lists before trying again.";
/** A saved notice is news for a moment: it goes after this, or longer for a long one, so it can be read. */
const NOTICE_MS = 6_000;
/** Why Draw, Clear and Show are greyed out during a set. */
const SET_OWNS_SCREEN = "A set is running and owns the screen. Press Stop in Sets first.";
/** Why "+ Set" is greyed out: it only fills the set on stage and cards that haven't run, and none has a slot free. */
const NO_OPEN_SLOT = "Every card has run or is full. Add a performer in Sets, or empty a slot on a card that hasn't run.";
/**
 * The chips under the live screen: one tap opens a card and brings it into
 * view, so a host on a phone never scrolls past every question to reach it.
 * `focus` is what to put the cursor in once it is open.
 */
const JUMPS: readonly { id: string; label: string; focus?: string }[] = [
  { id: "bartender-field", label: "🍹 Bartender", focus: "#bartender-name" },
  { id: "screen-words-card", label: "✏️ Screen words" },
  { id: "show-qr-card", label: "🔳 Show QR" },
  { id: "custom-menu-card", label: "🌞 Daytime menu" },
  { id: "menu-layout-card", label: "↔ Arrange menu" },
  { id: "menu-countdown-card", label: "⏱ Showtime countdown" },
  { id: "drink-list-card", label: "🍸 Drink list" },
  { id: "marquee-card", label: "🎞️ Marquee" },
];

/**
 * A poll answer with the menu fields this version added filled in when they
 * are missing, as they are from an older deployment after a rollback: the
 * cards read them as given, and one missing would take the page down mid-show.
 */
function withDefaults(data: State): State {
  return { ...data, ...readMenuView(data, NO_MENU_VIEW), drinks: parseDrinkList(data.drinks), menuLayout: readMenuLayout(data.menuLayout), menuCountdown: readMenuCountdown(data.menuCountdown) };
}

/**
 * The show-night control center: the questions as they arrive, a mirror of
 * the live screen, and every control for the pile. Only reachable signed in.
 */
export default function ControlCenter({ build = "", producer = false }: { build?: string; producer?: boolean }) {
  const [state, setState] = useState<State | null>(null);
  // What went wrong with the host's last press. It stays up until they dismiss it or press again: a poll
  // that fails says so in `loadError` instead, so the next good poll can't wipe a press's error unseen.
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [authLost, setAuthLost] = useState(false);
  // The site was updated while this page was open; it says so rather than reloading over unsaved typing.
  const [updated, setUpdated] = useState(false);
  const menuEditor = useRef<MenuLayoutHandle>(null);
  // Ids that arrived while this page was open and have not been looked at yet.
  const [fresh, setFresh] = useState<Set<string>>(() => new Set());
  const [texting, setTexting] = useState<{ on: boolean; error: string }>({ on: false, error: "" });
  // While the explainer is on the live screen, its button waits.
  const [explaining, setExplaining] = useState(false);
  // Questions the host is typing in ahead of time, one per line.
  const [preloadText, setPreloadText] = useState("");
  const [preloadName, setPreloadName] = useState("");
  const [dragging, setDragging] = useState<Drag | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  // What the host typed to find a waiting question; only narrows the list on this page.
  const [search, setSearch] = useState("");
  // The full-screen Questions screen is open.
  const [managing, setManaging] = useState(false);
  const closeManager = useCallback(() => setManaging(false), []);
  // Ticks while the segment runs, so its clock counts down between polls.
  const [now, setNow] = useState(() => Date.now());
  const ping = useSyncExternalStore(subscribePing, readPing, () => false);
  useWakeLock();
  const revision = useRef(0);
  // Changes go out one after another, each waiting for the one before: `queue` is the last one sent,
  // `pending` how many are queued or out, and `loud` how many of those grey out the buttons.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const pending = useRef(0);
  const loud = useRef(0);
  const loading = useRef(false);
  // Every id seen so far; null until the first load, so nothing already in the pile counts as new.
  const known = useRef<Set<string> | null>(null);
  const lastIngest = useRef(0);
  const ingesting = useRef<Promise<void> | null>(null);
  const pingOn = useRef(ping);
  useEffect(() => { pingOn.current = ping; }, [ping]);
  // Where every card's saving stands, by the card's id, for the sign at the top of the page. Cards say so only when it changes.
  const [phases, setPhases] = useState<Record<string, SavePhase>>({});
  const notePhase = useCallback((card: string, phase: SavePhase) => {
    setPhases((current) => (current[card] === phase ? current : { ...current, [card]: phase }));
  }, []);
  const phaseOf = (card: string) => (phase: SavePhase) => notePhase(card, phase);

  /**
   * Pull forwarded texts, one pull at a time: two at once could add the same
   * text twice. A pull already out is waited for rather than doubled.
   */
  const pullTexts = useCallback(() => {
    if (!ingesting.current) {
      lastIngest.current = Date.now();
      ingesting.current = collectTexts(setTexting).finally(() => { ingesting.current = null; });
    }
    return ingesting.current;
  }, []);

  const refresh = useCallback(async () => {
    if (loading.current || pending.current > 0) return;
    loading.current = true;
    const started = revision.current;
    try {
      if (Date.now() - lastIngest.current > INGEST_EVERY_MS) await pullTexts();
      const { response, text } = await fetchWithin(API, { cache: "no-store" }, POLL_TIMEOUT_MS);
      if (response.status === 401) { setAuthLost(true); return; }
      const data = JSON.parse(text) as State & { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not load questions.");
      // A poll started before a host's change must not undo that change in the UI.
      if (started !== revision.current || pending.current > 0) return;
      const ids = [...data.submissions, ...data.shown, ...data.archived].map((item) => item.id);
      if (known.current) {
        const arrived = data.submissions.filter((item) => !known.current?.has(item.id)).map((item) => item.id);
        if (arrived.length) {
          setFresh((current) => new Set([...current, ...arrived]));
          if (pingOn.current) playPing();
        }
      }
      known.current = new Set([...(known.current ?? []), ...ids]);
      // Read the lineup as the server does, so one missing a newer field (say, from an older build) still draws.
      setState({ ...withDefaults(data), lineup: parseLineup(data.lineup), typed: [], segmentAt: Date.now() });
      // An editor whose question has moved on (shown, put in a card, deleted on another device)
      // closes for good, rather than opening again wherever the question turns up next.
      setEditing((current) => (current && !stillThere(current, data) ? null : current));
      if (isNewerBuild(build, (data as { build?: unknown }).build)) setUpdated(true);
      setLoadError("");
    } catch (failure) {
      if (started === revision.current) setLoadError(plainError(failure, "Could not load questions."));
    } finally { loading.current = false; }
  }, [build, pullTexts]);

  useEffect(() => {
    // refresh reads external server state, rather than deriving state from props.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
    const timer = setInterval(() => void refresh(), POLL_MS);
    const resume = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
    };
  }, [refresh]);

  // The tab shows how many new questions are waiting, even from another window.
  useEffect(() => {
    const base = "Control Center";
    document.title = fresh.size ? `(${fresh.size}) ${base}` : base;
    return () => { document.title = base; };
  }, [fresh]);

  // A notice floats over the page, so it goes once it has had time to be read. An error stays until it is
  // dismissed or the next press: a lost change must not slip by unseen.
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), Math.max(NOTICE_MS, notice.length * 60));
    return () => clearTimeout(timer);
  }, [notice]);

  /**
   * One change at a time, and the poll waits until every one has landed. A
   * press made while another is out waits its turn rather than being dropped.
   * A `quiet` change (a performer's name, saved as its box loses focus) leaves
   * the buttons live, so the click that took the focus away still lands. A
   * `background` change (one the page makes by itself) is quiet too, leaves
   * the host's notice and error alone, gives up sooner, and fails silently:
   * the next one tries again. An `own` change shows its own `failed` words
   * whatever the server said (that goes to the console): for a step where
   * what to do next matters more than why it failed.
   */
  const change = (endpoint: string, body: object, done: (data: Change & Record<string, unknown>) => void, failed = "Could not update the screen.", { quiet = false, background = false, own = false } = {}): Promise<boolean> => {
    const loudOne = !quiet && !background;
    pending.current += 1;
    revision.current += 1;
    if (loudOne) {
      loud.current += 1;
      setBusy(true);
    }
    if (!background) {
      setError("");
      setNotice("");
    }
    const fail = (message: string) => {
      if (background) console.warn("[control center]", message);
      else setError(message);
    };
    const send = async () => {
      try {
        // A change that never answers must not hold every button: give up, and the next poll shows what landed.
        const sent = await fetchWithin(endpoint, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
        }, background ? BACKGROUND_TIMEOUT_MS : CHANGE_TIMEOUT_MS).catch((failure: unknown) => {
          fail(gaveUp(failure) ? NO_ANSWER : OFFLINE);
          return null;
        });
        if (!sent) return false;
        const { response, text } = sent;
        if (response.status === 401) { setAuthLost(true); return false; }
        // The server always answers in JSON. Anything else is the platform's own page (a gateway timeout, a crash):
        // the press may still have gone through, so the host checks before pressing again.
        if (!text.trimStart().startsWith("{")) { fail(response.status >= 500 ? NO_ANSWER : failed); return false; }
        const data = JSON.parse(text);
        if (!response.ok || data.ok === false) throw new Error(data.error || failed);
        done(data);
        return true;
      } catch (failure) {
        if (gaveUp(failure)) fail(NO_ANSWER);
        else if (own) {
          console.warn("[control center]", plainError(failure, failed));
          fail(failed);
        } else fail(plainError(failure, failed));
        return false;
      } finally {
        revision.current += 1;
        pending.current -= 1;
        if (loudOne) loud.current -= 1;
        if (!loud.current) setBusy(false);
      }
    };
    // send never rejects, so one failed change never stops the ones queued behind it.
    const sent = queue.current.then(send);
    queue.current = sent;
    return sent;
  };

  const forget = (id: string) => setFresh((current) => {
    if (!current.has(id)) return current;
    const next = new Set(current);
    next.delete(id);
    return next;
  });

  /** Move a question from the waiting list to the shown list, in the UI. */
  const moveToShown = (current: State, id: string, selected: LiveSelection | null): State => {
    const item = current.submissions.find((entry) => entry.id === id);
    return {
      ...current,
      selected,
      menu: selected ? false : current.menu,
      message: selected && current.message ? { ...current.message, on: false } : current.message,
      submissions: current.submissions.filter((entry) => entry.id !== id),
      shown: item ? [{ ...item, shownAt: new Date().toISOString() }, ...current.shown] : current.shown,
    };
  };

  const select = (submissionId: string | null) =>
    change(API, { submissionId }, (data) => {
      if (submissionId) forget(submissionId);
      setState((current) => current
        ? submissionId ? moveToShown(current, submissionId, data.selected ?? null) : { ...current, selected: data.selected ?? null }
        : current);
    });

  const draw = () =>
    // Never the question open in an editor: it waits until the edit is saved or cancelled.
    change(API, { draw: true, ...(editing?.at === "pile" ? { skip: editing.id } : {}) }, (data) => {
      const drawn = data.drawn;
      if (!drawn) return;
      forget(drawn.id);
      setState((current) => current ? moveToShown(current, drawn.id, data.selected ?? null) : current);
      setNotice(`Drawn: “${drawn.decision.slice(0, 60)}${drawn.decision.length > 60 ? "…" : ""}” is on screen.`);
    }, "Could not draw a question.");

  /** Take the server's word on the whole drink menu record after any change to it. */
  const takeMenu = (data: Change & Record<string, unknown>) =>
    setState((current) => current ? { ...current, ...readMenuView(data, current) } : current);

  /**
   * The marquee's one Save: its text, then how it runs, then the daytime menu's own text, each only if it
   * changed. The server takes them as separate changes, so each waits for the one before, and a refused one
   * leaves the rest unsent. True once all of it is saved; otherwise the card keeps the typing for another try.
   */
  const saveMarquee = async ({ text, style, custom }: MarqueeChange) => {
    if (text === undefined && !style && custom === undefined) return true;
    let saved = NO_MENU_VIEW;
    const take = (data: Change & Record<string, unknown>) => { takeMenu(data); saved = readMenuView(data, saved); };
    if (text !== undefined && !(await change(API, { marquee: text }, take, "Could not update the marquee."))) return false;
    if (style && !(await change(API, { marqueeStyle: style }, take, "Could not update the marquee."))) return false;
    if (custom !== undefined && !(await change(API, { customMenu: { customMarquee: custom } }, take, "Could not update the marquee."))) return false;
    // "The live screen has it now" only for what the screen is showing: the show-night text never runs on the daytime menu.
    setNotice(marqueeSavedNotice({ text, style, custom }, saved));
    return true;
  };

  const playExplainer = () =>
    change(API, { explainer: true }, () => {
      setExplaining(true);
      setTimeout(() => setExplaining(false), EXPLAINER_MS);
      setNotice(`The intro is playing on the live screen (about ${Math.round(EXPLAINER_MS / 1000)} seconds), then it goes back to what was up.`);
    }, "Could not start the intro.");

  /** Put one of the two menus up (switching straight from the other), or take the menu down. */
  const setMenu = (style: MenuStyle | null) =>
    change(API, style ? { menu: true, style } : { menu: false }, (data) => {
      takeMenu(data);
      // A menu going up takes the host's message down on the server too.
      if (style) setState((current) => current?.message?.on ? { ...current, message: { ...current.message, on: false } } : current);
    }, "Could not update the drink menu.");

  /** Only the custom menu's settings that changed; the server keeps the rest as saved. */
  const saveCustomMenu = (look: Partial<CustomMenuSettings>) =>
    change(API, { customMenu: look }, (data) => {
      takeMenu(data);
      setNotice(data.menu && data.menuStyle === "custom" ? "Custom menu saved. The live screen has it now." : "Custom menu saved. It shows when you put the custom menu up.");
    }, "Could not save the custom menu.");

  const saveMenuLayout = (menuLayout: MenuLayout | null) =>
    change(API, { menuLayout }, (data) => {
      setState((current) => current ? { ...current, menuLayout: readMenuLayout(data.menuLayout) } : current);
      setNotice(state?.menu ? "Menu layout saved. The live screen has it now." : "Menu layout saved for both drink menus.");
    }, "Could not save the menu layout.");

  const saveMenuCountdown = (menuCountdown: MenuCountdown) =>
    change(API, { menuCountdown }, (data) => {
      setState((current) => current ? { ...current, menuCountdown: readMenuCountdown(data.menuCountdown) } : current);
      setNotice(menuCountdown.on ? (state?.menu ? "Showtime countdown saved. The live menu has it now." : "Showtime countdown saved for both menus.") : "Showtime countdown switched off.");
    }, "Could not save the showtime countdown.");

  /** Tonight's bartender (and the words over the name): the custom menu's settings, with their own notice. */
  const saveBartender = (bartender: BartenderChange) =>
    change(API, { customMenu: bartender }, (data) => {
      takeMenu(data);
      const name = typeof data.menuBartender === "string" ? data.menuBartender : "";
      // Either menu shows tonight's bartender now.
      const onScreen = Boolean(data.menu);
      setNotice(!("bartender" in bartender)
        ? `Saved.${onScreen ? " The live screen has it now." : ""}`
        : name
          ? `${name} is tonight's bartender. ${onScreen ? "The live screen has it now." : "It shows when you put either drink menu up."}`
          : "No bartender on the menus now.");
    }, "Could not save the bartender.");

  /** Drinks of one price on one line on both menus, or each on its own: saved straight away. */
  const saveSamePriceLine = (on: boolean) =>
    change(API, { samePriceLine: on }, (data) => {
      takeMenu(data);
      setNotice(on ? "Drinks with the same price now share a line." : "Every drink has its own line again.");
    }, "Could not save the same-price setting.");

  /** The live screen's own cards (settings, message, test sound): one change, then the server's word on what is saved and, when a message went up, the drink menu. */
  const screenAction = (body: object, done: string, failed: string) =>
    change(API, body, (data) => {
      setState((current) => current ? {
        ...current,
        ...(data.screen ? { screen: parseScreenSettings(data.screen) } : {}),
        ...(data.message ? { message: parseMessage(data.message) } : {}),
        ...(typeof data.menu === "boolean" ? { menu: data.menu } : {}),
      } : current);
      setNotice(done);
    }, failed);
  const sendMessage = (message: MessageChange) =>
    screenAction({ message }, message.on ? "Your message is on the live screen." : "Message taken down.", "Could not update the message.");

  /** Take the server's word on the drink list after a change to it; `message` says what changed. */
  const takeDrinks = (message: string) => (data: Change & Record<string, unknown>) => {
    const saved = parseDrinkList(data.drinks);
    setState((current) => current ? { ...current, drinks: saved } : current);
    setNotice(message);
  };

  /**
   * The whole drink list (null for the printed menu). `from` is the saved
   * list the editor last saw: the server refuses the save if another screen
   * has changed it since, rather than quietly undoing that change.
   */
  const saveDrinks = (drinks: DrinkList | null, message: string, from?: DrinkList | null) =>
    change(API, from === undefined ? { drinks } : { drinks, from }, takeDrinks(message), "Could not save the drink list.");

  const putBack = (id: string) =>
    change(API, { putBack: id }, (data) => {
      const item = data.submission;
      setState((current) => current ? {
        ...current,
        shown: current.shown.filter((entry) => entry.id !== id),
        submissions: item ? [item, ...current.submissions] : current.submissions,
      } : current);
    }, "Could not put that question back.");

  /** Questions the host typed, one per line, into the pile; the new records, or null when it failed. */
  const addQuestions = async (text: string, name: string): Promise<Submission[] | null> => {
    let added: Submission[] = [];
    const ok = await change(API, { preload: { text, name } }, (data) => {
      added = Array.isArray(data.added) ? (data.added as Submission[]) : [];
      // The host typed these: they are not "new arrivals" and should not ping.
      known.current = new Set([...(known.current ?? []), ...added.map((item) => item.id)]);
      setState((current) => current ? { ...current, submissions: [...current.submissions, ...added] } : current);
    }, "Could not add those questions.");
    return ok ? added : null;
  };

  const preload = async () => {
    const added = await addQuestions(preloadText, preloadName);
    if (!added) return;
    setPreloadText("");
    setNotice(added.length === 1 ? "1 question added to the pile." : `${added.length} questions added to the pile.`);
    await refresh();
  };

  const running = Boolean(state?.segment.running);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [running]);
  // The running set's clock right now, run forward from the last poll.
  const setClock = state ? clockFor(state.segment, state.segmentAt, now) : clockFor({ running: false, performerId: null, index: null, remainingMs: 0, nextSwitchMs: 0 }, 0, now);

  const takeLineup = (data: Change & Record<string, unknown>) => {
    if (!data.lineup || !data.segment) return;
    const lineup = parseLineup(data.lineup);
    const segment = data.segment;
    // The server's lineup: every name in it is one the server holds.
    setState((current) => current ? { ...current, lineup, typed: [], segment, segmentAt: Date.now() } : current);
  };

  /**
   * Tonight's performers as the website lists them, added as cards (see listed-performers): once the
   * Control Center has loaded, then every few minutes while no set runs, in case the bill changes.
   * Nothing shows unless someone was added or renamed; a failed check waits for the next one. Gives
   * back what the host is told ("" for nothing), which `announce` false leaves for the caller to say.
   */
  const addListedPerformers = async (announce = true): Promise<string> => {
    let news = "";
    await change(API, { listedPerformers: true }, (data) => {
      const added = Array.isArray(data.added) ? data.added.filter((name): name is string => typeof name === "string") : [];
      const renamed = Array.isArray(data.renamed)
        ? data.renamed.filter((pair): pair is [string, string] => Array.isArray(pair) && pair.length === 2 && pair.every((name) => typeof name === "string"))
        : [];
      if (!added.length && !renamed.length) return;
      takeLineup(data);
      news = listedNotice(added, renamed);
      if (announce) setNotice(news);
    }, "Could not read tonight's lineup from the website.", { background: true });
    return news;
  };
  const listedCheck = useRef(addListedPerformers);
  useEffect(() => { listedCheck.current = addListedPerformers; });
  const stageBusy = useRef(running);
  useEffect(() => { stageBusy.current = running; }, [running]);
  const loaded = state !== null;
  useEffect(() => {
    if (!loaded) return;
    void listedCheck.current();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && !stageBusy.current && pending.current === 0) void listedCheck.current();
    }, LISTED_EVERY_MS);
    return () => clearInterval(timer);
  }, [loaded]);

  /**
   * Save the lineup. It shows at once; the server's answer (and the next poll) settle it. `quiet` (a name
   * typed into a card) leaves the buttons live. True once the server has it.
   */
  const saveLineup = async (input: LineupInput, optimistic: Lineup, options?: { quiet?: boolean }) => {
    const typed = typedNames(state?.lineup ?? null, state?.typed ?? [], input);
    setState((current) => current ? { ...current, lineup: optimistic, typed } : current);
    for (const entry of input) for (const id of entry.slots) if (id) forget(id);
    // The cards this lineup was made from, with the names they showed: a card added since (from the website, or on
    // another device) stays where it is, and a name changed since that the host left alone keeps its new spelling.
    const seen = state ? { seen: seenCards(state.lineup, typed) } : {};
    const ok = await change(API, { lineup: input, ...seen }, takeLineup, "Could not save the lineup.", options);
    // Saved or not, the waiting list catches up with what moved in or out of the cards.
    await refresh();
    return ok;
  };

  /** "+ Set": into the first open slot of the set on stage, else the next card that has not run. */
  const addToSet = (item: Submission) => {
    if (!state) return;
    const to = firstEmptySlot(state.lineup, setClock);
    const input = to && applyDrop(state.lineup, to, { from: "pile", id: item.id }, setClock);
    if (!input || !to) return;
    const optimistic: Lineup = { ...state.lineup, performers: state.lineup.performers.map((performer) => performer.id !== to.performer ? performer : {
      ...performer, slots: performer.slots.map((slot, i) => (i === to.slot ? { submissionId: item.id, question: item.decision, name: item.name.trim() } : slot)),
    }) };
    void saveLineup(input, optimistic);
  };

  const startSet = async (performerId: string) => {
    if (!state) return;
    const performer = state.lineup.performers.find((entry) => entry.id === performerId);
    if (!performer) return;
    const who = performer.name || "this performer";
    const timing = timingOf(state.lineup, performer);
    const replacing = running && state.segment.performerId !== performerId;
    const warnings = [
      replacing ? "This stops the set that is running now." : "",
      !performer.name && timing.nameMs ? `There is no name on this card, so the screen stays blank for the first ${durationWords(timing.nameMs)}.` : "",
      performer.slots.every((slot) => !slot) ? "No questions are lined up." : "",
    ].filter(Boolean);
    if (warnings.length && !window.confirm(`Start ${who}'s ${durationWords(timing.setMs)}?\n\n${warnings.join("\n")}`)) return;
    const ok = await change(API, { segment: "start", performerId }, (data) => {
      takeLineup(data);
      // The set owns the screen: the server took the menu, the question and the host's message down.
      setState((current) => current ? { ...current, menu: false, selected: null, message: current.message ? { ...current.message, on: false } : current.message } : current);
      setNow(Date.now());
      setNotice(`${who === "this performer" ? "The set" : `${who}'s set`} has started. ${timing.nameMs ? `Their name is on screen; the first question goes up at ${clockText(timing.nameMs)}.` : "The first question is up now."}`);
    }, "Could not start the set.");
    if (ok) await refresh();
  };

  const stopSet = async () => {
    if (!window.confirm("Stop the set? The timer comes off the live screen and the screen clears.")) return;
    const ok = await change(API, { segment: "stop" }, (data) => {
      takeLineup(data);
      setNotice("Set stopped.");
    }, "Could not stop the set.");
    if (ok) await refresh();
  };

  /** Set timing and clearing finished cards: the server answers with the whole lineup. */
  const editLineup = async (body: object, done: string, failed: string) => {
    const ok = await change(API, body, (data) => {
      takeLineup(data);
      setNotice(done);
    }, failed);
    // Questions that came out of a card are back in the waiting list.
    if (ok) await refresh();
    return ok;
  };

  const setManualOpen = (manualOpen: boolean) =>
    change(API, { manualOpen }, (data) => {
      setState((current) => current ? {
        ...current, questionsOpen: Boolean(data.questionsOpen), manualOpen: Boolean(data.manualOpen), pageLive: Boolean(data.pageLive),
        manualClosed: Boolean(data.manualClosed),
      } : current);
      setNotice(manualOpen ? "Questions are open now and will stay open until you return to the schedule." : "Questions are following the schedule again.");
    }, "Could not update questions.");

  /** Stop new questions mid-show (the pile is full): the form says it is closed until you open it again or tonight's hours end. */
  const closeQuestionsNow = () =>
    change(API, { manualClosed: true }, (data) => {
      setState((current) => current ? {
        ...current, questionsOpen: Boolean(data.questionsOpen), manualOpen: Boolean(data.manualOpen), pageLive: Boolean(data.pageLive), manualClosed: Boolean(data.manualClosed),
      } : current);
      setNotice(data.manualClosed
        ? "Questions are closed. The form stays closed until you open it again or tonight's hours end; next week opens on schedule."
        : "Questions are closed. They open again at the scheduled time.");
    }, "Could not update questions.");

  /** Save a fix to a question's words or name (or put back what was sent), wherever it sits. */
  const editQuestion = (id: string, edit: QuestionChange) =>
    change(API, { editQuestion: { submissionId: id, ...edit } }, (data) => {
      const item = data.submission;
      if (!item) return;
      setState((current) => current ? withEdit(current, item) : current);
      setNotice(`${"revert" in edit ? "Back to what they sent." : "Saved."}${item.id === state?.selected?.submissionId ? " The live screen shows it within a few seconds." : ""}`);
    }, "Could not save that question.");

  /** An archived question back to the waiting list. */
  const restore = (id: string) =>
    change(API, { restore: id }, (data) => {
      const item = data.submission;
      setState((current) => current ? {
        ...current,
        archived: current.archived.filter((entry) => entry.id !== id),
        submissions: item ? [item, ...current.submissions] : current.submissions,
      } : current);
      setNotice("Back in the waiting list.");
    }, "Could not bring that question back.");

  const remove = async (item: Submission) => {
    if (!window.confirm(`Delete this question for good?\n\n${item.decision.slice(0, 120)}`)) return;
    forget(item.id);
    await change(PILE_API, { action: "delete", id: item.id }, () => {
      setState((current) => current ? {
        ...current,
        submissions: current.submissions.filter((entry) => entry.id !== item.id),
        shown: current.shown.filter((entry) => entry.id !== item.id),
        archived: current.archived.filter((entry) => entry.id !== item.id),
        // Deleting the question on screen clears the screen on the server too.
        selected: current.selected?.submissionId === item.id ? null : current.selected,
      } : current);
    }, "Could not delete that question.");
  };

  const archive = async () => {
    if (!window.confirm("Archive every question from tonight? The pile goes back to zero and the screen clears.")) return;
    // The server archives a batch at a time so a big pile cannot outlast one
    // request; keep asking until it says nothing is left. Bounded, so a server
    // that stopped making progress cannot spin here.
    // Texts still in the mailbox are tonight's too: in the pile first, so they are archived with it.
    await pullTexts();
    let done = false;
    for (let pass = 0; pass < 40; pass += 1) {
      let remaining = 0;
      const ok = await change(PILE_API, { action: "archive-all" }, (data) => { remaining = Number(data.remaining) || 0; }, "Could not archive the pile. Try again.", { own: true });
      if (!ok) break;
      if (!remaining) { done = true; break; }
    }
    // Only a finished archive says so; a failed pass leaves its own message up.
    if (done) {
      setFresh(new Set());
      setNotice("Tonight's pile is archived. The screen is clear.");
    }
    await refresh();
  };

  /**
   * Clear the show for the next one: archive the questions (as above), then empty the lineup
   * and take the screen and any message down. The menu side is left exactly as it is.
   */
  const freshShow = async () => {
    if (!window.confirm(
      "Start a fresh show?\n\n"
      + "Clears: tonight's questions (archived, so you can restore them), the lineup and its sets, the screen and any message.\n\n"
      + "Keeps: the drink list, the daytime menu, the bartender, the marquee, the QR codes, the screen words and settings, and your set timing."
    )) return;
    // The screen and lineup go first, so the room is clear even if the archive needs another try.
    const cleared = await change(API, { freshShow: true }, (data) => {
      takeLineup(data);
      setState((current) => current ? { ...current, selected: null, message: current.message ? { ...current.message, on: false } : current.message } : current);
    }, "Could not clear the lineup and the screen. Try again.");
    if (!cleared) { await refresh(); return; }
    // Texts still in the mailbox are tonight's too: in the pile first, so they are archived with it.
    await pullTexts();
    let archived = false;
    for (let pass = 0; pass < 40; pass += 1) {
      let remaining = 0;
      const ok = await change(PILE_API, { action: "archive-all" }, (data) => { remaining = Number(data.remaining) || 0; }, pass
        ? "The screen and lineup are clear, but some questions are not archived yet. Tap Start a fresh show again."
        : "The screen and lineup are clear, but the questions could not be archived. Tap Start a fresh show again.", { own: true });
      if (!ok) break;
      if (!remaining) { archived = true; break; }
    }
    if (archived) {
      setFresh(new Set());
      setNotice("Fresh show. Questions archived and hidden, lineup cleared, screen clear. The menus weren't touched.");
    }
    await refresh();
    // Cleared before tonight's show: its performers from the website come straight back in, said after the rest.
    const back = await addListedPerformers(false);
    if (back) setNotice((current) => (current ? `${current} ${back}` : back));
  };

  if (authLost) return (
    <main className="flex min-h-svh items-center justify-center px-5">
      <a href="/admin/run-show" className="underline">Sign in again to the Control Center</a>
    </main>
  );

  // Waiting: not in a card. Read against the lineup as it shows, so a question leaves the list the moment it
  // goes into a card, rather than when the server next answers, and "+ Set" can't put it in a second slot.
  const lined = state ? slottedIds(state.lineup) : new Set<string>();
  const waiting = (state?.submissions ?? []).filter((item) => !lined.has(item.id));
  const onScreenId = state?.selected?.submissionId ?? null;
  const screenSettings = parseScreenSettings(state?.screen);
  const screenMessage = parseMessage(state?.message);
  const isEditing = (at: Editing["at"], id: string) => editing?.at === at && editing.id === id;
  // A waiting question with its editor open stays put: listed whatever the search, and out of reach of
  // Show on screen, + Set, Draw one and Fill empty, so the typing is never thrown away under the host.
  const held = editing?.at === "pile" ? editing.id : null;
  const listed = waiting.filter((item) => item.id === held || matchesSearch(item, search));
  const onScreenItem = state ? onScreenQuestion(state.selected, [state.shown, state.submissions, state.archived]) : null;
  const onStage = running ? state?.lineup.performers.find((performer) => performer.id === setClock.performerId) : undefined;
  const status = !state ? "Connecting…" : screenStatus({
    menu: state.menu ? state.menuStyle : null,
    message: screenMessage.on,
    set: running ? { name: onStage?.name ?? "", index: setClock.index } : null,
    question: Boolean(state.selected),
    // The daytime menu turns its pages on the TV when it is switched on and there is more than the full board to show.
    rotating: state.menu && state.menuStyle === "custom" && state.menuRotateOn && menuPages(boardDrinks(state.drinks, state.menuSamePriceLine)).length > 1,
  });
  // Where "+ Set" would put a question; null when no card has an open slot, and the button says why it waits.
  const openSlot = state ? firstEmptySlot(state.lineup, setClock) : null;

  return (
    // On a desktop (xl and up) the whole page is one screen: it never scrolls, and each of its three columns
    // scrolls on its own, so the live screen's buttons stay in view whatever is open elsewhere.
    <main className="min-h-svh bg-neutral-950 px-4 py-6 text-white sm:px-6 xl:h-svh xl:overflow-hidden xl:py-4">
      <div className="mx-auto max-w-6xl xl:flex xl:h-full xl:max-w-[1800px] xl:flex-col">
        <header className="mb-6 flex flex-wrap items-start justify-between gap-4 xl:mb-3 xl:items-center">
          <div className="xl:flex xl:items-baseline xl:gap-4">
            <h1 className="text-2xl font-semibold">Control Center</h1>
            <p className="mt-1 text-sm text-neutral-400 xl:mt-0 xl:hidden 2xl:block">Bad Decisions, show night. Questions land here as they come in; the live screen follows what you pick.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 [&>a]:inline-flex [&>a]:min-h-11 [&>a]:items-center sm:[&>a]:min-h-0">
            {state ? <SavePill cards={Object.entries(phases)} /> : null}
            {state ? (
              <button type="button" onClick={() => setManaging(true)} className="inline-flex min-h-11 items-center rounded-md bg-[#ff2e4d] px-4 py-2 text-sm font-semibold text-white sm:min-h-0">
                📋 All questions
              </button>
            ) : null}
            {producer ? null : <a href="/admin" className="rounded-md border border-white/30 px-4 py-2 text-sm">Admin</a>}
            <a href="/bad-decisions/live" target="_blank" rel="noopener noreferrer" className="rounded-md bg-white px-4 py-2 text-sm font-semibold text-black">
              Open live screen
            </a>
          </div>
        </header>

        {updated ? (
          <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-sky-400/60 bg-sky-950/40 px-4 py-2 text-sm text-sky-100">
            <span>A newer Control Center is available. Saved content keeps updating live, and this page keeps your unsaved edits.</span>
            <a href="/admin/run-show" target="_blank" rel="noopener noreferrer" className="rounded-md bg-sky-300 px-3 py-1.5 font-semibold text-black">Open latest Control Center</a>
          </div>
        ) : null}
        {state?.staleScreen ? (
          <div role="status" className="mb-4 rounded-lg border border-amber-300/60 bg-amber-950/40 px-4 py-2 text-sm text-amber-100">
            Newer screen software is available. The TV keeps its current page, sound and full screen while saved content updates live. When you&rsquo;re ready to use newly added screen features, open a new live screen from the TV laptop.
          </div>
        ) : null}
        {/* Pinned to the window rather than the page, so a press far down (a drink list or settings save) still shows what happened. */}
        <div className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+0.75rem)] z-[80] flex flex-col items-center gap-2 px-4">
          {error ? (
            <div role="alert" className="pointer-events-auto flex max-w-xl items-start gap-2 rounded-lg border border-red-400/60 bg-neutral-900/95 py-2 pl-4 pr-2 text-sm text-red-200 shadow-lg">
              <span className="min-w-0 flex-1 py-0.5">{error}</span>
              <button type="button" onClick={() => setError("")} aria-label="Dismiss the error" className="shrink-0 rounded px-2 py-0.5 text-red-200 hover:text-white">✕</button>
            </div>
          ) : null}
          {notice ? <p role="status" className="max-w-xl rounded-lg border border-emerald-400/50 bg-neutral-900/95 px-4 py-2 text-sm text-emerald-200 shadow-lg">{notice}</p> : null}
          {loadError ? <p role="status" className="max-w-xl rounded-lg border border-amber-300/60 bg-neutral-900/95 px-4 py-2 text-sm text-amber-100 shadow-lg">Not up to date: {loadError} It keeps trying every few seconds.</p> : null}
        </div>
        {state?.truncated ? <p className="mb-4 text-sm text-amber-200">Showing the newest available questions. There are more stored than can be listed at once; delete some archived ones to bring the rest into view.</p> : null}

        {/* Show-time controls first: the live screen, then Sets and Questions, with setup last. On a wide screen setup
            sits under the live screen; on a phone it comes after the questions, so mid-show taps are near the top. */}
        <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:grid-rows-[auto_1fr] xl:min-h-0 xl:flex-1 xl:grid-cols-[minmax(0,5fr)_minmax(0,4fr)_minmax(0,4fr)] xl:grid-rows-1 xl:gap-5">
          <section aria-label="Live screen" className="min-w-0 lg:col-start-1 lg:row-start-1 xl:relative xl:min-h-0 xl:overflow-y-auto xl:pr-2">
            <div className="mb-3 space-y-3">
              <div>
                <p className="text-xs uppercase tracking-widest text-neutral-400">Live screen</p>
                <p className="text-sm">{status}</p>
              </div>
              {/* The show's two everyday moves on their own row; the occasional ones under them. */}
              <div className="flex flex-wrap items-center gap-2 [&>button]:min-h-11 sm:[&>button]:min-h-0">
                <button type="button" onClick={() => void draw()} disabled={busy || running || !waiting.some((item) => item.id !== held)} title={running ? SET_OWNS_SCREEN : undefined} className="rounded-md bg-white px-4 py-2 text-sm font-semibold text-black disabled:opacity-50">🎲 Draw one</button>
                <button type="button" onClick={() => void select(null)} disabled={busy || running || !state?.selected} title={running ? SET_OWNS_SCREEN : undefined} className="rounded-md border border-white/30 px-4 py-2 text-sm disabled:opacity-40">Clear screen</button>
              </div>
              <div className="flex flex-wrap items-center gap-2 [&>button]:min-h-11 sm:[&>button]:min-h-0">
                {screenMessage.on ? (
                  // Always in reach, even with the message card folded away (say, after a reload mid-show).
                  <button type="button" onClick={() => void sendMessage({ on: false })} disabled={busy || !state} className="rounded-md bg-sky-300 px-4 py-2 text-sm font-semibold text-black disabled:opacity-50">
                    Take message down
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => void playExplainer()}
                  disabled={busy || !state || explaining}
                  title="Explains Bad Decisions to the room and plays an example with the sound"
                  className="rounded-md border border-[#ff2e4d] px-4 py-2 text-sm font-semibold text-[#ff8a9c] disabled:opacity-50"
                >
                  {explaining ? "Intro playing…" : "Intro"}
                </button>
                <TestSoundButton sound={screenSettings.sound} name={stingName(screenSettings)} busy={busy || !state} test={() => screenAction({ soundTest: true }, `The projector is playing ${stingName(screenSettings)}. Nothing heard? Click the live screen once to turn its sound on, then test again.`, "Could not test the sound.")} />
                {(["standard", "custom"] as const).map((style) => {
                  const up = Boolean(state?.menu) && state?.menuStyle === style;
                  const label = style === "custom" ? "custom menu" : "drink menu";
                  return (
                    <button
                      key={style}
                      type="button"
                      onClick={() => void setMenu(up ? null : style)}
                      disabled={busy || !state}
                      aria-pressed={up}
                      title={style === "custom" ? "The venue's daytime menu: your own heading, colours and QR, none of the show's" : "The show-night drink menu, with the Bad Decisions QR"}
                      className={`rounded-md px-4 py-2 text-sm font-semibold disabled:opacity-50 ${up ? "bg-amber-300 text-black" : "border border-amber-300/70 text-amber-200"}`}
                    >
                      {up ? `Hide ${label}` : label.charAt(0).toUpperCase() + label.slice(1)}
                    </button>
                  );
                })}
              </div>
            </div>
            <LiveMirror ready={Boolean(state)} onEditMenu={state?.menu ? (pageKey) => {
              const page = state.menuStyle === "custom" && pageKey && pageKey !== "full"
                ? menuPages(boardDrinks(state.drinks, state.menuSamePriceLine)).find((entry) => entry.key === pageKey)
                : undefined;
              menuEditor.current?.open(state.menuStyle, page ? { page } : undefined);
            } : undefined} />
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-neutral-500">
              <span>Click or tap the preview to enlarge it.{state?.menu ? " Drag and resize the menu blocks in the larger view." : " It shows exactly what is on the projector."}</span>
              <span>Saved changes appear here automatically.</span>
            </div>
            <MessageCard
              message={screenMessage}
              menu={Boolean(state?.menu)}
              busy={busy || !state}
              send={sendMessage}
              onPhase={phaseOf("message-card")}
            />
            {state?.selected ? (
              <div className="mt-4 rounded-lg border border-white/20 p-4">
                <p className="whitespace-pre-wrap break-words text-lg">{state.selected.question}</p>
                {state.selected.name ? <p className="mt-1 text-sm text-neutral-300">— {state.selected.name} {screenSettings.names ? "(shown on screen)" : "(name hidden on screen)"}</p> : null}
                {onScreenItem && isEditing("screen", onScreenItem.id) ? (
                  <QuestionEditor question={onScreenItem} live busy={busy} save={(edit) => editQuestion(onScreenItem.id, edit)} close={() => setEditing(null)} />
                ) : onScreenItem ? (
                  <button type="button" onClick={() => setEditing({ at: "screen", id: onScreenItem.id })} disabled={busy} className="mt-3 rounded-md border border-white/30 px-3 py-1.5 text-sm disabled:opacity-50">Edit</button>
                ) : null}
              </div>
            ) : null}

            <div className="mt-4 rounded-lg border border-white/20 p-4">
              <p className="text-sm">{!state ? "Checking questions…" : state.questionsOpen ? "Questions are open" : state.manualClosed ? "Questions are closed (you closed them)" : "Questions are closed"}</p>
              <p className="mt-1 text-sm text-neutral-400">
                {state && !state.pageLive
                  ? "The Bad Decisions page is switched off, so the QR goes nowhere. Open questions now switches it on."
                  : "Open questions whenever you want. The live screen stays as it is."}
              </p>
              <div className="mt-3 flex flex-wrap gap-3 [&>button]:min-h-11 sm:[&>button]:min-h-0">
                {/* Only greyed out when pressing it would change nothing: open by hand but closed by "Close questions now" still opens. */}
                <button type="button" onClick={() => void setManualOpen(true)} disabled={busy || !state || (state.manualOpen && state.questionsOpen)} className="rounded-md bg-white px-4 py-2 text-sm font-semibold text-black disabled:opacity-50">Open questions now</button>
                {state?.questionsOpen ? <button type="button" onClick={() => void closeQuestionsNow()} disabled={busy} title="Stops new questions, for example when the pile is full. The form says it is closed." className="rounded-md border border-red-500/60 px-4 py-2 text-sm text-red-200 disabled:opacity-50">Close questions now</button> : null}
                {state?.manualOpen || state?.manualClosed ? <button type="button" onClick={() => void setManualOpen(false)} disabled={busy} className="rounded-md border border-white/30 px-4 py-2 text-sm disabled:opacity-50">Use scheduled hours</button> : null}
              </div>
              {texting.on ? (
                <p className={`mt-3 text-xs ${texting.error ? "text-amber-200" : "text-neutral-500"}`}>
                  {texting.error ? `Texts aren't coming through: ${texting.error}. The form still works.` : "Collecting texts from the forwarding mailbox as well as the form."}
                </p>
              ) : null}
            </div>

            {state ? (
              <BartenderField
                name={state.menuBartender}
                label={state.menuBartenderLabel}
                font={state.menuBartenderFont}
                color={state.menuBartenderColor}
                fallbackColor={state.menuColor}
                live={state.menu}
                busy={busy}
                save={saveBartender}
                onPhase={phaseOf("bartender-field")}
              />
            ) : null}
            {state ? <MenuCountdownCard
              saved={state.menuCountdown ?? DEFAULT_MENU_COUNTDOWN}
              live={state.menu}
              busy={busy}
              save={saveMenuCountdown}
              onPhase={phaseOf("menu-countdown-card")}
            /> : null}
            <nav aria-label="Jump to a card" className="mt-4 flex flex-wrap gap-2">
              {JUMPS.map(({ id, label, focus }) => {
                const phase = phases[id];
                const waiting = phase === "unsaved" || phase === "failed";
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => openCard(id, focus)}
                    className={`min-h-11 rounded-full border px-3 py-1 text-xs sm:min-h-0 ${phase === "failed" ? "border-red-500 text-red-200" : waiting ? "border-amber-300/70 text-amber-200" : "border-white/25 text-neutral-200"}`}
                  >
                    {label}
                    {waiting ? <span aria-hidden="true"> {phase === "failed" ? "✕" : "●"}</span> : null}
                    {waiting ? <span className="sr-only">{phase === "failed" ? " (didn't save)" : " (not saved yet)"}</span> : null}
                  </button>
                );
              })}
            </nav>
            {state ? (
              <DrinkListCard
                saved={state.drinks}
                layout={state.menuLayout ?? null}
                countdown={state.menuCountdown ?? DEFAULT_MENU_COUNTDOWN}
                live={state.menu}
                qr={state.pageLive ? boardQr(previewQr(screenSettings), "menu") : null}
                words={standardMenuWords(screenSettings)}
                bartender={readBartenderLook({ name: state.menuBartender, font: state.menuBartenderFont, color: state.menuBartenderColor || state.menuColor, label: state.menuBartenderLabel })}
                busy={busy}
                save={saveDrinks}
                samePriceLine={state.menuSamePriceLine}
                saveSamePriceLine={saveSamePriceLine}
                onEnlarge={(preview) => menuEditor.current?.open("standard", preview)}
                onPhase={phaseOf("drink-list-card")}
              />
            ) : null}
          </section>

          <section aria-label="Question submissions" className="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1 xl:row-span-1 xl:relative xl:min-h-0 xl:overflow-y-auto xl:pr-2">
            {state ? (
              <LineupPanel
                lineup={state.lineup}
                clock={setClock}
                waiting={held ? waiting.filter((item) => item.id !== held) : waiting}
                busy={busy}
                dragging={dragging}
                setDragging={setDragging}
                save={saveLineup}
                start={startSet}
                stop={stopSet}
                edit={editLineup}
                editQuestion={editQuestion}
                onPhase={notePhase}
              />
            ) : null}

            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base">Questions{state ? ` (${waiting.length})` : ""}</h2>
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" onClick={() => setManaging(true)} disabled={!state} className="min-h-11 rounded-md border border-[#ff2e4d]/70 px-3 py-2 text-sm text-[#ff8a9c] disabled:opacity-40 sm:min-h-0">📋 Manage all</button>
                <label className="flex min-h-11 cursor-pointer items-center gap-1.5 text-xs text-neutral-400 sm:min-h-0">
                  <input type="checkbox" className="h-4 w-4 accent-white" checked={ping} onChange={(event) => writePing(event.target.checked)} />
                  Ping when one arrives
                </label>
                <button type="button" onClick={() => void refresh()} disabled={busy} className="min-h-11 px-3 py-2 text-sm underline disabled:opacity-40 sm:min-h-0">Refresh</button>
              </div>
            </div>
            <QuestionSearch value={search} onChange={setSearch} total={waiting.length} matching={listed.length} />
            {fresh.size ? (
              <div role="status" className="mb-3 flex items-center justify-between gap-3 rounded-lg border border-emerald-500/50 bg-emerald-950/40 px-4 py-2 text-sm text-emerald-200">
                <span>{fresh.size === 1 ? "1 new question" : `${fresh.size} new questions`} since you last looked</span>
                <button type="button" onClick={() => setFresh(new Set())} className="min-h-11 px-1 underline sm:min-h-0">Got it</button>
              </div>
            ) : null}
            {/* A greyed-out button's title only shows to a mouse, so a phone gets the reason in words too. */}
            {state && waiting.length > 0 && state.lineup.performers.length > 0 && !openSlot ? <p className="mb-3 text-xs text-neutral-500">“+ Set” is greyed out: no open slot. {NO_OPEN_SLOT}</p> : null}
            {!state ? <p role="status" className="text-neutral-400">Loading questions…</p> : waiting.length === 0 ? <p className="text-neutral-400">No questions waiting. New submissions appear here by themselves.</p> : (
              <ul className="space-y-3">
                {listed.map((item) => {
                  const isNew = fresh.has(item.id);
                  return (
                    <li
                      key={item.id}
                      draggable={!busy && item.id !== held}
                      onDragStart={(event) => { event.dataTransfer.setData("text/plain", item.decision); setDragging({ from: "pile", id: item.id }); }}
                      onDragEnd={() => setDragging(null)}
                      className={`cursor-grab rounded-lg border p-4 transition-colors ${isNew ? "border-emerald-400/70 bg-emerald-950/30" : "border-white/15"}`}
                    >
                      {isNew ? <span className="mb-2 inline-block rounded-full bg-emerald-400 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-black">New</span> : null}
                      <p className="whitespace-pre-wrap break-words text-lg leading-relaxed">{item.decision}</p>
                      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                        <span className="text-sm text-neutral-400">{item.name || "Anonymous"}{item.createdAt ? ` · ${timeOf(item.createdAt)}` : ""}</span>
                        <span className="flex flex-wrap gap-2 [&>button]:min-h-11 sm:[&>button]:min-h-0">
                          <button type="button" onClick={() => setEditing({ at: "pile", id: item.id })} disabled={busy || item.id === held} className="rounded-md px-3 py-2.5 text-sm text-neutral-400 hover:text-white disabled:opacity-50">Edit</button>
                          <button type="button" onClick={() => void remove(item)} disabled={busy} className="rounded-md px-3 py-2.5 text-sm text-neutral-400 hover:text-white disabled:opacity-50">Delete</button>
                          <button type="button" onClick={() => addToSet(item)} disabled={busy || !state || item.id === held || !openSlot} title={item.id === held ? "Save or cancel the edit first" : !openSlot ? `No open slot. ${NO_OPEN_SLOT}` : "Into the next empty slot: the set on stage first, then the next performer"} className="rounded-md border border-[#ff2e4d]/70 px-3 py-2.5 text-sm text-[#ff8a9c] disabled:opacity-40">+ Set</button>
                          <button type="button" disabled={busy || running || item.id === held} title={item.id === held ? "Save or cancel the edit first" : running ? SET_OWNS_SCREEN : undefined} onClick={() => void select(item.id)} className="shrink-0 rounded-md bg-white px-4 py-2.5 text-sm font-semibold text-black disabled:opacity-50">Show on screen</button>
                        </span>
                      </div>
                      {item.id === held ? <QuestionEditor question={item} busy={busy} save={(edit) => editQuestion(item.id, edit)} close={() => setEditing(null)} /> : null}
                    </li>
                  );
                })}
              </ul>
            )}

            <details className="mt-6 rounded-lg border border-white/20 p-4">
              <summary className="-my-3 cursor-pointer py-3 text-sm sm:my-0 sm:py-0">➕ Preload questions</summary>
              <form className="mt-3 space-y-3" onSubmit={(event) => { event.preventDefault(); void preload(); }}>
                <p className="text-sm text-neutral-400">Add your own questions to the pile, alongside the ones that come in from the QR code. One per line. They work the same: show them, draw them, delete them.</p>
                <label htmlFor="preload-text" className="sr-only">Questions, one per line</label>
                <textarea
                  id="preload-text"
                  value={preloadText}
                  onChange={(event) => setPreloadText(event.target.value)}
                  rows={5}
                  placeholder={"Should I text my ex back?\nShould I quit my job to sell hot sauce?"}
                  disabled={!state}
                  className="w-full rounded-md border border-white/30 bg-black px-3 py-2 text-base text-white placeholder:text-neutral-500 sm:text-sm"
                />
                <div className="flex flex-wrap gap-2 [&>*]:min-h-11 sm:[&>*]:min-h-0">
                  <label htmlFor="preload-name" className="sr-only">Name on screen (optional)</label>
                  <input
                    id="preload-name"
                    type="text"
                    value={preloadName}
                    onChange={(event) => setPreloadName(event.target.value)}
                    maxLength={NAME_MAX}
                    placeholder="Name on screen (optional)"
                    disabled={!state}
                    className="min-w-0 flex-1 basis-48 rounded-md border border-white/30 bg-black px-3 py-2 text-base text-white placeholder:text-neutral-500 sm:text-sm"
                  />
                  <button type="submit" disabled={busy || !state || !preloadText.trim()} className="rounded-md bg-white px-4 py-2 text-sm font-semibold text-black disabled:opacity-50">Add to pile</button>
                </div>
                <p className="text-xs text-neutral-500">Up to {PRELOAD_MAX} at a time. Leave the name blank to show them as anonymous.</p>
              </form>
            </details>

            <details className="mt-4 rounded-lg border border-white/20 p-4">
              <summary className="-my-3 cursor-pointer py-3 text-sm sm:my-0 sm:py-0">Already shown tonight{state ? ` (${state.shown.length})` : ""}</summary>
              {state?.shown.length ? (
                <div role="list" className="mt-3 space-y-2">
                  {state.shown.map((item) => isEditing("shown", item.id) ? (
                    <div role="listitem" key={item.id}><QuestionEditor question={item} live={item.id === onScreenId} busy={busy} save={(edit) => editQuestion(item.id, edit)} close={() => setEditing(null)} /></div>
                  ) : (
                    <div role="listitem" key={item.id} className={`flex flex-wrap items-start justify-between gap-x-3 gap-y-1 rounded-md border px-3 py-2 ${item.id === onScreenId ? "border-white bg-white/10" : "border-white/10"}`}>
                      <span className="min-w-0">
                        <span className="block whitespace-pre-wrap break-words text-sm">{item.decision}</span>
                        <span className="block text-xs text-neutral-500">{item.name || "Anonymous"}{item.id === onScreenId ? " · on screen now" : ""}</span>
                      </span>
                      <span className="flex shrink-0 gap-1 [&>button]:min-h-11 [&>button]:min-w-11 sm:[&>button]:min-h-0 sm:[&>button]:min-w-0">
                        <button type="button" onClick={() => setEditing({ at: "shown", id: item.id })} disabled={busy} className="px-2 py-1.5 text-xs text-neutral-400 hover:text-white disabled:opacity-50">Edit</button>
                        {item.id === onScreenId ? null : (
                          <button type="button" onClick={() => void putBack(item.id)} disabled={busy} className="rounded-md border border-white/20 px-3 py-1.5 text-xs disabled:opacity-50">Put it back</button>
                        )}
                        <button type="button" onClick={() => void remove(item)} disabled={busy} className="px-2 py-1.5 text-xs text-neutral-400 hover:text-white disabled:opacity-50">Delete</button>
                      </span>
                    </div>
                  ))}
                </div>
              ) : <p className="mt-3 text-sm text-neutral-500">Nothing has been on screen yet.</p>}
            </details>

            <details className="mt-4 rounded-lg border border-white/20 p-4">
              <summary className="-my-3 cursor-pointer py-3 text-sm sm:my-0 sm:py-0">End of the night</summary>
              <p className="mt-3 text-sm text-neutral-400">Clear the show so the next one starts at zero. Archived questions are hidden from the screen and the lists; open the archive below to restore or delete one.</p>
              <div className="mt-3 flex flex-wrap gap-2 [&>button]:min-h-11 sm:[&>button]:min-h-0">
                <button type="button" onClick={() => void freshShow()} disabled={busy || !state || running} title={running ? "Stop the set first." : undefined} className="rounded-md border border-red-500/60 bg-red-950/40 px-4 py-2 text-sm font-semibold text-red-100 disabled:opacity-40">🎬 Start a fresh show</button>
                <button type="button" onClick={() => void archive()} disabled={busy || !state || (!waiting.length && !state.shown.length)} className="rounded-md border border-white/20 px-4 py-2 text-sm text-neutral-300 disabled:opacity-40">🧹 Archive questions only</button>
              </div>
              <p className="mt-2 text-xs text-neutral-500">A fresh show clears the questions, the lineup and the screen. The drink list, the daytime menu, the bartender, the marquee, the QR codes and the screen settings stay as they are.</p>
              {state?.archived.length ? (
                <details className="mt-4">
                <summary className="cursor-pointer py-2 text-xs uppercase tracking-widest text-neutral-500">Archive ({state.archived.length}), hidden</summary>
                <div role="list" className="mt-2 space-y-1">
                  {state.archived.map((item) => (
                    <div role="listitem" key={item.id} className="flex items-start justify-between gap-3 text-sm text-neutral-400">
                      <span className="whitespace-pre-wrap break-words">{item.decision}{item.name ? <span className="text-neutral-600"> — {item.name}</span> : null}</span>
                      <span className="flex shrink-0 gap-1 [&>button]:min-h-11 sm:[&>button]:min-h-0">
                      <button type="button" onClick={() => void restore(item.id)} disabled={busy} title="Back to the waiting list" className="shrink-0 px-2 py-1 text-xs hover:text-white disabled:opacity-50">Restore</button>
                      <button type="button" onClick={() => void remove(item)} disabled={busy} className="shrink-0 px-2 py-1 text-xs hover:text-white disabled:opacity-50">Delete</button>
                      </span>
                    </div>
                  ))}
                </div>
                </details>
              ) : null}
            </details>
          </section>

          <section aria-labelledby="setup-heading" className="min-w-0 lg:col-start-1 lg:row-start-2 xl:col-start-3 xl:row-start-1 xl:relative xl:min-h-0 xl:overflow-y-auto xl:pr-2">
            <h2 id="setup-heading" className="text-xs uppercase tracking-widest text-neutral-400">Setup</h2>
            <p className="mt-1 text-sm text-neutral-500">Best done before the show. Arrange the menu, change its words and QR, or set up the daytime menu and marquee in the cards below, or a chip under the live screen.</p>
            {state ? (
              <MenuQrSizeCard
                saved={screenSettings.qrSize}
                busy={busy}
                save={(qrSize) => screenAction({ screen: { qrSize } }, "QR size saved for the live screen, the show-night menu and the Intro.", "Could not save the QR size.")}
                onPhase={phaseOf("menu-qr-size-card")}
              />
            ) : null}
            {state ? (
              <ShowQrCard
                saved={screenSettings}
                busy={busy}
                pageLive={state.pageLive}
                save={(screen) => screenAction({ screen }, "QR saved for the show screens. They pick it up within a couple of seconds.", "Could not save the QR.")}
                onPhase={phaseOf("show-qr-card")}
              />
            ) : null}
            {state ? (
              <ScreenWordsCard
                saved={screenSettings}
                busy={busy}
                pageLive={state.pageLive}
                save={(screen) => screenAction({ screen }, "Words saved. The screens pick them up within a couple of seconds.", "Could not save the words.")}
                onPhase={phaseOf("screen-words-card")}
              />
            ) : null}
            {state ? (
              <MarqueeCard
                text={state.marquee}
                custom={state.marqueeCustom}
                on={state.marqueeOn}
                speed={state.marqueeSpeed}
                color={state.marqueeColor}
                live={state.menu}
                showLive={state.menu && state.menuStyle === "standard"}
                busy={busy}
                save={saveMarquee}
                onPhase={phaseOf("marquee-card")}
              />
            ) : null}

            {state ? (
              <CustomMenuCard
                saved={customSettingsOf(state)}
                layout={state.menuLayout ?? null}
                countdown={state.menuCountdown ?? DEFAULT_MENU_COUNTDOWN}
                marqueeStyle={{ on: state.marqueeOn, speed: state.marqueeSpeed, color: state.marqueeColor }}
                drinks={state.drinks}
                samePriceLine={state.menuSamePriceLine}
                live={state.menu && state.menuStyle === "custom"}
                busy={busy}
                save={saveCustomMenu}
                editBartender={() => openCard("bartender-field", "#bartender-name")}
                onEnlarge={(preview) => menuEditor.current?.open("custom", preview)}
                onPhase={phaseOf("custom-menu-card")}
              />
            ) : null}

            {state ? (
              <MenuLayoutCard
                editorRef={menuEditor}
                saved={state.menuLayout ?? null}
                view={state}
                screen={screenSettings}
                drinks={state.drinks}
                pageLive={state.pageLive}
                busy={busy}
                save={saveMenuLayout}
                saveBartender={saveBartender}
                countdown={state.menuCountdown ?? DEFAULT_MENU_COUNTDOWN}
                saveCountdown={saveMenuCountdown}
                onPhase={phaseOf("menu-layout-card")}
              />
            ) : null}

            {state ? (
              <ScreenSettingsCard
                saved={screenSettings}
                busy={busy}
                save={(screen) => screenAction({ screen }, "Live screen settings saved. The projector picks them up within a couple of seconds.", "Could not save the live screen settings.")}
                onPhase={phaseOf("screen-settings-card")}
              />
            ) : null}

            <details className="mt-4 rounded-lg border border-white/20 p-4">
              <summary className="-my-3 cursor-pointer py-3 text-sm sm:my-0 sm:py-0">🔊 Sound on the live screen</summary>
              <div className="mt-3 space-y-3 text-sm text-neutral-300">
                <p>Browsers block sound until someone taps the page, unless you allow it for this site. When sound is off, the live screen shows a red <strong>“{screenSettings.soundOffPrompt || SCREEN_TEXT.soundOffPrompt.fallback}”</strong> button in the corner (change its words in <strong>✏️ Words on the screen</strong>, under “Buttons on the TV”). No button means sound is on.</p>
                <p className="font-semibold text-white">Every show (works on any browser)</p>
                <ol className="list-decimal space-y-1 pl-5">
                  <li>Open the live screen on the TV laptop.</li>
                  <li>Click anywhere on it once, or press <kbd className="rounded border border-white/30 px-1">F</kbd> to go full screen. Either one turns sound on.</li>
                  <li>Press <strong>🔊 Test sound</strong> here to hear it. It plays the question sound saved in <strong>📺 Live screen settings</strong>, where you can pick another, upload your own or change the volume.</li>
                </ol>
                <p className="font-semibold text-white">Set it once so sound starts by itself</p>
                <ul className="list-disc space-y-1 pl-5">
                  <li><strong>Microsoft Edge:</strong> on the live screen, click the lock icon in the address bar → Permissions for this site → Media autoplay → Allow. Reload.</li>
                  <li><strong>Firefox:</strong> click the permissions icon in the address bar → Autoplay → Allow Audio and Video. Reload.</li>
                  <li><strong>Safari (Mac):</strong> Safari menu → Settings for pinsandneedlescomedy.com → Auto-Play → Allow All Auto-Play. Reload.</li>
                  <li><strong>Chrome:</strong> Chrome has no autoplay setting. Quit Chrome fully, then start it with autoplay allowed. Mac: run <code className="rounded bg-white/10 px-1">open -a &quot;Google Chrome&quot; --args --autoplay-policy=no-user-gesture-required</code> in Terminal. Windows: add <code className="rounded bg-white/10 px-1">--autoplay-policy=no-user-gesture-required</code> to the end of the Chrome shortcut’s Target. Or use the every-show click above.</li>
                  <li><strong>iPad or iPhone:</strong> there is no setting. Tap the screen once before the show, and keep the screen from locking.</li>
                </ul>
                <p>If the red button is still there, click the live screen once to enable sound.</p>
              </div>
            </details>

            <details className="mt-4 rounded-lg border border-white/20 p-4">
              <summary className="-my-3 cursor-pointer py-3 text-sm sm:my-0 sm:py-0">📱 QR code for the tables</summary>
              <QrCode />
            </details>
          </section>
        </div>
      </div>
      {state && managing ? (
        <QuestionsManager
          lineup={state.lineup}
          clock={setClock}
          submissions={state.submissions}
          shown={state.shown}
          archived={state.archived}
          inSets={state.inSets}
          selected={state.selected}
          busy={busy}
          running={running}
          close={closeManager}
          editQuestion={editQuestion}
          remove={remove}
          show={select}
          putBack={putBack}
          restore={restore}
          saveLineup={saveLineup}
          addQuestions={addQuestions}
          say={setNotice}
        />
      ) : null}
    </main>
  );
}

/** The table QR's image; the server sends it uncached, so the browser never shows an old code. */
const QR_SRC = "/api/admin/decisions/qr";

/**
 * The QR code for the flyer and the table tent. It always opens the one fixed
 * Bad Decisions address, and its address here is fixed too, so the page drawn
 * on the server and in the browser agree.
 */
function QrCode() {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-4">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={QR_SRC} alt="QR code linking to /bad-decisions" width={128} height={128} className="h-32 w-32 shrink-0 rounded-lg bg-white p-2" />
      <div className="min-w-[200px] flex-1 text-sm leading-relaxed text-neutral-300">
        <p>People scan this to send a question in. It shows a countdown until the form opens, then the question. Print this exact code; older codes pointing to the plain page no longer work.</p>
        <a href={QR_SRC} target="_blank" rel="noreferrer" className="mt-2 inline-flex min-h-11 items-center underline sm:min-h-0">⬇️ Open full size to save</a>
      </div>
    </div>
  );
}

/** The question an editor was opened on is still where it was opened. */
function stillThere(editing: Editing, board: Pick<State, "submissions" | "shown" | "selected">): boolean {
  if (editing.at === "pile") return board.submissions.some((item) => item.id === editing.id);
  if (editing.at === "shown") return board.shown.some((item) => item.id === editing.id);
  return board.selected?.submissionId === editing.id;
}

/**
 * Pull forwarded texts from the mailbox. This page is only open during a show,
 * which is exactly when texts need collecting, so it stands in for a scheduler.
 * A mailbox that is not set up answers instantly and says so.
 */
async function collectTexts(setTexting: (value: { on: boolean; error: string }) => void) {
  try {
    const { text } = await fetchWithin("/api/admin/decisions/ingest", { method: "POST", cache: "no-store" }, POLL_TIMEOUT_MS);
    const result = (() => { try { return JSON.parse(text); } catch { return {}; } })();
    setTexting(result?.configured ? { on: true, error: result.ok ? "" : String(result.error || "Mailbox unreachable") } : { on: false, error: "" });
  } catch {
    // A failed pull must never stop the pile from loading.
    setTexting({ on: true, error: "Mailbox unreachable" });
  }
}

/** What to tell the host when a request fails: the server's own words, or a plain line for a timeout or a garbled answer. */
function plainError(failure: unknown, fallback: string): string {
  if (!(failure instanceof Error) || failure.name === "AbortError" || failure.name === "TimeoutError" || failure instanceof SyntaxError) return fallback;
  return failure.message;
}

function timeOf(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

/** A short, quiet tone. Nothing to load: the browser makes it. */
function playPing() {
  try {
    const Context = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Context) return;
    const context = new Context();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.value = 880;
    gain.gain.setValueAtTime(0.08, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.35);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.4);
    oscillator.onended = () => void context.close().catch(() => {});
  } catch {
    // Audio blocked or unsupported: the "New" pill still shows.
  }
}

/**
 * The ping switch lives in this browser, not in the content: it is the
 * preference of whoever is holding this device. Read through
 * useSyncExternalStore so the server render (off) and the first client
 * render agree.
 */
function subscribePing(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(PING_KEY, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(PING_KEY, callback);
  };
}

function readPing(): boolean {
  try { return window.localStorage.getItem(PING_KEY) === "1"; } catch { return false; }
}

function writePing(value: boolean) {
  try { window.localStorage.setItem(PING_KEY, value ? "1" : "0"); } catch {
    // Private mode or blocked storage: the switch still works for this page load.
  }
  window.dispatchEvent(new Event(PING_KEY));
  if (value) playPing();
}
