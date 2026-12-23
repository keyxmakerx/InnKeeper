<script lang="ts">
  import type { Snippet } from "svelte";
  import { newPiece, textLengths } from "../../../engine";
  import type { Piece } from "../../../protocol/Piece";
  import type { SceneOpening } from "../../../protocol/SceneOpening";
  import type { Stamp } from "../../../protocol/Stamp";
  import Button from "../../../ui/Button.svelte";
  import Select from "../../../ui/Select.svelte";
  import Switch from "../../../ui/Switch.svelte";
  import TextArea from "../../../ui/TextArea.svelte";
  import TextField from "../../../ui/TextField.svelte";
  import WaysIn from "../../../ui/WaysIn.svelte";
  import { openingText } from "../../chat/begin";
  import HowLong from "../HowLong.svelte";
  import { lengthOf } from "../lengths";
  import { shortened } from "../personas";

  type Props = {
    openings: readonly SceneOpening[];
    cast: readonly Piece[];
    /** Whoever the user plays, where that is known. */
    persona?: Piece;
    seed: number;
    /** Who is there in a new one. */
    stage: () => string[];
    /** Whether each says who is there. In a story, the list of its people does. */
    asksWho?: boolean;
    onchange: (openings: SceneOpening[], typing?: boolean) => void;
    /** The page's `UndoButton`, by the place on the page and what it takes back. */
    back: Snippet<[string, string]>;
  };
  let { openings, cast, persona, seed, stage, asksWho = false, onchange, back }: Props = $props();

  let way = $state<string>();

  /** With the names in place, as the story will begin. */
  const ways = $derived(
    openings.map((one) => ({
      id: one.id,
      name: one.title,
      line: shortened(openingText({ seed }, one, persona, cast).text, 90),
    })),
  );

  /** They are as long as those of a character. */
  const lengths = $derived.by(() => {
    const piece = newPiece({ built_in: "person" }, []);
    const all = openings.map(({ id, title, text, stamp }) => ({ id, title, text, stamp, group: false }));
    return textLengths({ ...piece, voice: { ...piece.voice!, openings: all } });
  });

  const set = (id: string, part: Partial<SceneOpening>, typing = false) =>
    onchange(openings.map((one) => (one.id === id ? { ...one, ...part } : one)), typing);

  function setStamp({ id, stamp }: SceneOpening, part: Partial<Stamp>) {
    const now = { time: "", place: "", ...stamp, ...part };
    set(id, { stamp: now.time.trim() || now.place.trim() ? now : null }, true);
  }

  function add() {
    const id = crypto.randomUUID();
    onchange([...openings, { id, title: "", text: "", speaker: null, stage: stage(), stamp: null }]);
    way = id;
  }
</script>

<!-- How a story can begin. The same for a story and for a scene. -->
<WaysIn {ways} bind:open={way} onadd={add}>
  {#snippet opened(line)}
    {const one = $derived(openings.find((opening) => opening.id === line.id))}
    {#if one}
      <div class="way">
        <TextField label="Name" bind:value={() => one.title, (title) => set(one.id, { title }, true)} />
        <Select
          label="Who says it"
          options={[
            { value: "", label: "The narrator" },
            ...cast.map((piece) => ({ value: piece.id, label: piece.name })),
          ]}
          bind:value={() => one.speaker ?? "", (speaker) => set(one.id, { speaker: speaker || null })}
        />
        <TextArea label="How it begins" bind:value={() => one.text, (text) => set(one.id, { text }, true)} />
        <HowLong length={lengthOf(lengths, one.id)} />
        <TextField
          label="When it is"
          placeholder="Such as: First evening, after dark"
          maxlength={200}
          bind:value={() => one.stamp?.time ?? "", (time) => setStamp(one, { time })}
        />
        <TextField
          label="Where it is"
          placeholder="Such as: The bakery"
          maxlength={200}
          bind:value={() => one.stamp?.place ?? "", (place) => setStamp(one, { place })}
        />
        {#if asksWho && cast.length}
          <fieldset>
            <legend>Who is there</legend>
            {#each cast as piece (piece.id)}
              <Switch
                look="box"
                label={piece.name || "No name"}
                bind:checked={
                  () => one.stage.includes(piece.id),
                  (there) =>
                    set(one.id, {
                      stage: there ? [...one.stage, piece.id] : one.stage.filter((id) => id !== piece.id),
                    })
                }
              />
            {/each}
            {#if !one.stage.some((id) => cast.some((piece) => piece.id === id))}
              <p>With nobody picked, the first four are there.</p>
            {/if}
          </fieldset>
        {/if}
        <div class="row">
          <Button look="main" onclick={() => (way = undefined)}>Done</Button>
          <Button
            onclick={() => {
              way = undefined;
              onchange(openings.filter(({ id }) => id !== one.id));
            }}>Remove</Button
          >
          {@render back("ways", "this way in")}
        </div>
      </div>
    {/if}
  {/snippet}
</WaysIn>
{#if !way}{@render back("ways", "the ways in")}{/if}

<style>
  .way {
    display: grid;
    gap: 16px;
    max-width: 620px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
  }
  fieldset {
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }
  legend {
    padding: 0;
    font-weight: 600;
  }
  p {
    margin: 4px 0 0;
    color: var(--mut);
    font-size: 14px;
  }
</style>
