import type { UsageCount } from "../../../src/ui/usage";

/** Made up. */
const names = ["Wednesday", "Thursday", "Friday", "Saturday", "Sunday", "Monday", "Today"];
export const days = (counts: number[]): UsageCount[] => counts.map((count, index) => ({ count, name: names[index]! }));
const starts = ["30 Nov", "7 Dec", "14 Dec", "21 Dec"];
export const weeks = (counts: number[]): UsageCount[] => counts.map((count, index) => ({ count, name: `Week from ${starts[index]}` }));
export const admins = "Everyone together. InnKeeper never shows you who used how much.";
