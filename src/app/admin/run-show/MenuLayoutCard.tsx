"use client";

import { useCallback, useEffect, useLayoutEffect, useImperativeHandle, useMemo, useRef, useState, type Ref, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import DrinkMenu from "@/components/DrinkMenu";
import { DEFAULT_MARQUEE, customLookOf, customSettingsOf, marqueeSpeedOf, readBartenderLook, type CustomMenuSettings, type MenuStyle, type MenuView } from "@/lib/drink-menu";
import type { MenuPage } from "@/lib/menu-rotation";
import BartenderField, { type BartenderChange } from "./BartenderField";
import MenuCountdownCard from "./MenuCountdownCard";
import type { MenuCountdown } from "@/lib/menu-countdown";
import { boardDrinks, type DrinkList } from "@/lib/drink-list";
import { MENU_HEIGHT, MENU_REGIONS, MENU_REGION_LABELS, MENU_SCREEN_PADDING, MENU_WIDTH, moveMenuBox, renderedMenuBox, resizeMenuBox, type MenuBox, type MenuLayout, type MenuRegion } from "@/lib/menu-layout";
import { adminQrPreviewSrc, boardQr } from "@/lib/screen-qr";
import { previewQr, standardMenuWords, type ScreenSettings } from "@/lib/screen-settings";
import { savePhase, type SavePhase } from "@/lib/save-state";
import { SaveBadge, SaveButton, useSaveTracker } from "./SaveBadge";
import styles from "./MenuLayoutCard.module.css";

export type MenuEditorPreview = {
  custom?: CustomMenuSettings;
  drinks?: DrinkList | null;
  page?: MenuPage | null;
  marquee?: string | null;
};
export type MenuLayoutHandle = { open: (mode?: MenuStyle, preview?: MenuEditorPreview) => void };

type Props = {
  editorRef?: Ref<MenuLayoutHandle>;
  saveBartender: (change: BartenderChange) => Promise<boolean>;
  countdown: MenuCountdown;
  saveCountdown: (countdown: MenuCountdown) => Promise<boolean>;
  saved: MenuLayout | null;
  view: MenuView;
  screen: ScreenSettings;
  drinks: DrinkList | null;
  pageLive: boolean;
  busy: boolean;
  save: (layout: MenuLayout | null) => Promise<boolean>;
  onPhase?: (phase: SavePhase) => void;
};

type Corner = "nw" | "ne" | "sw" | "se";
const CORNERS: readonly Corner[] = ["nw", "ne", "sw", "se"];
const CORNER_WORDS = { nw: "top left", ne: "top right", sw: "bottom left", se: "bottom right" };
const BUTTON = "min-h-11 rounded-md border border-white/25 px-3 py-2 text-sm disabled:opacity-40";
const hiddenReason: Record<MenuRegion, string> = {
  brand: "Add a heading in Daytime menu.",
  qr: "Enable a QR in Show QR or Daytime menu.",
  drinks: "Add drinks in Drink list.",
  bartender: "Add a name in Bartender.",
  note: "Add a service note in Daytime menu.",
  marquee: "Enable the marquee and add its text.",
  countdown: "Enable Showtime countdown and set a show date and time.",
};

/** Compare partial layouts in board order, regardless of the order they were edited. */
function layoutKey(layout: MenuLayout | null | undefined): string {
  return JSON.stringify(MENU_REGIONS.map((region) => layout?.[region] ?? null));
}

/** The host edits the exact TV component; only its outlines and handles belong to the editor. */
export default function MenuLayoutCard({ saved, view, screen, drinks, pageLive, busy, save, saveBartender, countdown, saveCountdown, editorRef, onPhase }: Props) {
  // Undefined follows the server; null is an explicit, unsaved reset to automatic placement.
  const [draft, setDraft] = useState<MenuLayout | null | undefined>(undefined);
  const [previewMode, setPreviewMode] = useState<MenuStyle | null>(null);
  const mode = previewMode ?? view.menuStyle;
  const [snapshot, setSnapshot] = useState<MenuEditorPreview | null>(null);
  const [bartenderDraft, setBartenderDraft] = useState<BartenderChange>({});
  const [bartenderPhase, setBartenderPhase] = useState<SavePhase>("saved");
  const [countdownDraft, setCountdownDraft] = useState<MenuCountdown | null>(null);
  const [countdownPhase, setCountdownPhase] = useState<SavePhase>("saved");
  const [selected, setSelected] = useState<MenuRegion | null>(null);
  const [natural, setNatural] = useState<MenuLayout>({});
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const { memo, fresh, track } = useSaveTracker();
  const value = draft === undefined ? saved : draft;
  const dirty = layoutKey(value) !== layoutKey(saved);
  const previewDrinks = snapshot && "drinks" in snapshot ? snapshot.drinks ?? null : drinks;
  const shownDrinks = useMemo(() => boardDrinks(previewDrinks, view.menuSamePriceLine), [previewDrinks, view.menuSamePriceLine]);
  const savedSettings = customSettingsOf(view);
  const previewSettings = { ...(snapshot?.custom ?? savedSettings), ...bartenderDraft };
  const custom = customLookOf(previewSettings, adminQrPreviewSrc);
  const standardBartender = readBartenderLook({ name: previewSettings.bartender, font: previewSettings.bartenderFont, color: previewSettings.bartenderColor || previewSettings.color, label: previewSettings.bartenderLabel });
  const marquee = snapshot && "marquee" in snapshot ? snapshot.marquee : view.marqueeOn ? mode === "custom" ? view.marqueeCustom || null : view.marquee || DEFAULT_MARQUEE : null;
  const selectedBox = selected && natural[selected] ? renderedMenuBox(natural[selected]!, value?.[selected]) : undefined;
  const selectedNatural = selected ? natural[selected] : undefined;
  const layoutPhase = savePhase(dirty, memo);
  const phase = (["failed", "saving", "unsaved"] as const).find((entry) => entry === layoutPhase || entry === bartenderPhase || entry === countdownPhase) ?? "saved";
  const report = useRef(onPhase);
  useEffect(() => { report.current = onPhase; });
  useEffect(() => { report.current?.(phase); }, [phase]);

  useImperativeHandle(editorRef, () => ({ open: (nextMode, nextPreview) => {
    setPreviewMode(nextMode ?? null);
    setSnapshot(nextPreview ?? null);
    setNatural({});
    setSelected("bartender");
    setExpanded(true);
  } }), []);

  const previewBartender = useCallback((change: BartenderChange) => {
    setBartenderDraft((current) => JSON.stringify(current) === JSON.stringify(change) ? current : change);
  }, []);
  const previewCountdown = useCallback((value: MenuCountdown) => {
    setCountdownDraft((current) => current?.on === value.on && current?.startsAt === value.startsAt ? current : value);
  }, []);
  const savePreviewBartender = async (change: BartenderChange) => {
    if (!await saveBartender(change)) return false;
    setSnapshot((current) => current?.custom ? { ...current, custom: { ...current.custom, ...change } } : current);
    return true;
  };

  // Native dialog traps focus, supports Escape, and keeps the page behind the editor inert.
  useEffect(() => {
    if (!expanded) return;
    const node = dialog.current;
    const previous = document.activeElement;
    node?.showModal();
    return () => {
      node?.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [expanded]);

  const measure = useCallback((boxes: MenuLayout) => {
    setNatural((current) => layoutKey(current) === layoutKey(boxes) ? current : boxes);
  }, []);

  const place = (region: MenuRegion, box: MenuBox) => {
    setDraft((current) => ({ ...(current === undefined ? saved : current), [region]: box }));
  };

  const submit = async () => {
    if (!dirty || busy) return;
    const sent = draft;
    if (await track(() => save(value))) {
      // Keep anything moved after this save began, including a fresh reset.
      setDraft((current) => current === sent ? undefined : current);
    }
  };

  const resetSelected = () => {
    if (!selected) return;
    setDraft((current) => {
      const next = { ...(current === undefined ? saved : current) };
      delete next[selected];
      return Object.keys(next).length ? next : null;
    });
  };

  const changeMode = (next: MenuStyle) => {
    if (next === mode) return;
    setPreviewMode(next);
    setSnapshot((current) => current ? { ...( "drinks" in current ? { drinks: current.drinks } : {}) } : null);
    setNatural({});
    setSelected(null);
  };

  const moveFromList = (event: KeyboardEvent<HTMLButtonElement>, region: MenuRegion) => {
    const box = natural[region] && renderedMenuBox(natural[region]!, value?.[region]);
    if (!box || busy) return;
    const step = event.shiftKey ? 20 : 2;
    const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
    const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
    if (!dx && !dy) return;
    event.preventDefault();
    setSelected(region);
    place(region, moveMenuBox(box, dx, dy));
  };

  const nudgeSize = (direction: -1 | 1) => {
    if (!selected || !selectedBox) return;
    place(selected, resizeMenuBox(selectedBox, "se", selectedBox.width * 0.05 * direction, selectedBox.height * 0.05 * direction));
  };

  const preview = (interactive = false) => (
    <DrinkMenu
      contained
      layout={value}
      countdown={countdownDraft ?? countdown}
      onLayoutMeasure={interactive ? measure : undefined}
      qr={pageLive ? boardQr(previewQr(screen), "menu") : null}
      words={standardMenuWords(screen)}
      custom={mode === "custom" ? custom : null}
      bartender={standardBartender}
      drinks={shownDrinks}
      page={snapshot?.page}
      marquee={marquee}
      marqueeSpeed={marqueeSpeedOf(view.marqueeSpeed)}
      marqueeColor={view.marqueeColor}
    />
  );

  const editor = (large: boolean) => (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1" role="group" aria-label="Preview menu">
          {(["standard", "custom"] as const).map((style) => (
            <button key={style} type="button" aria-pressed={mode === style} onClick={() => changeMode(style)} className={`${BUTTON} ${mode === style ? "border-amber-300 bg-amber-300/15 text-amber-100" : "text-neutral-300"}`}>
              {style === "standard" ? "Show night" : "Daytime"}
            </button>
          ))}
        </div>
        {large ? <button type="button" onClick={() => setExpanded(false)} className={BUTTON}>Done editing</button> : <button type="button" onClick={() => setExpanded(true)} className={BUTTON}>Open large editor ↗</button>}
      </div>
      <p className="text-xs text-neutral-400">Drag a block to move it; pull a corner to resize. Save layout applies this arrangement to both menus. Change the bartender’s name and color beside the preview.</p>
      {snapshot && ("custom" in snapshot || "drinks" in snapshot) ? <p className="text-xs text-amber-200">Text and drink changes from the menu card stay in preview until you save that card. Save layout changes placement only.</p> : null}
      <div className={large ? styles.workspace : "space-y-3"}>
        <LayoutCanvas natural={natural} layout={value} selected={selected} select={setSelected} place={place} busy={busy}>
          {preview(expanded)}
        </LayoutCanvas>
        <div className="min-w-0 space-y-3">
          <BartenderField
            idPrefix="menu-layout-bartender"
            name={snapshot?.custom?.bartender ?? savedSettings.bartender}
            label={snapshot?.custom?.bartenderLabel ?? savedSettings.bartenderLabel}
            font={previewSettings.bartenderFont}
            color={savedSettings.bartenderColor}
            previewColor={snapshot?.custom?.bartenderColor}
            fallbackColor={previewSettings.color}
            live={view.menu}
            busy={busy}
            save={savePreviewBartender}
            onPreview={previewBartender}
            onPhase={setBartenderPhase}
          />
          <MenuCountdownCard
            idPrefix="menu-layout-countdown"
            saved={countdown}
            live={view.menu}
            busy={busy}
            save={saveCountdown}
            onPreview={previewCountdown}
            onPhase={setCountdownPhase}
          />
          <fieldset>
            <legend className="mb-2 text-xs font-semibold uppercase tracking-wider text-neutral-400">Choose a block</legend>
            <div className="grid grid-cols-2 gap-1.5">
              {MENU_REGIONS.map((region) => (
                <button key={region} type="button" disabled={!natural[region]} aria-pressed={selected === region} title={!natural[region] ? hiddenReason[region] : undefined} onClick={() => setSelected(region)} onKeyDown={(event) => moveFromList(event, region)} className={`${BUTTON} text-left text-xs ${selected === region ? "border-sky-300 bg-sky-300/15 text-sky-100" : "text-neutral-200"}`}>
                  {MENU_REGION_LABELS[region]}{!natural[region] ? <span className="block text-[10px] text-neutral-500">Not shown</span> : null}
                </button>
              ))}
            </div>
          </fieldset>
          {selected && selectedBox ? (
            <div className="space-y-2 rounded-lg border border-sky-300/30 bg-sky-300/5 p-3">
              <p className="text-sm font-semibold text-sky-100">{MENU_REGION_LABELS[selected]}</p>
              <p className="text-xs text-neutral-400">Arrow keys move the selected block. Hold Shift for larger steps. Size keeps its proportions.</p>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" disabled={busy} onClick={() => nudgeSize(-1)} className={BUTTON} aria-label={`Make ${MENU_REGION_LABELS[selected]} smaller`}>− Size</button>
                <button type="button" disabled={busy} onClick={() => nudgeSize(1)} className={BUTTON} aria-label={`Make ${MENU_REGION_LABELS[selected]} bigger`}>+ Size</button>
                {selectedNatural ? <span className="text-xs tabular-nums text-neutral-300">{Math.round(Math.min(selectedBox.width / selectedNatural.width, selectedBox.height / selectedNatural.height) * 100)}%</span> : null}
              </div>
              <button type="button" disabled={busy || !value?.[selected]} onClick={resetSelected} className="min-h-11 text-xs text-neutral-300 underline disabled:opacity-40">Automatic placement for this block</button>
              <button type="button" onClick={() => setSelected(null)} className="ml-3 min-h-11 text-xs text-neutral-300 underline">Clear selection</button>
            </div>
          ) : <p className="text-xs text-neutral-400">Choose a visible block above or in the preview. The list also lets you reach overlapping blocks.</p>}
          {MENU_REGIONS.some((region) => !natural[region]) ? <p className="text-xs text-neutral-500">Hidden blocks stay off. Enable a QR in Show QR or Daytime menu, add a Bartender, or add a note or marquee in its card, or enable Showtime countdown here.</p> : null}
        </div>
      </div>
      <div className="sticky bottom-0 z-20 flex flex-wrap items-center gap-2 border-t border-white/10 bg-neutral-900/95 py-3 backdrop-blur">
        <SaveButton dirty={dirty} memo={memo} fresh={fresh} busy={busy} label="Save layout" onClick={() => void submit()} />
        <button type="button" disabled={busy || !dirty} onClick={() => setDraft(undefined)} className={BUTTON}>Discard changes</button>
        <button type="button" disabled={busy || value === null} onClick={() => setDraft(null)} className={BUTTON}>Reset layout</button>
        <span className="text-xs text-neutral-400">{dirty ? "Preview has unsaved changes." : "Layout saved."}</span>
      </div>
    </div>
  );

  return (
    <>
      <details id="menu-layout-card" className="mt-4 rounded-lg border border-sky-300/40 p-4" onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary className="-my-3 cursor-pointer py-3 text-sm sm:my-0 sm:py-0">↔ Arrange the menu<SaveBadge dirty={dirty || bartenderPhase === "unsaved" || bartenderPhase === "failed" || countdownPhase === "unsaved" || countdownPhase === "failed"} memo={memo} fresh={fresh} /></summary>
        <div className="mt-3">
          <p className="mb-3 text-sm text-neutral-400">Click the preview to open the large editor. Drag and resize the menu there, or change the bartender’s name and color.</p>
          {open ? <div className={styles.canvas}>
            <div className={styles.menu} aria-hidden="true">{preview()}</div>
            <button type="button" className={styles.enlarge} onClick={() => setExpanded(true)} aria-label="Open large menu editor">
              <span>Click to enlarge and edit ↗</span>
            </button>
          </div> : null}
        </div>
      </details>
      <dialog ref={dialog} className={styles.dialog} aria-labelledby="menu-layout-title" onCancel={(event) => { event.preventDefault(); setExpanded(false); }} onClose={() => setExpanded(false)}>
        <h2 id="menu-layout-title" className="mb-3 text-lg font-semibold">Arrange the menu</h2>
        {editor(true)}
      </dialog>
    </>
  );
}

type PointerDrag = { pointer: number; region: MenuRegion; corner?: Corner; x: number; y: number; box: MenuBox };

function LayoutCanvas({ natural, layout, selected, select, place, busy, children }: {
  natural: MenuLayout;
  layout: MenuLayout | null;
  selected: MenuRegion | null;
  select: (region: MenuRegion | null) => void;
  place: (region: MenuRegion, box: MenuBox) => void;
  busy: boolean;
  children: ReactNode;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<PointerDrag | null>(null);
  const cancelledClick = useRef(false);
  const [board, setBoard] = useState({ left: 0, top: 0, scale: 0 });

  useLayoutEffect(() => {
    const node = frame.current;
    if (!node) return;
    const fit = () => {
      const scale = Math.min(node.clientWidth / (MENU_WIDTH + 2 * MENU_SCREEN_PADDING), node.clientHeight / (MENU_HEIGHT + 2 * MENU_SCREEN_PADDING));
      setBoard({ left: (node.clientWidth - MENU_WIDTH * scale) / 2, top: (node.clientHeight - MENU_HEIGHT * scale) / 2, scale });
    };
    const observer = new ResizeObserver(fit);
    observer.observe(node);
    fit();
    return () => observer.disconnect();
  }, []);

  const start = (event: PointerEvent<HTMLButtonElement>, region: MenuRegion, box: MenuBox, corner?: Corner) => {
    if (busy || !board.scale || (event.pointerType === "mouse" && event.button !== 0)) return;
    event.preventDefault();
    cancelledClick.current = false;
    select(region);
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointer: event.pointerId, region, corner, x: event.clientX, y: event.clientY, box };
  };

  const move = (event: PointerEvent<HTMLButtonElement>) => {
    const current = drag.current;
    if (!current || current.pointer !== event.pointerId || busy || !board.scale) return;
    const dx = (event.clientX - current.x) / board.scale;
    const dy = (event.clientY - current.y) / board.scale;
    if (Math.abs(dx) + Math.abs(dy) < 1) return;
    place(current.region, current.corner ? resizeMenuBox(current.box, current.corner, dx, dy) : moveMenuBox(current.box, dx, dy));
  };

  const stop = (event: PointerEvent<HTMLButtonElement>) => {
    if (drag.current?.pointer !== event.pointerId) return;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const key = (event: KeyboardEvent<HTMLButtonElement>, region: MenuRegion, box: MenuBox, corner?: Corner) => {
    if (busy) return;
    const step = event.shiftKey ? 20 : 2;
    const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
    const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
    if (dx || dy) {
      event.preventDefault();
      select(region);
      place(region, corner ? resizeMenuBox(box, corner, dx, dy) : moveMenuBox(box, dx, dy));
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      const active = drag.current;
      drag.current = null;
      cancelledClick.current = Boolean(active);
      if (active && event.currentTarget.hasPointerCapture(active.pointer)) event.currentTarget.releasePointerCapture(active.pointer);
      select(null);
    }
  };

  const pointerEvents = { onPointerMove: move, onPointerUp: stop, onPointerCancel: stop, onLostPointerCapture: () => { drag.current = null; } };
  return (
    <div ref={frame} className={styles.canvas} aria-label="Menu layout preview">
      <div aria-hidden="true" className={styles.menu}>{children}</div>
      <div className={styles.board} style={{ left: board.left, top: board.top, width: MENU_WIDTH * board.scale, height: MENU_HEIGHT * board.scale }}>
        {MENU_REGIONS.map((region) => {
          if (!natural[region]) return null;
          const box = renderedMenuBox(natural[region]!, layout?.[region]);
          const picked = selected === region;
          const rect: CSSProperties = { left: box.x * board.scale, top: box.y * board.scale, width: box.width * board.scale, height: box.height * board.scale, zIndex: picked ? 10 : 1 };
          return (
            <div key={region} className={styles.region} style={rect}>
              <button type="button" className={`${styles.move} ${picked ? styles.selected : ""}`} disabled={busy} aria-label={`Move ${MENU_REGION_LABELS[region]}`} aria-pressed={picked} onClick={(event) => { if (cancelledClick.current && event.detail) { cancelledClick.current = false; return; } select(region); }} onFocus={() => select(region)} onPointerDown={(event) => start(event, region, box)} onKeyDown={(event) => key(event, region, box)} {...pointerEvents}>
                {picked ? <span className={styles.label}>{MENU_REGION_LABELS[region]}</span> : null}
              </button>
              {picked ? CORNERS.map((corner) => (
                <button key={corner} type="button" disabled={busy} className={`${styles.handle} ${styles[corner]}`} aria-label={`Resize ${MENU_REGION_LABELS[region]} from ${CORNER_WORDS[corner]}`} onPointerDown={(event) => start(event, region, box, corner)} onKeyDown={(event) => key(event, region, box, corner)} {...pointerEvents} />
              )) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
