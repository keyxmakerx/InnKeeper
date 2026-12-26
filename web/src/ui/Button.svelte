<script lang="ts">
  import type { Snippet } from "svelte";
  import type { HTMLAnchorAttributes, HTMLButtonAttributes } from "svelte/elements";
  import Icon from "./Icon.svelte";
  import type { IconName } from "./icons";

  type Props = {
    /** One main button to a view. Danger is for what cannot be undone. */
    look?: "main" | "plain" | "danger";
    small?: boolean;
    icon?: IconName;
    /** Work is under way: the button keeps its place and focus but does nothing. */
    busy?: boolean;
    /** Makes it a link, for going somewhere rather than doing something. */
    href?: string;
    onclick?: (event: MouseEvent) => void;
    children: Snippet;
  } & Omit<HTMLButtonAttributes & HTMLAnchorAttributes, "onclick" | "type" | "class"> & {
      type?: "button" | "submit";
    };

  let {
    look = "plain",
    small = false,
    icon,
    busy = false,
    href,
    type = "button",
    onclick,
    children,
    ...rest
  }: Props = $props();

  function press(event: MouseEvent) {
    if (busy) event.preventDefault();
    else onclick?.(event);
  }
</script>

<svelte:element
  this={href === undefined ? "button" : "a"}
  {...rest}
  {href}
  type={href === undefined ? type : undefined}
  role={href === undefined ? undefined : "link"}
  class={["button", look, { small, busy }]}
  aria-disabled={busy || undefined}
  aria-busy={busy || undefined}
  onclick={press}
>
  {#if icon}<Icon name={icon} size={small ? 15 : 18} />{/if}
  {@render children()}
</svelte:element>

<style>
  /* The colour lies behind the words, so that a look can cut a shape out of it. */
  .button {
    position: relative;
    z-index: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    min-height: 44px;
    padding: 6px 18px;
    border-radius: var(--r-knob);
    color: var(--onknob);
    font: 700 var(--knob-size) / 1.2 var(--knob-font);
    text-align: center;
    text-decoration: none;
  }
  .button::before {
    content: "";
    position: absolute;
    z-index: -1;
    inset: 0;
    border-radius: inherit;
    background: var(--knob);
    mask: var(--cut) 0 0 / 100% 100% no-repeat;
    transition: background-color var(--quick);
  }
  .button:hover::before {
    background: var(--knob-over);
  }
  .button:active {
    scale: 0.97;
  }
  .main {
    color: var(--onfill);
  }
  .main::before {
    inset: var(--cut-out);
    background: var(--fill);
    mask-image: var(--cut-main);
  }
  .main:hover::before {
    background: color-mix(in srgb, var(--fill) 86%, var(--onfill));
  }
  .danger {
    color: var(--onknob-bad);
  }
  .small {
    gap: 6px;
    min-height: 36px;
    padding: 4px 13px;
    font-size: calc(var(--knob-size) - 1px);
  }
  .button:disabled {
    color: var(--mut);
    cursor: not-allowed;
  }
  .button:disabled::before {
    background: var(--soft);
  }
  .busy {
    cursor: progress;
    animation: breathe 1.4s ease-in-out infinite alternate;
  }
  @keyframes breathe {
    to {
      opacity: 0.65;
    }
  }
  @media (max-width: 640px) {
    .small {
      min-height: 44px;
    }
  }
</style>
