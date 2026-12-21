<script lang="ts">
  import type { HTMLButtonAttributes } from "svelte/elements";
  import Icon from "./Icon.svelte";
  import type { IconName } from "./icons";

  type Props = {
    icon: IconName;
    /** What it does, in words. Read aloud and shown on hover. */
    label: string;
    /** Give this only to a button that stays on or off. */
    pressed?: boolean;
  } & Omit<HTMLButtonAttributes, "aria-label" | "title" | "class" | "children">;

  let { icon, label, pressed, type = "button", ...rest }: Props = $props();
</script>

<button {...rest} {type} aria-label={label} title={label} aria-pressed={pressed}>
  <Icon name={icon} />
</button>

<style>
  button {
    display: inline-grid;
    flex: none;
    place-items: center;
    width: 36px;
    height: 36px;
    border-radius: var(--r);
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
