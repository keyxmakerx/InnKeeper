export interface Spot { x: number; y: number; far?: boolean }
export type Spots = Record<string, Spot>;

/** One in the middle, the others around it, in the order they are given. */
export function around(middle: string, near: readonly string[], w: number, h: number): Spots {
  const [cx, cy] = [w / 2, h / 2 - 6];
  if (w < 640 && near.length > 6) return beside(middle, near, w, h);
  const rx = Math.min(w / 2 - 44, 330);
  const ry = Math.min(h / 2 - 54, 250);
  const spots: Spots = { [middle]: { x: cx, y: cy } };
  // Equal steps along the ellipse, not equal angles, or they crowd at its flat ends.
  const steps = 720;
  const at = (step: number) => { const t = (step / steps) * 2 * Math.PI - Math.PI / 2; return { x: cx + rx * Math.cos(t), y: cy + ry * Math.sin(t) }; };
  const long = [0];
  for (let step = 1; step <= steps; step++) { const [p, q] = [at(step - 1), at(step)]; long.push(long[step - 1]! + Math.hypot(p.x - q.x, p.y - q.y)); }
  near.forEach((id, index) => {
    const wanted = (index / near.length) * long[steps]!;
    spots[id] = at(long.findIndex((one) => one >= wanted));
  });
  return spots;
}

/** On a phone a ring would crowd at its sides, so they stand in rows above, beside and below. */
function beside(middle: string, near: readonly string[], w: number, h: number): Spots {
  const sides = Math.max(1, Math.floor((h - 200) / 104));
  const left = near.length - sides * 2;
  const above = Math.ceil(left / 2);
  const [top, low] = [40, h - 72];
  const row = (count: number, y: number) => Array.from({ length: count }, (_, k) => ({ x: count === 1 ? w / 2 : 52 + (k * (w - 104)) / (count - 1), y }));
  const column = (x: number) => Array.from({ length: sides }, (_, k) => ({ x, y: top + ((low - top) * (k + 1)) / (sides + 1) }));
  // Around clockwise, as in the ring.
  const all = [...row(above, top), ...column(w - 52), ...row(left - above, low).reverse(), ...column(52).reverse()];
  return { [middle]: { x: w / 2, y: (top + low) / 2 }, ...Object.fromEntries(near.map((id, k) => [id, all[k]!])) };
}

/** Everybody: whoever belongs together stands close, and nobody lies on anybody. */
export function everybody(ids: readonly string[], lines: readonly { a: string; b: string }[], w: number, h: number): Spots {
  // On a loose grid, so that faces and names never touch. Two change places while it helps.
  const cols = Math.max(3, Math.min(Math.floor(w / 96), Math.ceil(Math.sqrt((ids.length * w) / h) + 0.4)));
  const rows = Math.max(3, Math.ceil((ids.length + 1) / cols));
  const edge = w < 640 ? 42 : 66;
  const [dx, dy] = [(w - 2 * edge) / (cols - 1), (h - edge * 2 - 20) / (rows - 1)];
  const slots = Array.from({ length: cols * rows }, (_, k) => {
    const [c, r] = [k % cols, Math.floor(k / cols)];
    return { x: edge + c * dx, y: edge + r * dy + (c % 2 ? 1 : -1) * Math.min(14, (dy - 84) / 3) };
  });
  const order: (string | undefined)[] = slots.map((_, k) => ids[k]);
  const cross = (a: Spot, b: Spot, c: Spot, d: Spot) => {
    const side = (p: Spot, q: Spot, r: Spot) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
    return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
  };
  const cost = () => {
    const spot = new Map(order.flatMap((id, k) => (id ? [[id, slots[k]!] as const] : [])));
    const ends = lines.map(({ a, b }) => [spot.get(a)!, spot.get(b)!] as const);
    let sum = 0;
    ends.forEach(([a, b], k) => {
      sum += Math.hypot((a.x - b.x) / dx, (a.y - b.y) / dy) ** 1.5;
      for (const [c, d] of ends.slice(k + 1)) if (a !== c && a !== d && b !== c && b !== d && cross(a, b, c, d)) sum += 2.5;
      // A line that runs through a face says something wrong.
      for (const [, one] of spot) if (one !== a && one !== b) {
        const t = Math.max(0, Math.min(1, ((one.x - a.x) * (b.x - a.x) + (one.y - a.y) * (b.y - a.y)) / ((b.x - a.x) ** 2 + (b.y - a.y) ** 2)));
        if (Math.hypot(one.x - a.x - t * (b.x - a.x), one.y - a.y - t * (b.y - a.y)) < 34) sum += 4;
      }
    });
    return sum;
  };
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  let [now, best, kept] = [cost(), Infinity, [...order]];
  const tries = 6000;
  for (let turn = 0; turn < tries; turn++) {
    const [i, j] = [Math.floor(random() * order.length), Math.floor(random() * order.length)];
    if (i === j) continue;
    [order[i], order[j]] = [order[j], order[i]];
    const next = cost();
    if (next <= now || random() < Math.exp((now - next) / (3 * (1 - turn / tries) + 0.01))) now = next;
    else [order[i], order[j]] = [order[j], order[i]];
    if (now < best) [best, kept] = [now, [...order]];
  }
  return Object.fromEntries(kept.flatMap((id, k) => (id ? [[id, slots[k]!]] : [])));
}
