<script lang="ts">
  import type { Snippet } from "svelte";
  import Portrait from "./Portrait.svelte";
  import type { Accent } from "./theme";

  type Props = {
    title: string;
    src?: string;
    /** Who is in it, for a ticket without a picture. The first three are shown. */
    cast?: readonly { name: string; src?: string; accent?: Accent }[];
    /** Shortened: the secret is in it, and somebody may be looking on. */
    link: string;
    /** Such as "Ends on 29 December". */
    ends: string;
    /** It leads nowhere any more. */
    stopped?: boolean;
    /** It has been opened, so nobody else can use it. Says what happens now. */
    used?: string | undefined;
    /** Copying and stopping it. */
    children: Snippet;
  };

  let { title, src, cast = [], link, ends, stopped = false, used, children }: Props = $props();
</script>

<!-- A link that opens once. -->
<div class={["ticket", { stopped }]}>
  <div class="view unlit">
    {#if src}<img {src} alt="" />
    {:else}
      <span class="cast">
        {#each cast.slice(0, 3) as one, index (index)}<Portrait {...one} size="medium" />{/each}
      </span>
    {/if}
  </div>
  <div class="stub">
    <h2>{title}</h2>
    {#if stopped}<p>Stopped. The link leads nowhere now.</p>
    {:else}
      {#if used}<p>{used}</p>
      {:else}
        <code>{link}</code>
        <p class="once"><b>Opens once</b><span>{ends}</span></p>
      {/if}
      <div class="do">{@render children()}</div>
    {/if}
  </div>
</div>

<style>
  .ticket {
    display: grid;
    grid-template-columns: 200px minmax(0, 1fr);
    overflow: hidden;
    border-radius: var(--r-big);
    background: var(--panel);
    box-shadow: var(--low);
    animation: come var(--calm) var(--ease) backwards;
  }
  .view {
    display: grid;
    place-items: center;
    min-height: 150px;
  }
  .cast {
    display: flex;
    gap: 6px;
  }
  .stopped .cast {
    filter: grayscale(1) brightness(0.7);
  }
  img {
    width: 100%;
    height: 100%;
  }
  .stub {
    display: grid;
    align-content: center;
    justify-items: start;
    gap: 9px;
    padding: 18px 20px;
    border-left: 2px dashed var(--edge);
  }
  .stopped img {
    filter: grayscale(1) brightness(0.6);
  }
  h2,
  code {
    max-width: 100%;
    overflow-wrap: anywhere;
  }
  code {
    padding: 8px 10px;
    border-radius: var(--r-tag);
    background: var(--soft);
    font-size: 15px;
  }
  .once {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 14px;
    font-size: 15px;
  }
  .once span {
    color: var(--mut);
  }
  .do {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
  @media (max-width: 640px) {
    .ticket {
      grid-template-columns: minmax(0, 1fr);
    }
    .view {
      grid-template: minmax(0, 1fr) / minmax(0, 1fr);
      height: 150px;
    }
    .stub {
      border-top: 2px dashed var(--edge);
      border-left: 0;
    }
  }
</style>
