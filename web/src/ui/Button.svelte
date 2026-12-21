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
  .button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    min-height: 44px;
    padding: 6px 18px;
    border: 1.5px solid var(--edge);
    border-radius: var(--r);
    color: var(--ink);
    font-weight: 600;
    line-height: 1.2;
    text-align: center;
    text-decoration: none;
  }
  .button:hover {
    background: var(--soft);
  }
  .button:active {
    background: var(--line);
  }
  .main {
    border-color: transparent;
    background: var(--acc);
    color: var(--onacc);
    font-weight: 700;
  }
  .main:hover {
    background: color-mix(in srgb, var(--acc) 88%, var(--ink));
  }
  .main:active {
    background: color-mix(in srgb, var(--acc) 76%, var(--ink));
  }
  .danger {
    border-color: currentColor;
    color: var(--bad);
  }
  .small {
    gap: 6px;
    min-height: 36px;
    padding: 4px 12px;
    font-size: 14px;
  }
  .button:disabled {
    border-color: var(--line);
    background: var(--soft);
    color: var(--mut);
    cursor: not-allowed;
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
