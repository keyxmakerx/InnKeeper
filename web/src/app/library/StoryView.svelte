<script lang="ts">
  import Icon from "../../ui/Icon.svelte";
  import Shown from "../characters/Shown.svelte";
  import type { Line, Part } from "./lines";

  type Props = {
    parts: readonly Part[];
    /** Every field stands open, as before something is sent. */
    whole?: boolean;
    /** What would spoil the story, for someone who wants to play it. */
    spoilers?: boolean;
    picture: (number: number) => string | undefined;
    /** Called for a picture that comes on the page. */
    want?: (number: number) => void;
  };
  let { parts, whole = false, spoilers = false, picture, want = () => {} }: Props = $props();

  // What it is about, and one part that someone opened.
  let opened = $state<string[]>([]);
  const isOpen = (part: Part, at: number) => whole || at === 0 || opened.includes(part.key);
  const turn = (key: string) =>
    (opened = opened.includes(key) ? opened.filter((one) => one !== key) : [...opened, key]);

  const shows = (secret: boolean) => whole || spoilers || !secret;
  const texts = ({ lines }: Part) => lines.filter((line) => !line.setting && shows(line.secret));
  const settings = ({ lines }: Part) => (whole ? lines.filter(({ setting }) => setting) : []);
  const shown = $derived(parts.filter((part) => shows(part.secret)));
  const id = $props.id();
</script>

{#snippet line({ label, text, reader, picture: number }: Line)}
  {#if number !== undefined}
    <figure {@attach () => want(number)}>
      {#if picture(number)}<img src={picture(number)} alt={text || label} />{:else}<p class="quiet">
          A picture
        </p>{/if}
      <figcaption>{label}{#if text}: <Shown {text} />{/if}</figcaption>
    </figure>
  {:else}
    <div class="line">
      <h4><Shown text={label} /></h4>
      {#if reader}<p class="quiet">{reader}</p>{/if}
      <p class="text"><Shown {text} /></p>
    </div>
  {/if}
{/snippet}

{#snippet inside(part: Part)}
  {#each texts(part) as one (one.key)}{@render line(one)}{/each}
  {#if settings(part).length}
    <p class="settings">
      {#each settings(part) as { key, label, text }, at (key)}{at ? " · " : ""}<Shown
          text={label}
        />: <Shown {text} />{/each}
    </p>
  {/if}
{/snippet}

{#each shown as part, at (part.key)}
  <section aria-labelledby="{id}-{at}">
    <h3 id="{id}-{at}">
      {#if whole || at === 0}
        <span class="title"><Shown text={part.title} /></span>
        <span class="what"><Shown text={part.what} /></span>
      {:else}
        <button type="button" aria-expanded={isOpen(part, at)} onclick={() => turn(part.key)}>
          <span class="title"><Shown text={part.title} /></span>
          <span class="what"><Shown text={part.what} /></span>
          <Icon name={isOpen(part, at) ? "up" : "down"} />
        </button>
      {/if}
    </h3>
    {#if isOpen(part, at)}<div class="in">{@render inside(part)}</div>{/if}
  </section>
{/each}

<style>
  section {
    border-top: 1px solid var(--line);
    /* A big lorebook has a thousand of these. */
    content-visibility: auto;
    contain-intrinsic-size: auto 60px;
  }
  h3 {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 12px;
    margin: 0;
    padding: 14px 0 10px;
    overflow-wrap: anywhere;
  }
  h3 button {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 12px;
    width: 100%;
    min-height: 32px;
    text-align: left;
  }
  .title {
    font: 700 20px/1.2 var(--head);
    overflow-wrap: anywhere;
  }
  button:hover .title {
    text-decoration: underline 1px;
    text-underline-offset: 3px;
  }
  .what {
    flex: 1;
    color: var(--mut);
    font: 500 14px/1.3 var(--body, inherit);
  }
  .in {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
    padding-bottom: 20px;
  }
  h4 {
    margin: 0;
    font-size: 16px;
    overflow-wrap: anywhere;
  }
  .quiet,
  .settings,
  figcaption {
    margin: 0;
    color: var(--mut);
    font-size: 14px;
    overflow-wrap: anywhere;
  }
  .text {
    max-width: 72ch;
    margin: 4px 0 0;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
  figure {
    margin: 0;
  }
  img {
    max-width: min(100%, 320px);
    max-height: 320px;
    border-radius: 6px;
  }
</style>
