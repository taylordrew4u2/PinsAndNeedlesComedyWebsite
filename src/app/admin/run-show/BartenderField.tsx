"use client";

import { useEffect, useRef, useState } from "react";
import { SCRIPT_FONT_FAMILY } from "@/components/menu-font-faces";
import { BARTENDER_MAX, DEFAULT_MENU_COLOR, MENU_COLORS, MENU_WORDING, cleanBartender, cleanColor, wordingToSave, type CustomMenuSettings } from "@/lib/drink-menu";
import { DEFAULT_SCRIPT_FONT, isScriptFont } from "@/lib/menu-fonts";
import { savePhase, type SavePhase } from "@/lib/save-state";
import { SaveBadge, SaveButton, useSaveTracker } from "./SaveBadge";

/** Taller on a phone, so every tap here is an easy 44px; back to its own size from a tablet up. */
const TAP = "min-h-11 sm:min-h-0";

/** Only the bartender fields the host changed. */
export type BartenderChange = Partial<Pick<CustomMenuSettings, "bartender" | "bartenderLabel" | "bartenderColor">>;

/**
 * Tonight's bartender on both menus: the name and its color stay visible,
 * with the words over it one tap away. Reused beside the large menu preview.
 * Saving changes only the bartender fields the host explicitly edited.
 */
