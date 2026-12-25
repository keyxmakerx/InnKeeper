import type { IconName } from "./icons";

export type NavItem = {
  id: string;
  label: string;
  icon: IconName;
  href: string;
  /** Something new is there. A screen reader hears these words, others see a soft dot. */
  dot?: string;
};
