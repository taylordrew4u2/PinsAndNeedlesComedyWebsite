"use client";

import { useEffect, useRef, useState } from "react";
import { menuCountdownAt, menuCountdownLocal, type MenuCountdown } from "@/lib/menu-countdown";
import { savePhase, type SavePhase } from "@/lib/save-state";
import { SaveBadge, SaveButton, useSaveTracker } from "./SaveBadge";

type Draft = { on?: boolean; date?: string; time?: string };

/** A fixed New York showtime: every screen counts toward the same instant. */
export default function MenuCountdownCard({ saved, live, busy, save, onPreview, onPhase, idPrefix = "menu-countdown" }: {
  saved: MenuCountdown;
  live: boolean;
  busy: boolean;
  save: (countdown: MenuCountdown) => Promise<boolean>;
  onPreview?: (countdown: MenuCountdown) => void;
  onPhase?: (phase: SavePhase) => void;
  idPrefix?: string;
}) {
  const [draft, setDraft] = useState<Draft>({});
  const { memo, fresh, track } = useSaveTracker();
  const local = menuCountdownLocal(saved.startsAt);
  const on = draft.on ?? saved.on;
  const date = draft.date ?? local.date;
  const time = draft.time ?? local.time;
  // Inputs show minute precision, but an untouched saved instant can include
  // seconds. Opening the card must not move the real showtime earlier.
  const editedTime = draft.date !== undefined || draft.time !== undefined;
  const at = editedTime ? menuCountdownAt(date, time) : saved.startsAt || null;
  const invalid = on && !at;
  // Turning it off never loses a saved time because a date is half typed.
  const next: MenuCountdown = { on, startsAt: at ?? (!date && !time ? "" : saved.startsAt) };
  const dirty = invalid || next.on !== saved.on || next.startsAt !== saved.startsAt;
  const phase = savePhase(dirty, memo);
  const report = useRef(onPhase);
  useEffect(() => { report.current = onPhase; });
  useEffect(() => { report.current?.(phase); }, [phase]);

  const preview = useRef(onPreview);
  useEffect(() => { preview.current = onPreview; });
  const previewKey = JSON.stringify({ ...next, on: on && Boolean(at) });
  useEffect(() => { preview.current?.(JSON.parse(previewKey) as MenuCountdown); }, [previewKey]);

  const submit = async () => {
    if (!dirty || invalid || busy) return;
    const sent = draft;
    if (await track(() => save(next))) {
      setDraft((current) => current === sent ? {} : current);
    }
  };

  return (
    <details id={`${idPrefix}-card`} className="mt-4 rounded-lg border border-sky-300/40 p-4">
      <summary className="-my-3 cursor-pointer py-3 text-sm font-semibold sm:my-0 sm:py-0">⏱ Showtime countdown<SaveBadge dirty={dirty} memo={memo} fresh={fresh} /></summary>
      <form noValidate className="mt-3 space-y-3" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input id={`${idPrefix}-on`} type="checkbox" checked={on} onChange={(event) => setDraft((current) => ({ ...current, on: event.target.checked }))} className="h-5 w-5 shrink-0 accent-sky-300" />
          Show countdown on every menu
        </label>
        <p id={`${idPrefix}-hint`} className="text-xs text-neutral-400">Set the showtime in New York / Eastern time. Hours, minutes and seconds stay fitted in the same footer on every menu and rotating section page. At 00:00:00 it says “It’s showtime”.</p>
        <div className="grid min-w-0 gap-3">
          <label className="min-w-0 text-xs text-neutral-300" htmlFor={`${idPrefix}-date`}>
            Show date (New York)
            <input id={`${idPrefix}-date`} type="date" value={date} required={on} onChange={(event) => setDraft((current) => ({ ...current, date: event.target.value }))} aria-describedby={`${idPrefix}-hint ${idPrefix}-problem`} aria-invalid={invalid || undefined} className="mt-1 block min-h-11 w-full min-w-0 rounded-md border border-white/30 bg-black px-2 py-2 text-base text-white [color-scheme:dark]" />
          </label>
          <label className="min-w-0 text-xs text-neutral-300" htmlFor={`${idPrefix}-time`}>
            Showtime (New York)
            <input id={`${idPrefix}-time`} type="time" step={60} value={time} required={on} onChange={(event) => setDraft((current) => ({ ...current, time: event.target.value }))} aria-describedby={`${idPrefix}-hint ${idPrefix}-problem`} aria-invalid={invalid || undefined} className="mt-1 block min-h-11 w-full min-w-0 rounded-md border border-white/30 bg-black px-2 py-2 text-base text-white [color-scheme:dark]" />
          </label>
        </div>
        <p id={`${idPrefix}-problem`} className={`text-xs ${invalid ? "text-amber-200" : "text-neutral-400"}`}>
          {invalid ? "Choose a valid show date and time before saving the countdown." : live ? "Save updates the live countdown in place. Its fixed footer position fits automatically with the rest of the menu." : "Save keeps this countdown ready for every menu. Its fixed footer position fits automatically with the rest of the page."}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <SaveButton type="submit" label="Save countdown" dirty={dirty} memo={memo} fresh={fresh} busy={busy} blocked={invalid} tone="sky" />
          {Object.keys(draft).length ? <button type="button" disabled={busy} onClick={() => setDraft({})} className="min-h-11 rounded-md border border-white/25 px-3 py-2 text-xs disabled:opacity-40">Discard countdown changes</button> : null}
        </div>
      </form>
    </details>
  );
}
