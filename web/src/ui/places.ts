type Ask = {
  /** Who has a place now, in order. */
  seats: readonly string[];
  cast: readonly string[];
  /** Who has spoken, the latest last. */
  spoke: readonly string[];
  /** Who must be seen: speaking, about to, or asked to. */
  needed: readonly string[];
  room: number;
};

/**
 * Who stands on the stage when not everyone fits. Nobody moves: someone who
 * comes in takes the place of whoever has been quiet the longest.
 */
export function places({ seats, cast, spoke, needed, room }: Ask): string[] {
  const wanted = cast.filter((id) => needed.includes(id));
  // From the one to keep longest to the one who can go first.
  const quiet = (ids: readonly string[]) =>
    [...ids].sort((a, b) => Number(wanted.includes(b)) - Number(wanted.includes(a)) || spoke.lastIndexOf(b) - spoke.lastIndexOf(a));

  const stay = seats.filter((id) => cast.includes(id));
  const kept = quiet(stay).slice(0, room);
  const next = stay.filter((id) => kept.includes(id));
  for (const id of cast) if (next.length < room && !next.includes(id)) next.push(id);
  for (const id of wanted) {
    if (next.includes(id)) continue;
    const goes = quiet(next).at(-1);
    if (goes !== undefined) next[next.indexOf(goes)] = id;
  }
  return next;
}
