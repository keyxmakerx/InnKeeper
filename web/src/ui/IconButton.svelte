<script lang="ts">
  import type { HTMLButtonAttributes } from "svelte/elements";
  import Dot from "./Dot.svelte";
  import Icon from "./Icon.svelte";
  import type { IconName } from "./icons";

  type Props = {
    icon: IconName;
    /** What it does, in words. Read aloud and shown on hover. */
    label: string;
    /** Give this only to a button that stays on or off. */
    pressed?: boolean;
    /** Something new is there. A screen reader hears these words, others see a soft dot. */
    dot?: string;
    /** Of the drawing, where it stands among larger ones. */
    size?: number;
  } & Omit<HTMLButtonAttributes, "aria-label" | "title" | "class" | "children">;

  let { icon, label, pressed, dot, size, type = "button", ...rest }: Props = $props();
</script>

<button {...rest} {type} aria-label={dot ? `${label}. ${dot}` : label} title={label} aria-pressed={pressed}>
  <Icon name={icon} {size} />
  {#if dot}<Dot />{/if}
</button>

<style>
  button {
    position: relative;
    display: inline-grid;
    flex: none;
    place-items: center;
    width: 36px;
    height: 36px;
    border-radius: var(--r-round);
    color: var(--mut);
  }
  button:hover {
    background: var(--soft);
    color: var(--ink);
  }
  button:active {
    background: var(--line);
  }
  button[aria-pressed="true"] {
    background: var(--soft);
    color: var(--acc);
  }
  button:disabled {
    background: none;
    opacity: 0.45;
    cursor: not-allowed;
  }
  @media (max-width: 640px) {
    button {
      width: 44px;
      height: 44px;
    }
  }
</style>
