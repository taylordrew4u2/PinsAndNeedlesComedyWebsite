"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

/** The projector's own size. The mirror renders at this size and scales down, so it matches the real screen. */
const SCREEN_WIDTH = 1920;
const SCREEN_HEIGHT = 1080;

const SMALL = "(max-width: 1023px)";
function subscribeSmall(change: () => void): () => void {
  const query = window.matchMedia(SMALL);
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
}
/** A phone or small tablet; null while drawing on the server, where there is no screen to ask. */
const isSmall = (): boolean | null => window.matchMedia(SMALL).matches;

/**
 * A live copy of what the projector is showing.
 *
 * The real live page is loaded in a frame at projector size and shrunk to
 * fit, so the layout, the QR corner and the text fitting are exactly what
 * the room sees, not a phone-sized version of it. It polls the same public
 * endpoint the projector does (half as often, to spare GitHub reads), so it
 * changes within a few seconds of the projector.
 */
export default function LiveMirror({ onEditMenu, ready = true }: { onEditMenu?: (pageKey?: string | null) => void; ready?: boolean }) {
  const preview = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  // On a phone or small tablet the mirror waits for a tap: it is the whole projector page, at projector size,
  // running inside this one, and that is a lot to ask of a phone alongside the Control Center.
  const small = useSyncExternalStore(subscribeSmall, isSmall, () => null);
  const [tapped, setTapped] = useState(false);
  const show: boolean | null = small === null ? null : tapped || !small;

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

  const enlarge = () => {
    setTapped(true);
    if (onEditMenu) onEditMenu(preview.current?.querySelector("iframe")?.contentDocument?.querySelector("[data-menu-page]")?.getAttribute("data-menu-page"));
    else setExpanded(true);
  };
  const arrangeExpandedMenu = () => {
    if (!onEditMenu) return;
    // The enlarged copy turns its own pages. Arrange the page the host is
    // looking at here, rather than a different page in the small mirror.
    const pageKey = dialog.current?.querySelector("iframe")?.contentDocument?.querySelector("[data-menu-page]")?.getAttribute("data-menu-page");
    dialog.current?.close();
    setExpanded(false);
    // The action in this dialog disappears during the handoff. Keep the
    // persistent preview button as the editor's focus-return destination.
    preview.current?.querySelector("button")?.focus({ preventScroll: true });
    onEditMenu(pageKey);
  };
  const cue = onEditMenu ? "Enlarge and arrange menu" : "Enlarge live preview";

  return (
    <>
      <div ref={preview} className="relative aspect-video w-full overflow-hidden rounded-lg border border-white/20 bg-black">
        <MirrorFrame show={Boolean(show)} title="Live screen mirror" />
        <button type="button" aria-label={cue} disabled={!ready} onClick={enlarge} className="group absolute inset-0 z-10 cursor-zoom-in rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300 disabled:cursor-wait">
          {show === false ? (
            <span className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-center text-sm text-neutral-300">
              <span className="rounded-md border border-white/30 px-4 py-2 font-semibold text-white">{cue} ↗</span>
              <span className="px-4 text-xs text-neutral-500">Tap the preview to open it full size.</span>
            </span>
          ) : <span className="absolute bottom-2 right-2 rounded border border-white/25 bg-black/85 px-2.5 py-1.5 text-xs font-semibold text-white group-hover:border-sky-300 group-hover:text-sky-100">{ready ? `${cue} ↗` : "Loading preview…"}</span>}
        </button>
      </div>
      <dialog ref={dialog} aria-labelledby="large-live-preview-title" onClose={() => setExpanded(false)} className="m-auto max-h-[calc(100dvh-24px)] max-w-none overflow-auto rounded-xl border border-white/25 bg-neutral-950 p-4 text-white backdrop:bg-black/80" style={{ width: "min(1640px, calc(100vw - 24px), calc((100dvh - 120px) * 1.77778))" }}>
        {expanded ? <>
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 id="large-live-preview-title" className="text-base font-semibold">Live preview</h2>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {onEditMenu ? <button type="button" onClick={arrangeExpandedMenu} className="min-h-11 rounded-md border border-sky-300 bg-sky-300/15 px-3 py-2 text-sm font-semibold text-sky-100">Arrange this menu</button> : null}
              <button type="button" onClick={() => setExpanded(false)} className="min-h-11 rounded-md border border-white/25 px-3 py-2 text-sm">Close preview</button>
            </div>
          </div>
          <div className="relative aspect-video overflow-hidden rounded-md bg-black"><MirrorFrame show title="Enlarged live screen" /></div>
          <p className="mt-3 text-xs text-neutral-400">{onEditMenu ? "Choose Arrange this menu to move and resize the blocks in the menu shown here." : "The live screen, at projector size. When a drink menu is shown, you can arrange it here."}</p>
        </> : null}
      </dialog>
    </>
  );
}

/** Every size of preview uses a projector-sized page, scaled as one piece. */
function MirrorFrame({ show, title }: { show: boolean; title: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setScale(entry.contentRect.width / SCREEN_WIDTH));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return <div ref={box} className="absolute inset-0">
      {show ? <iframe
        src="/bad-decisions/live"
        title={title}
        aria-hidden="true"
        tabIndex={-1}
        style={{ width: SCREEN_WIDTH, height: SCREEN_HEIGHT, transform: `scale(${scale})`, transformOrigin: "top left", opacity: scale ? 1 : 0 }}
        className="pointer-events-none absolute left-0 top-0 border-0"
      /> : null}
    </div>;
}
