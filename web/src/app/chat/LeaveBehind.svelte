<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import type { Speaker as Shown } from "../../ui/cast";
  import Dialog from "../../ui/Dialog.svelte";
  import Switch from "../../ui/Switch.svelte";
  import { type Passing, placeInWords, type StoryPlaces } from "./places.svelte";

  type Props = {
    places: StoryPlaces;
    /** Where everybody went. The dialog is open while there is one. */
    move: Extract<Passing, { what: "moved" }> | undefined;
    face: (id: string) => Shown;
  };
  let { places, move = $bindable(), face }: Props = $props();

  let stays = $state<Record<string, boolean>>({});
  const who = $derived(move ? places.couldStay(move) : []);

  async function leave() {
    const now = move;
    if (now) await places.leaveBehind(now, who.filter((one) => stays[one]));
    move = undefined;
  }
</script>

<Dialog
  title="Who stays behind?"
  bind:open={() => move !== undefined, (open) => {
    if (!open) move = undefined;
  }}
  onclose={() => (stays = {})}
>
  {#if move}
    <p>
      Whoever stays has not come along to {placeInWords(move.place)}, and does not know what was said
      there.
    </p>
    {#each who as one (one)}
      <Switch label={face(one).name} bind:checked={() => stays[one] ?? false, (now) => (stays[one] = now)} />
    {/each}
  {/if}
  {#snippet actions()}
    <Button onclick={() => (move = undefined)}>Cancel</Button>
    <Button look="main" disabled={!who.some((one) => stays[one])} onclick={leave}>Leave them</Button>
  {/snippet}
</Dialog>
