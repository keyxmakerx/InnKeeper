<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";
  import type { IconName } from "./icons";
  import Portrait from "./Portrait.svelte";
  import type { Accent } from "./theme";

  type Props = {
    /** Whose persona this is about. The first three are shown. */
    people?: readonly { name: string; src?: string; accent?: Accent }[];
    icon?: IconName;
    /** Such as "Juno is writing". */
    text: string;
    /** A second sentence, such as what happens meanwhile. */
    more?: string;
    /** Somebody is at it this moment. */
    writing?: boolean;
    /** Buttons, where there is something to answer. */
    children?: Snippet;
  };

  let { people = [], icon, text, more, writing = false, children }: Props = $props();
</script>

<!-- Over the message box: what the others are doing, and what the story waits for. -->
<div class={["now", { writing, more }]}>
  {#if people.length}<span class="who">{#each people.slice(0, 3) as one, index (index)}<Portrait {...one} size="tiny" />{/each}</span>
  {:else if icon}<Icon name={icon} size={20} />{/if}
  <p role="status"><b>{text}</b>{#if writing}<span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>{/if}{#if more}{" "}{more}{/if}</p>
  {#if children}<div class="do">{@render children()}</div>{/if}
</div>

<style>
  .now {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 11px;
    margin-bottom: 7px;
    padding: 5px 13px 5px 9px;
    border-radius: var(--r);
    background: var(--glass);
    color: var(--ink);
    font-size: 15px;
    line-height: 1.4;
  }
  .now.more {
    padding: 10px 14px;
  }
  .who {
    display: flex;
  }
  .who > :global(* + *) {
    margin-left: -6px;
  }
  p {
    flex: 1 1 180px;
  }
  .now > :global(svg) {
    flex: none;
    align-self: start;
    margin-top: 1px;
  }
  .do {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .dots {
    display: inline-flex;
    gap: 3px;
    margin-left: 6px;
  }
  i {
    width: 5px;
    height: 5px;
    border-radius: var(--r-round);
    background: var(--mut);
    animation: dip 1.2s infinite;
  }
  i:nth-child(2) {
    animation-delay: 0.2s;
  }
  i:nth-child(3) {
    animation-delay: 0.4s;
  }
  @keyframes dip {
    30% {
      translate: 0 -4px;
    }
    60% {
      translate: 0 0;
    }
  }
  @media (max-width: 640px) {
    .more p {
      flex-basis: calc(100% - 40px);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    i {
      animation: none;
    }
  }
</style>
