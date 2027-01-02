<script lang="ts">
  import { mapSecrets } from "../../engine/map";
  import type { Share } from "../../protocol/Share";
  import Button from "../../ui/Button.svelte";
  import KindBadge from "../../ui/KindBadge.svelte";
  import Switch from "../../ui/Switch.svelte";
  import Shown from "../characters/Shown.svelte";
  import PublicMap from "../library/PublicMap.svelte";
  import { contentsOf } from "./contents";

  type Props = {
    share: Share;
    /** The address of a picture, by its number. */
    src: (number: number) => string | undefined;
  };

  let { share, src }: Props = $props();
  const contents = $derived(contentsOf(share));

  const STEP = 100;
  let shown = $state(STEP);
  /** Only what is open is on the page. A stranger can put very much in a copy. */
  let open = $state<Record<number, boolean>>({ 0: true });
  const secrets = $derived(mapSecrets(share.story));
  const covers = $derived(!!secrets && [...secrets.places, ...secrets.maps, ...secrets.own].includes(true));
  let spoilers = $state(false);
  let messages = $state(false);
</script>

<!-- Every text in a share, as plain text. -->
<div class="contents">
  {#each contents.groups as group, at (at)}
    <details bind:open={() => open[at] ?? false, (on) => (open[at] = on)}>
      <summary>
        <span class="name"><Shown text={group.title || "No name"} /></span>
        {#if group.kind}<KindBadge {...group.kind} />{/if}
        {#if group.off}<span class="off">Switched off, and comes along</span>{/if}
      </summary>
      {#if open[at]}
        {#if group.map}
          <PublicMap story={share.story} {spoilers} picture={src} />
          {#if covers}
            <Switch
              label="Show what is marked as a spoiler"
              hint="It stays marked in the copy, and the map there does not show it."
              bind:checked={spoilers}
            />
          {/if}
        {/if}
        {#each group.pictures as number (number)}
          {const address = $derived(src(number))}
          {#if address}<img src={address} alt="Comes with {group.title}" />
          {:else}<p class="note">A picture that is not shown yet.</p>{/if}
        {/each}
        {#each group.parts as { title, note, text }}
          <section>
            <h3><Shown text={title} /></h3>
            {#if note}<p class="note"><Shown text={note} /></p>{/if}
            <p class="text"><Shown {text} /></p>
          </section>
        {:else}
          {#if !group.pictures.length}<p class="note">Nothing more than its name.</p>{/if}
        {/each}
      {/if}
    </details>
  {/each}
  {#if contents.messages.length}
    <details bind:open={messages}>
      <summary>
        <span class="name">Messages</span>
        <span class="note">{contents.messages.length.toLocaleString()}</span>
      </summary>
      {#each contents.messages.slice(0, messages ? shown : 0) as { name, stamp, text }}
        <section>
          <h3><Shown text={name} /></h3>
          {#if stamp}<p class="note"><Shown text={stamp} /></p>{/if}
          <p class="text"><Shown {text} /></p>
        </section>
      {/each}
      {#if shown < contents.messages.length}
        <Button small onclick={() => (shown += STEP)}>
          Show {Math.min(STEP, contents.messages.length - shown)} more
        </Button>
      {/if}
    </details>
  {/if}
</div>

<style>
  details {
    border-bottom: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  details[open] {
    padding-bottom: 14px;
  }
  summary {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 14px;
    min-height: 48px;
    cursor: pointer;
  }
  summary::before {
    content: "";
    flex: none;
    width: 8px;
    height: 8px;
    border: solid var(--mut);
    border-width: 0 2px 2px 0;
    rotate: -45deg;
  }
  [open] > summary::before {
    rotate: 45deg;
  }
  .name {
    min-width: 0;
    font: 700 18px/1.3 var(--head);
    overflow-wrap: anywhere;
  }
  section {
    margin: 12px 0 0 22px;
  }
  h3 {
    margin: 0;
    font: 700 15px/1.4 var(--ui);
    overflow-wrap: anywhere;
  }
  .note,
  .off {
    margin: 0;
    color: var(--mut);
    font-size: 14px;
  }
  .text {
    margin: 4px 0 0;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
  img {
    display: block;
    max-width: min(220px, 100%);
    max-height: 220px;
    margin: 10px 0 0 22px;
    border-radius: var(--r);
  }
</style>
