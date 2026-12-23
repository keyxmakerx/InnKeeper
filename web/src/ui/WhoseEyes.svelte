<script lang="ts">
  import Icon from "./Icon.svelte";
  import Portrait from "./Portrait.svelte";
  import { type Accent, voiceClass } from "./theme";

  type Props = {
    /** What is chosen, read aloud. */
    label: string;
    /** Under the first door, which shows everything. */
    all: string;
    people: readonly { id: string; name: string; src?: string; accent?: Accent }[];
    /** Undefined for everything. */
    value: string | undefined;
    onchange: (id: string | undefined) => void;
  };

  let { label, all, people, value, onchange }: Props = $props();
</script>

<!-- A row of doors: look at the page as one person sees it. -->
<div role="group" aria-label={label}>
  <button type="button" aria-pressed={value === undefined} onclick={() => onchange(undefined)}>
    <span class="all"><Icon name="people" size={30} /></span>{all}
  </button>
  {#each people as { id, ...who } (id)}
    <button type="button" class={voiceClass(who.accent ?? "gray")} aria-pressed={value === id} onclick={() => onchange(id)}>
      <Portrait {...who} size="large" />{who.name}
    </button>
  {/each}
</div>

<style>
  div {
    display: flex;
    gap: 14px;
    margin: 0 -4px;
    padding: 4px;
    overflow-x: auto;
    scrollbar-width: thin;
    /* Fades out where it goes on, and not at its end or when all of them fit. */
    mask-image: linear-gradient(90deg, #000 calc(100% - var(--goes-on)), #0000);
    animation: goes-on linear both;
    animation-timeline: scroll(self inline);
  }
  @property --goes-on {
    syntax: "<length>";
    inherits: false;
    initial-value: 0px;
  }
  @keyframes goes-on {
    0%,
    80% {
      --goes-on: 48px;
    }
    100% {
      --goes-on: 0px;
    }
  }
  button {
    display: grid;
    flex: none;
    justify-items: center;
    align-content: start;
    gap: 5px;
    max-width: 96px;
    font-size: 15px;
    font-weight: 600;
    line-height: 1.2;
    overflow-wrap: anywhere;
  }
  [aria-pressed="false"] > :global(:first-child) {
    filter: saturate(0.5) brightness(0.72);
  }
  button:hover > :global(:first-child) {
    filter: none;
  }
  [aria-pressed="true"] {
    color: var(--voice, var(--acc));
    text-decoration: underline 3px;
    text-underline-offset: 6px;
  }
  .all {
    display: grid;
    place-items: center;
    width: 84px;
    height: 98px;
        border-radius: 99px 99px 10px 10px;
    background: linear-gradient(var(--wine) 45%, color-mix(in srgb, var(--acc) 70%, var(--wine)));
    color: var(--lamplight);
  }
  @media (max-width: 640px) {
    div {
      gap: 10px;
    }
    button {
      max-width: 76px;
      font-size: 14px;
    }
    .all {
      width: 60px;
      height: 70px;
    }
  }
</style>
