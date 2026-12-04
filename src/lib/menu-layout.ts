/** The menu uses the same board coordinates in the editor and on the TV. */
export const MENU_WIDTH = 1920;
export const MENU_HEIGHT = 1080;
export const MENU_SCREEN_PADDING = 24;

export const MENU_REGIONS = ["brand", "qr", "drinks", "bartender", "note", "marquee"] as const;
export type MenuRegion = typeof MENU_REGIONS[number];
export type MenuBox = { x: number; y: number; width: number; height: number };
/** Missing regions keep their automatic positions. Null resets the whole board. */
export type MenuLayout = Partial<Record<MenuRegion, MenuBox>>;
export type MenuResizeHandle = "nw" | "ne" | "sw" | "se";

export const MENU_REGION_LABELS: Record<MenuRegion, string> = {
  brand: "Venue / title",
  qr: "QR code",
  drinks: "Drink menu",
  bartender: "Bartender",
  note: "Service note",
  marquee: "Marquee",
};

const MIN_WIDTH = 80;
const MIN_HEIGHT = 24;
const BOX_KEYS = ["x", "y", "width", "height"] as const;
const regionSet = new Set<string>(MENU_REGIONS);
const boxKeySet = new Set<string>(BOX_KEYS);
const clamp = (number: number, minimum: number, maximum: number) => Math.min(maximum, Math.max(minimum, number));
const record = (raw: unknown): raw is Record<string, unknown> => Boolean(raw) && typeof raw === "object" && !Array.isArray(raw);

function finiteBox(raw: unknown): raw is MenuBox {
  return record(raw) && BOX_KEYS.every((key) => typeof raw[key] === "number" && Number.isFinite(raw[key]));
}

/** Keep a recoverable saved box on the board, even after a hand-edited record. */
function boundBox(box: MenuBox): MenuBox {
  const width = clamp(box.width, MIN_WIDTH, MENU_WIDTH);
  const height = clamp(box.height, MIN_HEIGHT, MENU_HEIGHT);
  return { x: clamp(box.x, 0, MENU_WIDTH - width), y: clamp(box.y, 0, MENU_HEIGHT - height), width, height };
}

/** Tolerant at read boundaries: no unrecognised keys or unsafe geometry reaches a screen. */
export function readMenuLayout(raw: unknown): MenuLayout | null {
  if (!record(raw)) return null;
  const layout: MenuLayout = {};
  for (const region of MENU_REGIONS) {
    if (!Object.hasOwn(raw, region)) continue;
    const box = raw[region];
    if (!finiteBox(box) || box.width <= 0 || box.height <= 0) continue;
    layout[region] = boundBox(box);
  }
  return Object.keys(layout).length ? layout : null;
}

export type MenuLayoutValidation = { layout: MenuLayout | null } | { error: string };

/** The visible bounds after fitting a region into a host's box without distorting it. */
export function renderedMenuBox(natural: MenuBox, target?: MenuBox): MenuBox {
  if (!target) return natural;
  const scale = Math.min(target.width / natural.width, target.height / natural.height);
  return { x: target.x, y: target.y, width: natural.width * scale, height: natural.height * scale };
}

/** Strict at the write boundary: a bad request must never silently reset a saved layout. */
export function validateMenuLayout(raw: unknown): MenuLayoutValidation {
  if (raw === null) return { layout: null };
  if (!record(raw)) return { error: "Invalid menu layout. Choose positions or reset the layout." };
  // Older editors can still submit the countdown's former draggable box.
  // It now belongs to the fixed footer; ignore only that retired key.
  if (Object.keys(raw).some((key) => !regionSet.has(key) && key !== "countdown")) return { error: "Invalid menu layout region." };
  const layout: MenuLayout = {};
  for (const region of MENU_REGIONS) {
    if (!Object.hasOwn(raw, region)) continue;
    const box = raw[region];
    if (!finiteBox(box) || Object.keys(box).some((key) => !boxKeySet.has(key))) {
      return { error: `Invalid position for ${MENU_REGION_LABELS[region].toLowerCase()}.` };
    }
    if (box.x < 0 || box.y < 0 || box.width < MIN_WIDTH || box.height < MIN_HEIGHT
      || box.width > MENU_WIDTH || box.height > MENU_HEIGHT
      || box.x + box.width > MENU_WIDTH || box.y + box.height > MENU_HEIGHT) {
      return { error: `Keep ${MENU_REGION_LABELS[region].toLowerCase()} inside the screen and large enough to select.` };
    }
    layout[region] = { x: box.x, y: box.y, width: box.width, height: box.height };
  }
  return { layout: Object.keys(layout).length ? layout : null };
}

/** Move in board pixels, retaining the box's size at every edge. */
export function moveMenuBox(box: MenuBox, dx: number, dy: number): MenuBox {
  const current = boundBox(box);
  return boundBox({ ...current, x: current.x + (Number.isFinite(dx) ? dx : 0), y: current.y + (Number.isFinite(dy) ? dy : 0) });
}

/** Pull a corner, keeping its opposite corner fixed and its contents in proportion. */
export function resizeMenuBox(box: MenuBox, handle: MenuResizeHandle, dx: number, dy: number): MenuBox {
  const current = boundBox(box);
  const west = handle === "nw" || handle === "sw";
  const north = handle === "nw" || handle === "ne";
  const anchorX = west ? current.x + current.width : current.x;
  const anchorY = north ? current.y + current.height : current.y;
  const across = (west ? -1 : 1) * (Number.isFinite(dx) ? dx : 0);
  const down = (north ? -1 : 1) * (Number.isFinite(dy) ? dy : 0);
  // Project the pointer onto this corner's diagonal so either axis can resize it.
  const wanted = 1 + (across * current.width + down * current.height)
    / (current.width ** 2 + current.height ** 2);
  const minimum = Math.max(MIN_WIDTH / current.width, MIN_HEIGHT / current.height);
  const maximum = Math.min((west ? anchorX : MENU_WIDTH - anchorX) / current.width,
    (north ? anchorY : MENU_HEIGHT - anchorY) / current.height);
  const scale = clamp(wanted, minimum, maximum);
  // Clamp the final products too: floating point multiplication can put a
  // corner a fraction of a pixel outside a strict API boundary.
  const width = clamp(current.width * scale, MIN_WIDTH, west ? anchorX : MENU_WIDTH - anchorX);
  const height = clamp(current.height * scale, MIN_HEIGHT, north ? anchorY : MENU_HEIGHT - anchorY);
  return { x: west ? anchorX - width : anchorX, y: north ? anchorY - height : anchorY, width, height };
}
