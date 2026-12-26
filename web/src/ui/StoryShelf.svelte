<script lang="ts">
  import IconButton from "./IconButton.svelte";

  type Props = {
    stories: readonly {
      id: string;
      title: string;
      /** When it was last played, in words. */
      when: string;
      src?: string;
      href: string;
    }[];
    onnew: () => void;
  };

  let { stories, onnew }: Props = $props();
</script>

<!-- Under the navigation on a computer. The same stories are on their own page. -->
<section aria-labelledby="shelf">
  <div class="top">
    <h2 id="shelf">Your stories</h2>
    <IconButton icon="add" label="New story" onclick={onnew} />
  </div>
  <ul>
    {#each stories as story (story.id)}
      <li>
        <a href={story.href}>
          <span class="picture">{#if story.src}<img src={story.src} alt="" />{/if}</span>
          <span class="words"><b>{story.title}</b><span class="when">{story.when}</span></span>
        </a>
      </li>
    {/each}
  </ul>
</section>

<style>
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 10px 4px 20px;
  }
  .top :global(button) {
    color: inherit;
  }
  .top :global(button:hover) {
    background: var(--soft);
  }
  h2 {
    font: 600 14px var(--ui);
  }
  a {
    display: flex;
    align-items: center;
    gap: 11px;
    margin: 0 10px;
    padding: 8px 10px;
    border-radius: var(--r);
    color: inherit;
    line-height: 1.25;
    text-decoration: none;
  }
  a:hover {
    background: var(--soft);
  }
  .picture {
    flex: none;
    overflow: hidden;
    width: 46px;
    height: 52px;
    border-radius: min(var(--r), 9px);
    background: var(--soft);
  }
  img {
    width: 100%;
    height: 100%;
  }
  .words {
    min-width: 0;
  }
  b,
  .when {
    display: block;
    overflow-wrap: anywhere;
  }
  b {
    font: 600 15px/1.2 var(--ui);
  }
  .when {
    font-size: 13px;
  }
</style>
