<script lang="ts" module>
  import type { Accent } from "./theme";

  export type Player = {
    id: string;
    /** What they are called in this story. */
    name: string;
    persona: { name: string; src?: string; accent?: Accent };
    host?: boolean;
    self?: boolean;
    now: "here" | "writing" | "away";
  };
</script>

<script lang="ts">
  import type { Snippet } from "svelte";
  import Portrait from "./Portrait.svelte";

  type Props = {
    label: string;
    players: readonly Player[];
    /** At the end of a line, such as taking them out. */
    action?: Snippet<[Player]>;
  };

  let { label, players, action }: Props = $props();
  const words = { here: "Here", writing: "Writing", away: "Away" };
</script>

<!-- The people in a shared story, each beside whom they play. -->
<ul aria-label={label}>
  {#each players as one (one.id)}
    <li class={{ away: one.now === "away" }}>
      <Portrait {...one.persona} size="medium" />
      <p>
        <b>{one.name}{one.self ? " (you)" : ""}</b>
        <span>plays {one.persona.name}{one.host ? ", host" : ""}</span>
        <span class={["now", one.now]}><i aria-hidden="true"></i>{words[one.now]}</span>
      </p>
      {@render action?.(one)}
    </li>
  {/each}
</ul>

<style>
  li {
    display: flex;
    align-items: center;
    gap: 13px;
    min-height: 76px;
    padding: 8px 0;
  }
  li + li {
    border-top: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  p {
    flex: 1;
    min-width: 0;
    line-height: 1.35;
    overflow-wrap: anywhere;
  }
  b {
    display: block;
    font: 700 20px/1.2 var(--head);
  }
  span {
    display: block;
    color: var(--mut);
    font-size: 15px;
  }
  .now {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  i {
    width: 9px;
    height: 9px;
    border: 2px solid var(--mut);
    border-radius: var(--r-round);
  }
  .here i,
  .writing i {
    border-color: var(--ok);
    background: var(--ok);
  }
  .away :global(.arch) {
    filter: grayscale(0.85) brightness(0.85);
  }
</style>
