<script lang="ts">
  import { tick } from "svelte";
  import { estimateTokens } from "../../engine";
  import type { Trait } from "../../protocol/Trait";
  import Button from "../../ui/Button.svelte";
  import Suggest from "../../ui/Suggest.svelte";
  import { isNamed } from "../../ui/suggest";
  import TextArea from "../../ui/TextArea.svelte";
  import { costOf, LONGEST_TRAIT, LONGEST_TRAIT_NAME, MOST_TRAITS, offered } from "./traits";

  type Props = {
    /** The section's name, for those who cannot see where this stands. */
    of: string;
    traits: readonly Trait[];
    /** Theirs, if it is stated. */
    age: number | null;
    /** The ones that the person's other characters have. */
    others: () => Promise<readonly Trait[]>;
    onchange: (traits: Trait[], typing?: boolean) => void;
  };
  let { of, traits, age, others, onchange }: Props = $props();

  let mine = $state.raw<readonly Trait[]>([]);
  let box: HTMLElement;
  const options = $derived(offered(mine, traits, age));
  const cost = $derived(costOf(traits, estimateTokens));

  /** Read when the box is used, and not with every page. */
  async function look() {
    mine = await others();
  }

  async function add(trait: Trait) {
    if (traits.length >= MOST_TRAITS || traits.some((one) => isNamed(one, trait.name))) return;
    onchange([...traits, trait]);
    if (trait.text) return;
    await tick();
    box.querySelector<HTMLElement>("li:last-child textarea")?.focus();
  }

  async function takeOff(at: number) {
    onchange(traits.filter((_, index) => index !== at));
    await tick();
    box.querySelector<HTMLElement>("[role=combobox]")?.focus();
  }
</script>

<!-- What somebody is like, picked by typing. Only what was picked stands there. -->
<div class="traits" bind:this={box}>
  {#if traits.length}
    <ul aria-label="Traits in {of}">
      <!-- By place, because nothing else about one stays the same while it is written. -->
      {#each traits as { name, text }, at (at)}
        <li>
          <div class="top">
            <b>{name}</b>
            <Button small aria-label="Take off {name}" onclick={() => takeOff(at)}>Take off</Button>
          </div>
          <div class="text">
            <TextArea
              label="What {name} means"
              rows={2}
              maxlength={LONGEST_TRAIT}
              placeholder="One sentence: what do they do, and when?"
              bind:value={() => text, (text) => onchange(traits.map((one, index) => (index === at ? { ...one, text } : one)), true)}
            />
          </div>
        </li>
      {/each}
    </ul>
  {/if}
  {#if cost}<p role="status">{cost}</p>{/if}
  <Suggest
    label={traits.length ? "Add another trait" : "Add a trait"}
    placeholder={traits.length >= MOST_TRAITS ? `${MOST_TRAITS} is the most` : "Type a trait, or your own"}
    hint={traits.length ? undefined : "One or two show best. Each comes with a sentence that you can change."}
    maxlength={LONGEST_TRAIT_NAME}
    disabled={traits.length >= MOST_TRAITS}
    {options}
    onfocus={look}
    onpick={({ name, text }) => add({ name, text })}
    onown={(name) => add({ name: name[0]!.toUpperCase() + name.slice(1), text: "" })}
  />
</div>

<style>
  .traits {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
    margin-bottom: 8px;
    padding-left: 15px;
  }
  ul {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
  }
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  b {
    min-width: 0;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  /* The name right above says it. */
  .text :global(label) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .text :global(textarea) {
    min-height: 60px;
  }
  p {
    margin: 0;
    color: var(--mut);
    font-size: 14px;
    line-height: 1.4;
  }
</style>