export default function BartenderField({ name, label = "", font, color = "", fallbackColor = DEFAULT_MENU_COLOR, previewColor, live, busy, save, onPhase, onPreview, idPrefix = "bartender" }: {
  /** Tonight's bartender as saved; "" for none. */
  name: string;
  /** The words over the name as saved; "" for the default, "Your bartender tonight". */
  label?: string;
  /** The name's script font as saved ("" for the default), so the box shows it the way the room will. */
  font: string;
  /** The separate saved color; "" follows the menu color. */
  color?: string;
  /** The menu colour followed when the name has no separate colour. */
  fallbackColor?: string;
  /** A clicked menu card may preview a color it has not saved yet. */
  previewColor?: string;
  /** Either menu is on the live screen now, so a save shows at once. */
  live: boolean;
  busy: boolean;
  /** Only what changed. True once saved. */
  save: (change: BartenderChange) => Promise<boolean>;
  /** Hears where the box's saving stands, for a sign at the top of the page. */
  onPhase?: (phase: SavePhase) => void;
  /** Preview only; saving still sends only the fields the host changed. */
  onPreview?: (change: BartenderChange) => void;
  /** Distinct IDs when the same controls appear in the larger editor. */
  idPrefix?: string;
}) {
  // What the host has typed; null shows what is saved.
  const [draftName, setDraftName] = useState<string | null>(null);
  const [draftLabel, setDraftLabel] = useState<string | null>(null);
  const [draftColor, setDraftColor] = useState<string | null>(null);
  // The words over the name are rarely changed, so they wait behind a tap unless the host has their own.
  const [labelOpen, setLabelOpen] = useState(false);
  const { memo, fresh, track } = useSaveTracker();

  const typedName = draftName ?? name;
  const typedLabel = draftLabel ?? label;
  const typedColor = draftColor ?? previewColor ?? color;
  const nextColor = cleanColor(typedColor);
  const invalidColor = Boolean(typedColor.trim() && !nextColor);
  // Cleaned the way the server keeps them, so a stray space or the default typed out is no change.
  const nextName = cleanBartender(typedName);
  const nextLabel = wordingToSave("bartenderLabel", typedLabel);
  const change: BartenderChange = {
    ...(nextName === name ? {} : { bartender: nextName }),
    // Drawn in capitals, so a change of capitals alone is no change.
    ...(nextLabel.toUpperCase() === label.toUpperCase() ? {} : { bartenderLabel: nextLabel }),
    ...(draftColor === null || invalidColor || nextColor === cleanColor(color) ? {} : { bartenderColor: nextColor }),
  };
  const dirty = invalidColor || Object.keys(change).length > 0;
  const preview = useRef(onPreview);
  useEffect(() => { preview.current = onPreview; });
  const changeKey = JSON.stringify({ ...change, ...(draftColor !== null && !invalidColor ? { bartenderColor: nextColor } : {}) });
  useEffect(() => { preview.current?.(JSON.parse(changeKey) as BartenderChange); }, [changeKey]);

  // Where saving stands, told to the page only when it changes.
  const phase = savePhase(dirty, memo);
  const report = useRef(onPhase);
  useEffect(() => { report.current = onPhase; });
  useEffect(() => { report.current?.(phase); }, [phase]);

  const submit = async () => {
    if (!dirty || invalidColor || busy) return;
    const sentName = draftName;
    const sentLabel = draftLabel;
    const sentColor = draftColor;
    // Only what was sent is cleared: anything typed while it saves stays in its box, ready for the next Save.
    if (await track(() => save(change))) {
      setDraftName((current) => (current === sentName ? null : current));
      setDraftLabel((current) => (current === sentLabel ? null : current));
      setDraftColor((current) => (current === sentColor ? null : current));
    }
  };

  const shownFont = isScriptFont(font) ? font : DEFAULT_SCRIPT_FONT;
  const shownColor = nextColor || cleanColor(fallbackColor) || DEFAULT_MENU_COLOR;
  const showLabelBox = labelOpen || Boolean(label) || draftLabel !== null;
  // Opened with a tap: the cursor goes straight into the box that just appeared.
  const labelInput = useRef<HTMLInputElement>(null);
  useEffect(() => { if (labelOpen) labelInput.current?.focus(); }, [labelOpen]);

  return (
    <form
      id={`${idPrefix}-field`}
      className="mt-4 rounded-lg border-2 border-amber-300/60 bg-amber-300/5 p-4"
      onSubmit={(event) => { event.preventDefault(); void submit(); }}
    >
      <div className="flex flex-wrap items-center gap-y-1">
        <label htmlFor={`${idPrefix}-name`} className="text-base font-semibold">🍹 Tonight&rsquo;s bartender</label>
        <SaveBadge dirty={dirty} memo={memo} fresh={fresh} />
      </div>
      <div className="mt-2 flex flex-wrap items-stretch gap-2">
        <input
          id={`${idPrefix}-name`}
          type="text"
          value={typedName}
          onChange={(event) => setDraftName(event.target.value)}
          maxLength={BARTENDER_MAX}
          placeholder="Who’s behind the bar?"
          autoComplete="off"
          aria-describedby={`${idPrefix}-name-hint`}
          className={`${TAP} min-w-0 flex-1 basis-48 rounded-md border border-white/30 bg-black px-3 py-1.5 text-white placeholder:text-neutral-500`}
          // The name as the room will see it: its script, its colour, big enough to read on a phone.
          style={{ fontFamily: SCRIPT_FONT_FAMILY[shownFont], fontSize: 24, lineHeight: 1.2, color: shownColor }}
        />
        <div className="flex gap-2 [&>button]:min-h-11 sm:[&>button]:min-h-0">
          <SaveButton type="submit" label="Save bartender" dirty={dirty} memo={memo} fresh={fresh} busy={busy} blocked={invalidColor} />
          {draftName !== null || draftLabel !== null || draftColor !== null ? (
            <button type="button" onClick={() => { setDraftName(null); setDraftLabel(null); setDraftColor(null); }} disabled={busy} className="rounded-md border border-white/30 px-3 py-2 text-sm disabled:opacity-40">Undo</button>
          ) : null}
        </div>
      </div>
      <p id={`${idPrefix}-name-hint`} className="mt-1.5 text-xs text-neutral-400">
        Shows on both menus, the show-night one and the 🌞 daytime one, under the drinks.{" "}
        {nextName ? `${typedName.length}/${BARTENDER_MAX}.` : "Empty means no bartender on the menu."}
        {live ? " That menu is on screen now, so Save shows it at once." : ""}
      </p>

      <fieldset className="mt-3 space-y-2">
        <legend className="text-sm font-semibold">Bartender name color</legend>
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={`${idPrefix}-color`} className="sr-only">Choose bartender name color</label>
          <input id={`${idPrefix}-color`} type="color" value={shownColor} onChange={(event) => setDraftColor(event.target.value)} className="h-11 w-14 cursor-pointer rounded border border-white/30 bg-black p-1" />
          <label htmlFor={`${idPrefix}-color-hex`} className="sr-only">Bartender name color hex</label>
          <input id={`${idPrefix}-color-hex`} type="text" value={typedColor} onChange={(event) => setDraftColor(event.target.value)} maxLength={7} placeholder={shownColor} autoComplete="off" spellCheck={false} aria-invalid={invalidColor || undefined} aria-describedby={`${idPrefix}-color-hint`} className="min-h-11 min-w-0 flex-1 basis-24 rounded-md border border-white/30 bg-black px-2 py-1.5 font-mono text-sm text-white" />
        </div>
        <div role="group" aria-label="Bartender name color presets" className="flex flex-wrap gap-1.5">
          {MENU_COLORS.map((pick, index) => <button key={pick} type="button" aria-label={`${["Red", "Gold", "Cyan", "Green", "Pink", "White"][index]} bartender name`} aria-pressed={nextColor === pick} onClick={() => setDraftColor(pick)} className="h-11 w-11 rounded border-2 aria-pressed:border-white aria-pressed:ring-2 aria-pressed:ring-white/50" style={{ background: pick, borderColor: nextColor === pick ? "white" : "#ffffff40" }} />)}
          <button type="button" aria-pressed={!nextColor && !invalidColor} onClick={() => setDraftColor("")} className="min-h-11 rounded-md border border-white/30 px-2 text-xs aria-pressed:bg-white/15">Follow menu color</button>
        </div>
        <p id={`${idPrefix}-color-hint`} className={`text-xs ${invalidColor ? "text-amber-200" : "text-neutral-400"}`}>
          {invalidColor ? "Enter a six-digit color such as #00CCFF, or use the color picker." : "Pick any color, type its hex code, or follow the menu color. Save applies it to both menus."}
        </p>
      </fieldset>

      {showLabelBox ? (
        <div className="mt-3">
          <label htmlFor={`${idPrefix}-label`} className="block text-xs text-neutral-400">
            {MENU_WORDING.bartenderLabel.label} (shows in capitals)
          </label>
          <input
            ref={labelInput}
            id={`${idPrefix}-label`}
            type="text"
            value={typedLabel}
            onChange={(event) => setDraftLabel(event.target.value)}
            maxLength={MENU_WORDING.bartenderLabel.max}
            placeholder={MENU_WORDING.bartenderLabel.fallback}
            aria-describedby={`${idPrefix}-label-hint`}
            className={`${TAP} mt-1 w-full rounded-md border border-white/30 bg-black px-3 py-2 text-base uppercase text-white placeholder:text-neutral-500 sm:text-sm`}
          />
          <p id={`${idPrefix}-label-hint`} className="mt-1 text-xs text-neutral-500">Empty uses &ldquo;{MENU_WORDING.bartenderLabel.fallback}&rdquo;.</p>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setLabelOpen(true)}
          aria-expanded={false}
          className={`${TAP} mt-2 rounded-md px-1 text-left text-xs text-neutral-400 underline underline-offset-2`}
        >
          Over the name it says &ldquo;{MENU_WORDING.bartenderLabel.fallback.toUpperCase()}&rdquo;. Change those words
        </button>
      )}
    </form>
  );
}
