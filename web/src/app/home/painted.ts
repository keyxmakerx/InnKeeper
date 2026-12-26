import dungeon from "../../ui/scenes/dungeon.webp";
import hall from "../../ui/scenes/hall.webp";
import inn from "../../ui/scenes/inn.webp";

const files = import.meta.glob<string>("./pictures/*.webp", { eager: true, query: "?url", import: "default" });
const at = (name: string) => files[`./pictures/${name}.webp`]!;

const covers: Record<string, string> = { "lantern-inn": inn, "under-the-bakery": dungeon };
/** The cover of a story that comes with the app, by its id. */
export const coverOf = (example: string): string => covers[example] ?? at(example);

/** Painted scenes for a story that has no picture of its own yet. */
export const painted: readonly { id: string; name: string; src: string }[] = [
  { id: "inn", name: "An inn in the snow", src: inn },
  { id: "street", name: "A street in the rain", src: at("marrow-street") },
  { id: "market", name: "A desert market", src: at("qasr-amar") },
  { id: "harbour", name: "A town by the sea", src: at("engagement") },
  { id: "manor", name: "A manor in the fog", src: at("winter-guest") },
  { id: "station", name: "A station in space", src: at("station-nine") },
  { id: "circus", name: "A circus on the ice", src: at("circus") },
  { id: "train", name: "A night train", src: at("night-train") },
  { id: "vault", name: "A vault with a bridge", src: dungeon },
  { id: "bar", name: "A bar above a planet", src: at("halcyon-deck") },
  { id: "library", name: "A dragon’s library", src: at("dragon-library") },
  { id: "wave", name: "A coast in a storm", src: at("low-season") },
  { id: "hall", name: "A warm kitchen", src: hall },
];
