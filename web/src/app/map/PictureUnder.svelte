<script lang="ts">
  import { onDestroy } from "svelte";
  import Button from "../../ui/Button.svelte";
  import { toast } from "../../ui/toasts.svelte.ts";
  import { Models } from "../ai/mine.svelte";
  import Paint, { type Subject } from "../characters/Paint.svelte";
  import { Agreements } from "../together/agreed.svelte";
  import { describe } from "../together/services";
  import { describeMap } from "./describe";
  import type { MapPage } from "./page.svelte";

  type Props = { page: MapPage; /** One was laid under the map just now. */ onlaid: () => void };
  let { page, onlaid }: Props = $props();

  const { maps, story, ground } = $derived(page);
  // svelte-ignore state_referenced_locally
  const models = new Models(page.data);
  onDestroy(() => models.close());
  // svelte-ignore state_referenced_locally
  const agreements = new Agreements(page.data, (service) => describe(models, service));
  const { saved } = $derived(story);
  const isShared = $derived(!!saved && agreements.isShared(saved.id));

  const stored = $derived(maps.saved(ground.map)?.floors.find(({ id }) => id === page.floor));
  /** It could show what the persona has not seen. */
  const isEarly = $derived(!!stored?.picture && !page.under);
  const floor = $derived(ground.floors.find(({ id }) => id === page.floor));
  const what = $derived(ground.floors.length > 1 ? floor?.name || "Ground floor" : "this map");

  let subject = $state.raw<Subject>();
  async function choose() {
    // Before that, nobody knows whether others are in the story.
    await agreements.read();
    const told = page.toTell();
    subject = {
      title: `A picture for ${what}`,
      shape: "wide",
      begins: told ? describeMap(told.ground, page.floor, told.nameOf) : "",
      paints: "one picture",
      people: [...story.pieces.values()],
    };
  }

  /** Both together are one step of Undo. */
  async function keep(bytes: Uint8Array) {
    const [{ map }, on] = [ground, page.floor];
    const picture = await maps.savePicture(map, bytes);
    const look = { map: { name: null, distance: null, look: "painted" as const } };
    if (!page.take([look, { picture: { floor: on, picture } }], undefined, map)) {
      throw new Error("the floor is gone");
    }
    toast("The picture lies under the map.", () => page.undo());
    onlaid();
  }

  function takeAway() {
    if (page.take([{ picture: { floor: page.floor, picture: null } }])) {
      toast("The picture is gone. The map is drawn again.", () => page.undo());
    }
  }
</script>

<section>
  {#if isEarly}
    <p>It shows once {story.persona?.name || "your character"} has been here.</p>
  {:else if !stored?.picture}
    <p>There is no picture for {what} yet, so it is drawn.</p>
  {/if}
  {#if page.others}
    <p>The others in this story see the map drawn, without a picture.</p>
  {/if}
  {#if maps.canChange}
    <p class="mut">
      Move the places to fit it with “Change the map”. Your drawn map is kept, and “Drawn” shows it
      again.
    </p>
    <div>
      <Button icon="picture" onclick={choose}>
        {stored?.picture ? "Choose another picture" : "Choose a picture"}
      </Button>
      {#if stored?.picture}<Button icon="remove" onclick={takeAway}>Take it away</Button>{/if}
    </div>
  {/if}
</section>

{#if subject}
  <Paint
    {subject}
    {models}
    readers={saved ? agreements.readersOf(saved) : []}
    {isShared}
    onlook={() => agreements.read()}
    inStory
    onallow={(service) => (isShared ? agreements.ask(saved!.id, service) : story.allow({ service }))}
    onkeep={keep}
    onclose={() => (subject = undefined)}
  />
{/if}

<style>
  section {
    display: grid;
    gap: 10px;
  }
  p {
    margin: 0;
  }
  .mut {
    color: var(--mut);
    font-size: 15px;
  }
  div {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
</style>
