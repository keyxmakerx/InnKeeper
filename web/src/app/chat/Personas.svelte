<script lang="ts">
  import { untrack } from "svelte";
  import type { Piece } from "../../protocol/Piece";
  import Button from "../../ui/Button.svelte";
  import type { Speaker } from "../../ui/cast";
  import { toast } from "../../ui/toasts.svelte";
  import WhoYouPlay, { type Meanwhile as Shown } from "../../ui/WhoYouPlay.svelte";
  import PersonaPicker from "../characters/PersonaPicker.svelte";
  import { personaLine } from "../characters/personas";
  import type { Data } from "../data";
  import { type Meanwhile, meanwhileOf, playAs, withMeanwhile } from "./personas";
  import type { Story } from "./story.svelte";

  type Props = {
    data: Data;
    story: Story;
    open: boolean;
    face: (id: string) => Speaker;
    /** The model that would write for one of them. */
    modelOf: (id: string) => string | undefined;
  };
  let { data, story, open = $bindable(), face, modelOf }: Props = $props();

  const shownAs: Record<Meanwhile, Shown> = { stands_by: "by", ai: "ai", leaves: "gone" };
  const meantBy: Record<Shown, Meanwhile> = { by: "stands_by", ai: "ai", gone: "leaves" };

  let own = $state.raw<readonly Piece[]>([]);
  let adding = $state(false);
  async function load() {
    const items = await data.list<Piece>("persona");
    own = items
      .flatMap((item) => (item.state === "open" ? [item.content] : []))
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  $effect(() => {
    if (open) untrack(() => void load());
    else adding = false;
  });
  // Whom somebody else brought is theirs to play.
  const here = $derived(
    (story.saved?.personas ?? []).filter(({ kind }) => kind !== "player").map(({ id }) => id),
  );
  const people = $derived(
    here.map((id) => {
      const piece = story.pieces.get(id);
      return {
        ...face(id),
        id,
        line: piece && personaLine(piece),
        meanwhile: shownAs[meanwhileOf(story.saved!, id)],
        model: modelOf(id),
      };
    }),
  );

  async function play(id: string) {
    if (story.saved?.playing === id) return;
    if (!(await story.trySave([], (now) => playAs(now, id)))) return;
    toast(`You play ${story.nameOf({ persona: id })} now`);
  }
  async function bring(id: string) {
    open = false;
    await play(id);
  }
  async function add(persona: Piece) {
    await data.save({ id: persona.id, collection: "persona", parent: null, content: persona });
  }
</script>

<WhoYouPlay
  bind:open
  {people}
  playing={story.saved?.playing ?? ""}
  onplay={play}
  onmeanwhile={(id, way) =>
    void story.trySave([], (now) => withMeanwhile(now, id, meantBy[way]))}
>
  {#if adding}
    <PersonaPicker
      personas={own.filter(({ id }) => !here.includes(id))}
      value={undefined}
      onchange={bring}
      onadd={add}
    />
  {:else}
    <Button icon="add" onclick={() => (adding = true)}>Bring in another of yours</Button>
  {/if}
</WhoYouPlay>
