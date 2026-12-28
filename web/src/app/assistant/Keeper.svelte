<script lang="ts">
  import { onDestroy } from "svelte";
  import Helper from "../../ui/Helper.svelte";
  import { sessionEnded } from "../account";
  import { Models } from "../ai/mine.svelte";
  import { Pictures } from "../characters/pictures.svelte";
  import type { Data } from "../data";
  import type { Screen } from "../shell/address";
  import Ask from "./Ask.svelte";
  import { stayAwake } from "./awake";
  import Conversation from "./Conversation.svelte";
  import { watchKept } from "./kept";
import { NAME } from "./name";
  import { onMap } from "./onmap.svelte";
  import { opener } from "./opener.svelte";
  import { Talk } from "./talk.svelte";

  type Props = {
    data: Data;
    screen: Screen;
    has: (screen: Screen["name"]) => boolean;
    /** The page has a button of its own for it. */
    unseen: boolean;
    /** No navigation around it on a phone. */
    lone: boolean;
  };
  let { data, screen, has, unseen, lone }: Props = $props();

  // Made when it is first opened. It asks the server for models.
  let desk = $state.raw<{ talk: Talk; models: Models; pictures: Pictures }>();
  $effect(() => {
    if ((!opener.open && !onMap.asking) || desk) return;
    const models = new Models(data);
    const talk = new Talk({
      data,
      models,
      has,
      screen: () => screen,
      onsignedout: () => void sessionEnded(),
    });
    desk = { talk, models, pictures: new Pictures(data) };
    onMap.talk = talk;
  });
  // What was asked on the map can lead to a question.
  $effect(() => {
    const talk = desk?.talk;
    if (talk && (talk.question || talk.taken !== null)) opener.open = true;
  });
  $effect(() => desk?.talk.keepSoon());
  /** Not while it waits for the person. */
  const isWriting = $derived(!!desk?.talk.busy && !desk.talk.question && desk.talk.taken === null);
  $effect(() => (isWriting ? stayAwake() : undefined));
  $effect(() => watchKept(data, () => !!desk));
  // The vault locked, or the person signed out.
  onDestroy(() => {
    opener.open = false;
    // Not for whoever signs in next.
    opener.ages = opener.words = undefined;
    onMap.talk = undefined;
    desk?.talk.close();
    desk?.models.close();
    desk?.pictures.close();
  });
</script>

<svelte:document onvisibilitychange={() => document.hidden && void desk?.talk.away()} />

<Helper title={NAME} unseen={unseen || opener.away} {lone} bind:open={opener.open}>
  {#if desk}<Conversation talk={desk.talk} pictures={desk.pictures} {screen} />{/if}
  {#snippet foot()}
    {#if desk}<Ask talk={desk.talk} models={desk.models} />{/if}
  {/snippet}
</Helper>
