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
    /** Without its heading, for a single part under a heading of its own. */
    plain?: boolean;
    /** Of the headings of the fields. */
    level?: 2 | 3 | 4;
    picture: (number: number) => string | undefined;
    /** Called for a picture that comes on the page. */
    want?: (number: number) => void;
  };
  let {
    parts,
    whole = false,
    spoilers = false,
    plain = false,
    level = plain ? 3 : 4,
    picture,
    want = () => {},
  }: Props = $props();

  let opened = $state<string[]>([]);
  const isOpen = (part: Part) => whole || plain || opened.includes(part.key);
  const turn = (key: string) =>
    (opened = opened.includes(key) ? opened.filter((one) => one !== key) : [...opened, key]);

  const shows = (secret: boolean) => whole || spoilers || !secret;
  const texts = ({ lines }: Part) => lines.filter((line) => !line.setting && shows(line.secret));
  const settings = ({ lines }: Part) => (whole ? lines.filter(({ setting, drawing }) => setting && !drawing) : []);
  const shown = $derived(parts.filter((part) => shows(part.secret)));
  const id = $props.id();
</script>

{#snippet line({ label, text, reader, picture: number }: Line, again: boolean)}
  {#if number !== undefined}
    <figure {@attach () => want(number)}>
      {#if picture(number)}<img src={picture(number)} alt={text || label} />{:else}<p class="quiet">
          A picture
        </p>{/if}
      <figcaption>{label}{#if text}: <Shown {text} />{/if}</figcaption>
    </figure>
  {:else}
    <div class="line">
      {#if !again}<svelte:element this={`h${level}`} class="label"><Shown text={label} /></svelte:element>{/if}
      {#if reader}<p class="quiet">{reader}</p>{/if}
      <p class="text"><Shown {text} /></p>
    </div>
  {/if}
{/snippet}

{#snippet inside(part: Part)}
  {const lines = $derived(texts(part))}
  <!-- Several of a kind, such as the places on a map, stand under one heading. -->
  {#each lines as one, at (one.key)}{@render line(one, !one.reader && lines[at - 1]?.label === one.label)}{/each}
  {#if settings(part).length}
    <p class="settings">
      {#each settings(part) as { key, label, text }, at (key)}{at ? " · " : ""}<Shown
          text={label}
        />: <Shown {text} />{/each}
    </p>
  {/if}
{/snippet}

{#each shown as part, at (part.key)}
  <section class={{ plain }} aria-labelledby={plain ? undefined : `${id}-${at}`}>
    {#if !plain}<h3 id="{id}-{at}">
      {#if whole}
        <span class="title"><Shown text={part.title} /></span>
        <span class="what"><Shown text={part.what} /></span>
      {:else}
        <button type="button" aria-expanded={isOpen(part)} onclick={() => turn(part.key)}>
          <span class="title"><Shown text={part.title} /></span>
          <span class="what"><Shown text={part.what} /></span>
          <Icon name={isOpen(part) ? "up" : "down"} />
        </button>
      {/if}
    </h3>{/if}
    {#if isOpen(part)}<div class="in">{@render inside(part)}</div>{/if}
  </section>
{/each}

<style>
  section {
    border-top: 1px solid var(--line);
    border-image: var(--rule) 1;
    /* A big lorebook has a thousand of these. */
    content-visibility: auto;
    contain-intrinsic-size: auto 60px;
  }
  .plain {
    border: none;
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
    font-family: "Hanken Grotesk", sans-serif;
    font-size: 14px;
  }
  .in {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
    padding-bottom: 20px;
  }
  .label {
    margin: 0;
    font-family: inherit;
    font-size: 16px;
    font-weight: 700;
    line-height: 1.4;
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
    border-radius: var(--r);
  }
</style>
