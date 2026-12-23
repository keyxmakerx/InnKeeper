<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import Button from "../../ui/Button.svelte";
  import HereNow from "../../ui/HereNow.svelte";
  import IconButton from "../../ui/IconButton.svelte";
  import { decide, makePicture, speak, stream } from "../ai";
  import Play from "../chat/Play.svelte";
  import type { Playing } from "../chat/playing.svelte";
  import type { Data } from "../data";
  import type { MapOthers } from "../map/page.svelte";
  import { Company } from "./company.svelte";
  import { Conductor } from "./conduct.svelte";
  import { gate } from "./gate";
  import NowLine from "./NowLine.svelte";
  import type { HostRoom } from "./room.svelte";
  import { hostsMap } from "./walk.svelte";
  import WhoPlays from "./WhoPlays.svelte";

  let { data, room, story, under }: { data: Data; room: HostRoom; story: string; under: boolean } = $props();

  let map = $state.raw<MapOthers>();
  void hostsMap(untrack(() => room.book), untrack(() => room.shared.me)).then((made) => (map = made));

  // Whoever opens the story again is asked again.
  untrack(() => room.store.goOnWithout([]));
  const company = untrack(() => new Company(room));
  let conductor = $state.raw<Conductor>();
  let playing = $state.raw<Playing>();
  const stuck = $derived(playing?.stuck);
  let who = $state(false);
  onDestroy(() => {
    conductor?.close();
    company.close();
  });

  const others = $derived(new Map(company.players.filter((one) => !one.self).map((one) => [one.id, one.name])));
  /** Who writes for somebody in the story, if that is another person. */
  function playedBy(piece: string): string | undefined {
    const player = room.table.people.find(({ persona }) => persona === piece)?.player;
    return player && others.get(player);
  }
</script>

{#snippet menu()}
  <IconButton icon="people" label="Who plays, {company.players.length}" aria-haspopup="dialog" onclick={() => (who = true)} />
{/snippet}
{#snippet now()}
  <!-- Without where and who, because whom the host plays does not know it. -->
  {#if stuck?.failure}
    <HereNow icon="door" text="Elsewhere in the story nobody could answer." more={stuck.failure.why}>
      <Button small look="main" onclick={() => playing?.retry(stuck)}>Try again</Button>
    </HereNow>
  {/if}
  <NowLine {company} first={conductor && { names: conductor.first, goOn: conductor.goOn }} owed={conductor?.owed} question={conductor?.question} />
{/snippet}

<!-- The host's own screen, with the others in it. -->
<Play
  data={room.store as unknown as Data}
  {story}
  {under}
  others={{
    menu,
    now,
    playedBy,
    waits: (group) => conductor?.waits(group) ?? true,
    met: () => room.store.known,
    isAsked: () => conductor?.question?.last === "here",
    map: () => map,
    goOnWithout: (records) => room.store.goOnWithout(records),
    asks: gate(room.store, { stream, decide, makePicture, speak }),
    onopen: (opened: Playing) => {
      playing = opened;
      conductor = new Conductor(room, opened);
    },
  }}
/>
<WhoPlays {data} {company} bind:open={who} />
