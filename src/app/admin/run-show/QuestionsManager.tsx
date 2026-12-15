"use client";

import { useEffect, useRef, useState } from "react";
import type { Submission } from "@/lib/types";
import type { LiveSelection } from "@/lib/live-selection";
import { NAME_MAX, PRELOAD_MAX } from "@/lib/decisions";
import { isEdited, originalOf, SEARCH_MAX, type QuestionChange } from "@/lib/questions";
import {
  FILTERS, FILTER_LABELS, boardRows, clearSlot, fillSlots, filterCounts, filterRows, lineupWith, performerLabel, placeLabel, sourceLabel,
  type BoardRow, type Filter,
} from "@/lib/question-board";
import type { Lineup } from "@/lib/segment";
import { applyDrop, firstOpen, toInput, type Clock, type Drag, type LineupInput } from "./LineupPanel";
import QuestionEditor from "./QuestionEditor";

type Props = {
  lineup: Lineup;
  clock: Clock;
  submissions: Submission[];
  shown: Submission[];
  archived: Submission[];
  inSets?: Submission[];
  selected: LiveSelection | null;
  busy: boolean;
  /** A set owns the screen, so "Show on screen" waits. */
  running: boolean;
  close: () => void;
  editQuestion: (id: string, change: QuestionChange) => Promise<boolean>;
  remove: (item: Submission) => Promise<void>;
  show: (id: string) => Promise<boolean>;
  putBack: (id: string) => Promise<boolean>;
  restore: (id: string) => Promise<boolean>;
  saveLineup: (input: LineupInput, optimistic: Lineup) => Promise<boolean>;
  /** Add questions to the pile, one per line; the new records, or null when it failed. */
  addQuestions: (text: string, name: string) => Promise<Submission[] | null>;
  /** A word for the host at the top of the page. */
  say: (notice: string) => void;
};

const TAP = "min-h-11 rounded-lg px-4 py-2 text-base font-medium disabled:opacity-40";

/**
 * Every question in one full-screen list, made for a phone mid-show: what
 * came in from the QR, what was texted, what the host pre-loaded, what is in
 * the performers' cards, shown and archived. Tap one to edit its words or
 * name, put it in a comic's set, move it, or take it out.
 */
