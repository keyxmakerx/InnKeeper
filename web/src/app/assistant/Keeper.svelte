<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import Helper from "../../ui/Helper.svelte";
  import { sessionEnded } from "../account";
  import { Models } from "../ai/mine.svelte";
  import { Pictures } from "../characters/pictures.svelte";
  import type { Data } from "../data";
  import type { Screen } from "../shell/address";
  import Ask from "./Ask.svelte";
  import { stayAwake } from "./awake";
  import Conversation from "./Conversation.svelte";
  import { address } from "../shell/address";
  import { askBeforeLeaving } from "../shell/unsent.svelte";
  import { WhoMayRead } from "../chat/whoreads.svelte";
  import { Handover } from "./handover.svelte";
  import HandoverPage from "./HandoverPage.svelte";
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

  const asks = new WhoMayRead();
  // Made when it is first opened. It asks the server for models.
  let desk = $state.raw<{ talk: Talk; models: Models; pictures: Pictures; handover: Handover }>();
  let end: (() => void) | undefined;
  $effect(() => {
    // On its own, or what it works out would stand still once this runs again.
    if ((opener.open || onMap.asking) && !desk) end = $effect.root(() => untrack(make));
  });
  function make() {
    const models = new Models(data);
    const talk = new Talk({
      data,
      models,
      has,
      screen: () => screen,
      onsignedout: () => void sessionEnded(),
    });
    const pictures = new Pictures(data);
    const onbegun = (story: string) => {
      handover.hide();
      opener.open = false;
      location.hash = address.play(story);
    };
    const handover = new Handover({ talk, data, models, pictures, asks, onbegun });
    desk = { talk, models, pictures, handover };
    onMap.talk = talk;
  }
  // What was asked on the map can lead to a question.
  $effect(() => {
    const talk = desk?.talk;
    if (talk && (talk.question || talk.taken !== null)) opener.open = true;
  });
  $effect(() => desk?.talk.keepSoon());
  // A new story gets a page of its own as soon as it is there.
  $effect(() => desk?.handover.follow(opener.open));
  $effect(() => {
    void desk?.talk.changes;
    void desk?.handover.scenes;
    void desk?.handover.look().catch(() => undefined);
  });
  askBeforeLeaving(() => !!desk?.handover.holdsPicture, true);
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
    asks.close();
    desk?.handover.close();
    desk?.talk.close();
    desk?.models.close();
    desk?.pictures.close();
    end?.();
  });
</script>

<svelte:document onvisibilitychange={() => document.hidden && void desk?.talk.away()} />

<Helper title={NAME} unseen={unseen || opener.away} {lone} bind:open={opener.open}>
  {#if desk}<Conversation talk={desk.talk} pictures={desk.pictures} handover={desk.handover} {screen} />{/if}
  {#snippet foot()}
    {#if desk}<Ask talk={desk.talk} models={desk.models} />{/if}
  {/snippet}
</Helper>
{#if desk}<HandoverPage handover={desk.handover} {asks} away={!!desk.talk.question || desk.talk.taken !== null} />{/if}
