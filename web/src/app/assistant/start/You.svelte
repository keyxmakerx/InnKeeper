<script lang="ts">
  import type { Piece } from "../../../protocol/Piece";
  import Button from "../../../ui/Button.svelte";
  import Icon from "../../../ui/Icon.svelte";
  import { unfold } from "../../../ui/motion";
  import { voiceClass } from "../../../ui/theme";
  import PersonaPicker from "../../characters/PersonaPicker.svelte";
  import { NAME } from "../name";
  import type { NewStory } from "./story";

  type Props = {
    you: NewStory["you"];
    onas: (as: "mine" | "idea") => void;
    onpersona: (id: string) => void;
    onpersonaadd: (persona: Piece) => Promise<void>;
    /** The form for a new one is open. */
    adding: boolean;
  };
  let { you, onas, onpersona, onpersonaadd, adding = $bindable() }: Props = $props();
  let others = $state(false);
  function pick(id: string) {
    others = false;
    onpersona(id);
  }
  const name = $props.id();
  const there = $derived(you.idea?.stage === "done");
  const all = $derived([
    ...(you.mine ? [{ value: "mine" as const, ...you.mine, about: "You play them already", off: false }] : []),
    ...(you.idea ? [{ value: "idea" as const, ...you.idea, name: you.idea.name || "Somebody new", about: there ? `${NAME}’s idea` : `${NAME}’s idea, comes next`, off: !there }] : []),
  ]);
</script>

<!-- Whom one plays already comes first. Keeper's idea stands beside. -->
{#if all.length}<fieldset>
  <legend class="unseen">Who you are</legend>
  {#each all as one (one.value)}
    <label class={[voiceClass(one.accent), { off: one.off }]}>
      <input type="radio" {name} value={one.value} disabled={one.off} checked={you.as === one.value} onchange={() => onas(one.value)} />
      <span class="body" aria-hidden="true">{#if one.face}<img src={one.face} alt="" />{:else}{one.name[0]}{/if}</span>
      <span class="words"><b>{one.name}{#if one.age !== null}<small>{one.age}</small>{/if}</b>{one.about}</span>
      {#if you.as === one.value}<span class="mark"><Icon name="done" size={13} /></span>{/if}
    </label>
  {/each}
</fieldset>
<div><Button small icon="people" aria-expanded={others} onclick={() => (others = !others)}>Somebody else</Button></div>{/if}
{#if others || !all.length}
  <div transition:unfold><PersonaPicker personas={you.personas.filter(({ id }) => id !== you.mine?.id)} value={undefined} onchange={pick} onadd={onpersonaadd} bind:adding /></div>
{/if}

<style>
  fieldset {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
    gap: 8px;
  }
  label {
    position: relative;
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 62px;
    padding: 6px 8px 6px 6px;
    border-radius: var(--r);
    background: var(--soft);
    cursor: pointer;
  }
  label:has(:checked) {
    outline: 3px solid var(--acc);
    outline-offset: -1px;
  }
  label:has(:focus-visible) {
    outline: 3px solid var(--ink);
  }
  .off {
    background: none;
    outline: 1.5px dashed var(--edge);
    outline-offset: -1.5px;
    cursor: default;
  }
  input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: inherit;
  }
  .body {
    display: grid;
    flex: none;
    place-items: center;
    overflow: hidden;
    width: 40px;
    height: 50px;
    border-radius: min(var(--r-face), 11px);
    background: var(--voice-deep);
    color: #fff;
    font: 700 22px/1 var(--head);
  }
  .off .body {
    background: none;
    color: var(--mut);
  }
  img {
    width: 100%;
    height: 100%;
    object-position: 50% 15%;
  }
  .words {
    min-width: 0;
    color: var(--mut);
    font-size: 13px;
    line-height: 1.25;
    overflow-wrap: anywhere;
  }
  b {
    display: block;
    color: var(--ink);
    font: 700 16.5px/1.25 var(--head);
  }
  small {
    margin-left: 5px;
    color: var(--mut);
    font: 500 13px var(--ui);
  }
  .mark {
    position: absolute;
    right: -5px;
    bottom: -5px;
    display: grid;
    place-items: center;
    width: 21px;
    height: 21px;
    border-radius: var(--r-round);
    background: var(--acc);
    color: var(--onacc);
  }
</style>
