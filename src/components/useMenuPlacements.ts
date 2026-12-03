"use client";

import { useCallback, useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { MENU_REGIONS, MENU_WIDTH, renderedMenuBox, type MenuLayout, type MenuRegion } from "@/lib/menu-layout";

type MenuElement = HTMLElement | SVGSVGElement;
type MenuRefs = Record<MenuRegion, (node: MenuElement | null) => void>;

/** Place the real menu pieces; all previews and the TV use these same transforms. */
export function useMenuPlacements(
  board: RefObject<HTMLDivElement | null>,
  layout: MenuLayout | null | undefined,
  onMeasure: ((regions: MenuLayout) => void) | undefined,
  contentKey: string,
  scale: number,
) {
  const nodes = useRef<Partial<Record<MenuRegion, MenuElement>>>({});
  const report = useRef(onMeasure);
  const last = useRef("");
  const measureRef = useRef(() => {});
  const reset = useCallback(() => {
    for (const id of MENU_REGIONS) {
      const style = nodes.current[id]?.style;
      if (!style) continue;
      style.transform = "";
      style.transformOrigin = "";
      style.position = "";
      style.zIndex = "";
    }
  }, []);
  const bind = useMemo(() => Object.fromEntries(MENU_REGIONS.map((id) => [id, (node: MenuElement | null) => {
    if (node) nodes.current[id] = node;
    else delete nodes.current[id];
  }])) as MenuRefs, []);
  useLayoutEffect(() => { report.current = onMeasure; last.current = ""; }, [onMeasure]);
  const layoutKey = JSON.stringify(layout ?? null);

  useLayoutEffect(() => {
    let active = true;
    const measure = () => {
      const surface = board.current;
      if (!active || !surface) return;
      const visible = MENU_REGIONS.filter((id) => nodes.current[id]);
      // Measure the automatic layout before applying saved placement. Transforms
      // never change the flow, so another edit cannot accumulate a second offset.
      reset();
      const surfaceBox = surface.getBoundingClientRect();
      const pixels = surfaceBox.width / MENU_WIDTH;
      if (!pixels) return;
      const natural: MenuLayout = {};
      const round = (n: number) => Math.round(n * 10) / 10;
      for (const id of visible) {
        const box = nodes.current[id]!.getBoundingClientRect();
        if (!box.width || !box.height) continue;
        natural[id] = {
          x: round((box.left - surfaceBox.left) / pixels),
          y: round((box.top - surfaceBox.top) / pixels),
          width: round(box.width / pixels), height: round(box.height / pixels),
        };
      }
      const placements = JSON.parse(layoutKey) as MenuLayout | null;
      for (const id of visible) {
        const target = placements?.[id];
        const from = natural[id];
        if (!target || !from) continue;
        const placed = renderedMenuBox(from, target);
        const factor = placed.width / from.width;
        const style = nodes.current[id]!.style;
        style.transformOrigin = "top left";
        style.transform = `translate(${placed.x - from.x}px, ${placed.y - from.y}px) scale(${factor})`;
        style.position = "relative";
        style.zIndex = String(MENU_REGIONS.indexOf(id) + 1);
      }
      const next = JSON.stringify(natural);
      if (report.current && next !== last.current) {
        last.current = next;
        report.current(natural);
      }
    };
    measureRef.current = measure;
    const observer = new ResizeObserver(measure);
    if (board.current) observer.observe(board.current);
    for (const id of MENU_REGIONS) {
      const node = nodes.current[id];
      if (node) observer.observe(node);
    }
    measure();
    void document.fonts.ready.then(measure);
    document.fonts.addEventListener("loadingdone", measure);
    return () => { active = false; measureRef.current = () => {}; observer.disconnect(); document.fonts.removeEventListener("loadingdone", measure); };
  }, [board, contentKey, layoutKey, scale, onMeasure, reset]);
  return useMemo(() => ({ bind, reset, measure: () => measureRef.current() }), [bind, reset]);
}

