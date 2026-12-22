<script lang="ts">
  import type { Snippet } from "svelte";

  type Props = {
    title: string;
    src?: string;
    /** Shortened: the secret is in it, and somebody may be looking on. */
    link: string;
    /** Such as "Ends on 29 December". */
    ends: string;
    /** It leads nowhere any more. */
    stopped?: boolean;
    /** Copying and stopping it. */
    children: Snippet;
  };

  let { title, src, link, ends, stopped = false, children }: Props = $props();
</script>

<!-- A link that opens once. -->
<div class={["ticket", { stopped }]}>
  <div class="view">{#if src}<img {src} alt="" />{/if}</div>
  <div class="stub">
    <h2>{title}</h2>
    {#if stopped}<p>Stopped. The link leads nowhere now.</p>
    {:else}
      <code>{link}</code>
      <p class="once"><b>Opens once</b><span>{ends}</span></p>
      <div class="do">{@render children()}</div>
    {/if}
  </div>
</div>

<style>
  .ticket {
    display: grid;
    grid-template-columns: 200px minmax(0, 1fr);
    overflow: hidden;
    border: 1.5px solid var(--edge);
    border-radius: 8px;
    background: var(--panel);
  }
  .view {
    min-height: 150px;
    background: var(--wine);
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
    border-radius: 4px;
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
      height: 150px;
    }
    .stub {
      border-top: 2px dashed var(--edge);
      border-left: 0;
    }
  }
</style>
