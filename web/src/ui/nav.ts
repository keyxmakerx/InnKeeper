import type { IconName } from "./icons";

export type NavItem = {
  id: string;
  label: string;
  icon: IconName;
  href: string;
};