export default function QuestionsManager(props: Props) {
  const { lineup, clock, busy, running, close, editQuestion, remove, show, putBack, restore, saveLineup, addQuestions, say } = props;
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [picking, setPicking] = useState<BoardRow | null>(null);
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  // The lineup as of the last render, for a save that runs after an await.
  const latest = useRef(lineup);
  useEffect(() => { latest.current = lineup; }, [lineup]);

  // The page under this screen stays put while it is open, so a scroll here never moves the Control Center.
  useEffect(() => {
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && !editing) close(); };
    window.addEventListener("keydown", onKey);
    return () => { document.body.style.overflow = before; window.removeEventListener("keydown", onKey); };
  }, [close, editing]);

  const rows = boardRows(props);
  const counts = filterCounts(rows);
  const listed = filterRows(rows, filter, search);
  // The All tab leaves the archive out. When it comes up empty, the Archived tab may still hold matches: say so.
  const archivedToo = filter === "all" && !listed.length ? filterRows(rows, "archived", search).length : 0;
  // The picked question, as it is now: it may have moved or gone since the sheet opened.
  const pickedRow = picking ? rows.find((row) => row.question.id === picking.question.id) ?? null : null;

  /** Into a comic's slot: from the pile, or moved (swapped) from another slot. */
  const assign = async (row: BoardRow, performerId: string, slot: number) => {
    const drag: Drag = row.place.at === "set" ? { from: "slot", performer: row.place.performerId, slot: row.place.slot } : { from: "pile", id: row.question.id };
    const input = applyDrop(lineup, { performer: performerId, slot }, drag, clock);
    if (!input) return;
    setPicking(null);
    if (await saveLineup(input, lineupWith(lineup, input, [row.question]))) {
      say(`In ${performerLabel(lineup, performerId)}'s set as question ${slot + 1}.`);
    }
  };

  const takeOut = async (row: BoardRow) => {
    if (row.place.at !== "set") return;
    const input = clearSlot(toInput(lineup), row.place.performerId, row.place.slot, row.question.id);
    if (!input) return;
    if (await saveLineup(input, lineupWith(lineup, input))) say("Out of the set and back in the waiting list.");
  };

  const add = async () => {
    const added = await addQuestions(text, name);
    if (!added) return;
    setText("");
    const performer = latest.current.performers.find((entry) => entry.id === target);
    if (!performer || !added.length) {
      say(added.length === 1 ? "1 question added to the waiting list." : `${added.length} questions added to the waiting list.`);
      setAdding(false);
      return;
    }
    const now = latest.current;
    const { input, placed } = fillSlots(toInput(now), performer.id, added.map((item) => item.id), firstOpen(clock, performer.id));
    const who = performerLabel(now, performer.id);
    if (placed && await saveLineup(input, lineupWith(now, input, added))) {
      const rest = added.length - placed;
      say(`${placed === 1 ? "1 question" : `${placed} questions`} added to ${who}'s set.${rest ? ` ${rest} more had no empty slot, so they're waiting.` : ""}`);
    } else if (!placed) {
      say(`Added, but ${who}'s set has no empty slot, so they're waiting.`);
    }
    setAdding(false);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="All questions"
      className="fixed inset-0 z-[60] flex flex-col bg-neutral-950 text-white"
      style={{ paddingTop: "env(safe-area-inset-top)", paddingLeft: "env(safe-area-inset-left)", paddingRight: "env(safe-area-inset-right)" }}
    >
      <header className="shrink-0 border-b border-white/10 px-4 pb-3 pt-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-xl font-semibold">Questions <span className="text-neutral-400">({counts.all})</span></h2>
          <div className="flex gap-2">
            <button type="button" onClick={() => setAdding((value) => !value)} aria-expanded={adding} className={`${TAP} border border-white/30`}>{adding ? "Cancel" : "＋ Add"}</button>
            <button type="button" onClick={close} className={`${TAP} bg-white font-semibold text-black`}>Done</button>
          </div>
        </div>
        <label htmlFor="manager-search" className="sr-only">Search every question</label>
        <input
          id="manager-search"
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          maxLength={SEARCH_MAX}
          placeholder="🔍 Search questions or names"
          enterKeyHint="search"
          className="mt-3 min-h-11 w-full rounded-lg border border-white/25 bg-black px-3 py-2 text-base text-white placeholder:text-neutral-500"
        />
        {/* One row of tabs that scrolls sideways on a narrow phone. */}
        <div role="tablist" aria-label="Which questions" className="-mx-4 mt-3 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
          {FILTERS.map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={filter === key}
              onClick={() => setFilter(key)}
              className={`min-h-11 shrink-0 rounded-full px-4 text-sm font-medium ${filter === key ? "bg-white text-black" : "border border-white/25 text-neutral-200"}`}
            >
              {FILTER_LABELS[key]} {counts[key]}
            </button>
          ))}
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4" style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 2rem)" }}>
        {adding ? (
          <form className="mb-5 space-y-3 rounded-xl border border-white/20 p-4" onSubmit={(event) => { event.preventDefault(); void add(); }}>
            <label htmlFor="manager-add" className="block text-sm text-neutral-300">New questions, one per line</label>
            <textarea
              id="manager-add"
              value={text}
              onChange={(event) => setText(event.target.value)}
              rows={4}
              autoFocus
              placeholder={"Should I text my ex back?\nShould I quit my job to sell hot sauce?"}
              className="w-full rounded-lg border border-white/30 bg-black px-3 py-2 text-base text-white placeholder:text-neutral-500"
            />
            <label htmlFor="manager-add-name" className="block text-sm text-neutral-300">Name on screen (optional)</label>
            <input
              id="manager-add-name"
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={NAME_MAX}
              placeholder="Leave blank for anonymous"
              className="min-h-11 w-full rounded-lg border border-white/30 bg-black px-3 py-2 text-base text-white placeholder:text-neutral-500"
            />
            {lineup.performers.length ? (
              <>
                <label htmlFor="manager-add-to" className="block text-sm text-neutral-300">Put them in a comic&rsquo;s set</label>
                <select
                  id="manager-add-to"
                  value={target}
                  onChange={(event) => setTarget(event.target.value)}
                  className="min-h-11 w-full rounded-lg border border-white/30 bg-black px-3 py-2 text-base text-white"
                >
                  <option value="">No, just the waiting list</option>
                  {lineup.performers.map((performer) => (
                    <option key={performer.id} value={performer.id}>
                      {performerLabel(lineup, performer.id)} ({performer.slots.filter((slot, index) => !slot && index >= firstOpen(clock, performer.id)).length} empty)
                    </option>
                  ))}
                </select>
              </>
            ) : null}
            <button type="submit" disabled={busy || !text.trim()} className={`${TAP} w-full bg-white font-semibold text-black`}>Add</button>
            <p className="text-xs text-neutral-500">Up to {PRELOAD_MAX} at a time. They show as Pre-loaded.</p>
          </form>
        ) : null}

        {listed.length === 0 ? (
          <div className="py-10 text-center text-neutral-400">
            <p>{search.trim() ? `Nothing matches “${search.trim()}”.` : filter === "all" ? "No questions yet. Tap ＋ Add, or wait for the QR." : `Nothing ${FILTER_LABELS[filter].toLowerCase()}.`}</p>
            {archivedToo ? (
              <button type="button" onClick={() => setFilter("archived")} className={`${TAP} mt-4 border border-white/30 text-white`}>
                {search.trim() ? `Show ${archivedToo} archived ${archivedToo === 1 ? "match" : "matches"}` : `Show the archive (${archivedToo})`}
              </button>
            ) : null}
          </div>
        ) : (
          <ul className="space-y-3">
            {listed.map((row) => {
              const { question, place } = row;
              const expanded = open === question.id;
              const edited = isEdited(question);
              const live = place.at === "screen";
              return (
                <li key={question.id} className={`rounded-xl border ${live ? "border-white bg-white/10" : place.at === "archived" ? "border-white/10 opacity-80" : "border-white/15"}`}>
                  <button
                    type="button"
                    onClick={() => { setOpen(expanded ? null : question.id); setEditing(null); }}
                    aria-expanded={expanded}
                    className="block w-full px-4 py-3 text-left"
                  >
                    <span className="flex flex-wrap gap-1.5 text-[11px] font-semibold uppercase tracking-wider">
                      <span className={`rounded-full px-2 py-0.5 ${place.at === "set" ? "bg-[#ff2e4d] text-white" : live ? "bg-white text-black" : place.at === "waiting" ? "bg-emerald-400 text-black" : "bg-white/15 text-neutral-200"}`}>{placeLabel(place)}</span>
                      <span className={`rounded-full px-2 py-0.5 ${question.source === "host" ? "bg-sky-300 text-black" : "bg-white/10 text-neutral-300"}`}>{sourceLabel(question)}</span>
                      {edited ? <span className="rounded-full bg-amber-300 px-2 py-0.5 text-black">Edited</span> : null}
                    </span>
                    <span className="mt-2 block whitespace-pre-wrap break-words text-lg leading-snug">{question.decision}</span>
                    <span className="mt-1 block text-sm text-neutral-400">{question.name || "Anonymous"}{question.createdAt ? ` · ${timeOf(question.createdAt)}` : ""}</span>
                  </button>
                  {expanded ? (
                    <div className="border-t border-white/10 px-4 pb-4 pt-3">
                      {editing === question.id ? (
                        <QuestionEditor question={question} live={live} busy={busy} save={(change) => editQuestion(question.id, change)} close={() => setEditing(null)} />
                      ) : (
                        <>
                          {edited ? (
                            <p className="mb-3 whitespace-pre-wrap break-words text-xs text-neutral-500">They sent: &ldquo;{originalOf(question).decision}&rdquo;</p>
                          ) : null}
                          <div className="grid grid-cols-2 gap-2">
                            <button type="button" onClick={() => setEditing(question.id)} disabled={busy} className={`${TAP} border border-sky-300/70 text-sky-200`}>✏️ Edit</button>
                            {place.at === "archived" ? (
                              <button type="button" onClick={() => void restore(question.id)} disabled={busy} className={`${TAP} border border-white/30`}>↩︎ Restore</button>
                            ) : lineup.performers.length ? (
                              <button type="button" onClick={() => setPicking(row)} disabled={busy} className={`${TAP} border border-[#ff2e4d]/80 text-[#ff8a9c]`}>{place.at === "set" ? "↔︎ Move" : "🎤 Add to comic"}</button>
                            ) : null}
                            {place.at === "set" && place.slot >= firstOpen(clock, place.performerId) ? (
                              <button type="button" onClick={() => void takeOut(row)} disabled={busy} className={`${TAP} border border-white/30`}>Out of set</button>
                            ) : null}
                            {place.at === "waiting" ? (
                              <button type="button" onClick={() => void show(question.id)} disabled={busy || running} className={`${TAP} bg-white font-semibold text-black`}>Show on screen</button>
                            ) : null}
                            {place.at === "shown" ? (
                              <button type="button" onClick={() => void putBack(question.id)} disabled={busy} className={`${TAP} border border-white/30`}>Put it back</button>
                            ) : null}
                            <button type="button" onClick={() => void remove(question)} disabled={busy} className={`${TAP} border border-red-500/60 text-red-200`}>🗑 Delete</button>
                          </div>
                          {place.at === "waiting" && running ? <p className="mt-2 text-xs text-neutral-500">A set is running and owns the screen. Stop it in Sets to show one by hand.</p> : null}
                        </>
                      )}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {pickedRow ? (
        <ComicPicker row={pickedRow} lineup={lineup} clock={clock} busy={busy} pick={(performer, slot) => void assign(pickedRow, performer, slot)} close={() => setPicking(null)} />
      ) : null}
    </div>
  );
}

/**
 * A sheet from the bottom of the screen: every comic's card and its slots.
 * Tap an empty slot to put the question there, or a filled one to swap
 * (the question in it goes back to waiting, or trades places with a moved one).
 */
function ComicPicker({ row, lineup, clock, busy, pick, close }: {
  row: BoardRow;
  lineup: Lineup;
  clock: Clock;
  busy: boolean;
  pick: (performer: string, slot: number) => void;
  close: () => void;
}) {
  const here = row.place.at === "set" ? row.place : null;
  return (
    <div className="fixed inset-0 z-[70] flex flex-col justify-end bg-black/70" onClick={close}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Pick a comic and a slot"
        onClick={(event) => event.stopPropagation()}
        className="max-h-[85svh] overflow-y-auto overscroll-contain rounded-t-2xl border-t border-white/20 bg-neutral-900 px-4 pt-3"
        style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 1rem)" }}
      >
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-white/30" aria-hidden="true" />
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs uppercase tracking-widest text-neutral-400">{here ? "Move to" : "Add to a comic"}</p>
            <p className="mt-1 line-clamp-2 break-words text-sm text-neutral-200">{row.question.decision}</p>
          </div>
          <button type="button" onClick={close} className={`${TAP} shrink-0 border border-white/30`}>Cancel</button>
        </div>
        <div className="mt-4 space-y-4">
          {lineup.performers.map((performer) => {
            const from = firstOpen(clock, performer.id);
            const ran = Boolean(performer.startedAt) && !(clock.running && clock.performerId === performer.id);
            return (
              <section key={performer.id} aria-label={performerLabel(lineup, performer.id)}>
                <p className="mb-2 font-semibold">
                  {performerLabel(lineup, performer.id)}
                  {clock.running && clock.performerId === performer.id ? <span className="ml-2 text-xs font-normal text-[#ff8a9c]">on stage</span> : ran ? <span className="ml-2 text-xs font-normal text-neutral-500">set has run</span> : null}
                </p>
                <div className="space-y-2">
                  {performer.slots.map((slot, index) => {
                    const isHere = here?.performerId === performer.id && here.slot === index;
                    const passed = index < from;
                    return (
                      <button
                        key={index}
                        type="button"
                        disabled={busy || passed || isHere}
                        onClick={() => pick(performer.id, index)}
                        className={`flex min-h-12 w-full items-center gap-3 rounded-lg border px-3 py-2 text-left disabled:opacity-40 ${slot ? "border-white/20" : "border-dashed border-emerald-400/60"}`}
                      >
                        <span className="w-8 shrink-0 text-sm text-neutral-400">Q{index + 1}</span>
                        <span className="min-w-0 flex-1 truncate text-base">
                          {isHere ? "Here now" : passed ? "Already up" : slot ? slot.question : <span className="text-emerald-300">Empty, tap to put it here</span>}
                        </span>
                        {slot && !isHere && !passed ? <span className="shrink-0 text-xs text-neutral-500">{here ? "Swap" : "Replace"}</span> : null}
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function timeOf(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}
