<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";

  type Props = {
    title: string;
    /** Where the arrow on a phone goes. */
    back: { label: string; href: string };
    /** A `Stamp`, unless it is hidden. */
    stamp?: Snippet;
    /** At the end of the line, such as a button for cast, memory and scene. */
    menu?: Snippet;
  };

  let { title, back, stamp, menu }: Props = $props();
</script>

<!-- Over the scene, in `Stage` and in `ReadBack`. -->
<header>
  <a href={back.href} aria-label={back.label}><Icon name="back" size={20} /></a>
  <h1>{title}</h1>
  {@render menu?.()}
</header>
{#if stamp}<div class="stamp">{@render stamp()}</div>{/if}

<style>
  header {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    padding: 14px 10px 0 20px;
    color: #fff;
  }
  h1 {
    /* No wider than its words, because a look can put paper under it. */
    flex: 0 1 auto;
    min-width: 0;
    margin-right: auto;
    padding-top: 5px;
    font-size: var(--title, 22px);
    line-height: 1.12;
    overflow-wrap: anywhere;
    text-shadow: 0 1px 6px #000a;
  }
  a {
    display: none;
  }
  header :global(button) {
    width: 44px;
    height: 44px;
    margin-top: -5px;
    color: #fff;
  }
  header :global(button:hover) {
    background: #ffffff26;
  }
  a:active,
  header :global(button:active) {
    background: #ffffff40;
  }
  /* It lies on the picture, which is dark on a light page too. */
  header > :global(:focus-visible),
  header :global(button:focus-visible),
  .stamp :global(button:focus-visible) {
    outline-color: var(--lamplight);
  }
  .stamp {
    padding: 0 20px;
  }
  @media (max-width: 640px) {
    header {
      align-items: center;
      padding: 4px 4px 0;
    }
    header :global(button) {
      margin: 0;
    }
    a {
      display: grid;
      flex: none;
      place-items: center;
      width: 44px;
      height: 44px;
      color: inherit;
    }
    h1 {
      padding: 0;
      overflow: hidden;
      font-size: 19px;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .stamp {
      margin-top: -6px;
      padding: 0 16px 0 48px;
    }
  }
</style>
