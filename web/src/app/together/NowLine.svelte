<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import Button from "../../ui/Button.svelte";
  import AgesField from "../../ui/AgesField.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import HereNow from "../../ui/HereNow.svelte";
  import { grown } from "../../ui/library";
  import { toast } from "../../ui/toasts.svelte";
  import { address } from "../shell/address";
  import type { Company } from "./company.svelte";
  import type { Agreed } from "./parts";
  import type { HostRoom, PlayerRoom } from "./room.svelte";
  import { speakerId } from "../chat/story.svelte";
  import { isOldEnough, listed, why } from "./words";

  type Props = {
    company: Company;
    /** For the host: whom the characters wait for, if everybody writes once first. */
    first?: { names: readonly string[]; goOn: () => void };
    /** Whether a person had the last word. */
    owed?: boolean;
    /** For the host: who has asked something out of character, and how the AI outside the
     * story is asked to answer. Without `ask` the story has gone on. */
    question?: { who: string; ask?: () => void; drop: () => void };
  };
  let { company, first, owed = false, question }: Props = $props();

  const room = $derived(company.room);
  const { table } = $derived(room);
  const writing = $derived(table.people.filter((one) => one.writing));
  const host = $derived(company.host);
  const left = $derived(`${listed(table.left) || "Somebody"} ${table.left.length > 1 ? "have" : "has"} left`);

  /** What is not watched by itself. */
  let count = $state(0);
  const stop = untrack(() => {
    const { room } = company;
    const look = () => void count++;
    return room.role === "host" ? room.store.onchange(look) : room.store.subscribe(look);
  });
  onDestroy(stop);
  const behind = $derived.by(() => {
    void count;
    return room.role === "host" ? room.store.behind : undefined;
  });
  /** The newest, if only the host has it, and whom the others would get to know with it. */
  const alone = $derived.by(() => {
    void count;
    if (room.role !== "host") return undefined;
    const { store } = room;
    if (!store.alone.length || !table.people.length) return undefined;
    const speak = store.alone.filter(({ from }) => typeof from === "object" && !store.known.includes(speakerId(from)));
    return { count: store.alone.length, shows: [...new Set(speak.map(({ name }) => name))] };
  });
  let sharing = $state(false);
  async function share(store: HostRoom["store"]) {
    sharing = true;
    try {
      await store.shareAlone();
    } catch (error) {
      toast(why(error));
    }
    sharing = false;
  }
  const adults = $derived.by(() => {
    void count;
    if (room.role !== "host" || !room.book.now.wants_explicit || room.book.now.explicit) return [];
    return room.book.now.people.filter(({ gone, agreed }) => !gone && !agreed.explicit).map(({ name }) => name);
  });

  /** What this player has said no to, for as long as the page is open. */
  let refused = $state.raw<ReadonlySet<string>>(new Set());
  const asked = $derived.by((): Agreed => {
    void count;
    if (room.role === "host") return { services: [], explicit: false };
    const { services, explicit } = room.store.asked;
    return { services: services.filter((one) => !refused.has(one.id)), explicit: explicit && !refused.has("explicit") };
  });
  let busy = $state(false);
  async function agree(what: Partial<Agreed>, { store }: PlayerRoom, stated?: number) {
    busy = true;
    try {
      await store.agree((now) => ({
        services: [...now.services.filter((one) => !what.services?.some(({ id }) => id === one.id)), ...(what.services ?? [])],
        explicit: what.explicit ?? now.explicit,
      }), stated);
      stating = false;
      count++;
    } catch (error) {
      toast(why(error));
    }
    busy = false;
  }
  /** Whom this person plays has no stated age yet, or is too young. */
  let stating = $state(false);
  let age = $state<number>();
  function sayAdult(mine: PlayerRoom) {
    if (isOldEnough(mine.book.now.persona)) return void agree({ explicit: true }, mine);
    age = mine.book.now.persona.age ?? undefined;
    stating = true;
  }
  function refuse(what: string) {
    refused = new Set([...refused, what]);
    toast("The story stays as it is.");
  }
</script>

{#snippet ofHost({ table, store }: HostRoom)}
  {#if table.elsewhere}
    <HereNow icon="computer" text="This story plays in another window." more="Here you can read it. The characters answer where it plays.">
      <Button small look="main" onclick={() => void table.playHere()}>Play it here</Button>
    </HereNow>
  {:else if table.knocking > 0}
    <HereNow icon="door" text="Somebody asks to join.">
      <Button small look="main" href={address.together(room.role === "host" ? room.book.now.chat : "")}>See who</Button>
    </HereNow>
  {/if}
  {#each table.asked as { service, shown, missing } (shown.id)}
    {#if missing.length}
      <HereNow
        icon="key"
        text="Waiting for {listed(missing)} to allow {shown.name}."
        more="It gets nothing of this story until everybody has said yes."
      >
        <Button small onclick={() => void table.noLongerAsk(service)}>Don’t ask any more</Button>
      </HereNow>
    {/if}
  {/each}
  {#if question}
    <HereNow
      icon="stories"
      text="{question.who} asked something out of character."
      more={question.ask ? "The AI outside the story answers once you ask for it." : "The story has gone on without an answer."}
    >
      {#if question.ask}<Button small look="main" onclick={question.ask}>Ask for a reply</Button>{/if}
      <Button small onclick={question.drop}>All right</Button>
    </HereNow>
  {/if}
  {#if adults.length}
    <HereNow
      icon="hourglass"
      text="Waiting for {listed(adults)} to say that they are 18 or older."
      more="Until then nothing sexual belongs in this story."
    />
  {/if}
  {#if alone}
    <HereNow
      icon="lock"
      text={alone.count === 1 ? "Only you have the newest message." : `Only you have the last ${alone.count} messages.`}
      more={alone.shows.length ? `If you share, the others get to know ${listed(alone.shows)}.` : undefined}
    >
      <Button small busy={sharing} onclick={() => void share(store)}>Share with the others</Button>
    </HereNow>
  {/if}
  {#if behind === "age"}
    <HereNow
      icon="warning"
      text="The others don’t see the newest yet."
      more="Somebody in it has no stated age of 18 or over. Write it down on the page “Play it with others”."
    />
  {:else if behind === "unsure"}
    <HereNow
      icon="warning"
      text="The others don’t see the newest yet."
      more="Something that you changed in this story does not open. Say in the story whether to go on without the change."
    />
  {:else if behind === "private"}
    <HereNow
      icon="eye"
      text="The others don’t see the newest yet."
      more="The assistant wrote some of it after reading something private of yours. Read it over first."
    >
      <Button small look="main" href={address.together(room.role === "host" ? room.book.now.chat : "")}>Read it over</Button>
    </HereNow>
  {:else if behind && !table.alone}
    <HereNow icon="warning" text="The others don’t see the newest yet.">
      <Button small onclick={() => store.kick()}>Try again</Button>
    </HereNow>
  {/if}
{/snippet}

{#snippet ofPlayer(mine: PlayerRoom)}
  {#if table.waiting === "host away" && !table.alone}
    <HereNow
      people={company.faces(table.people.filter((one) => one.host))}
      text="{host} is away."
      more="Write on, all of you can read it. The characters answer when {host} is back."
    />
  {/if}
  {#each asked.services as one (one.id)}
    <HereNow
      icon="key"
      text="{host} wants to use another AI."
      more="{one.name} would read what you wrote here and what you write from now on. It gets nothing of this story until everybody has said yes."
    >
      <Button small look="main" {busy} onclick={() => agree({ services: [one] }, mine)}>Allow it</Button>
      <Button small onclick={() => refuse(one.id)}>No</Button>
    </HereNow>
  {/each}
  {#if asked.explicit}
    <HereNow
      icon="warning"
      text="{host} says that this story will be sexual."
      more="Then everyone in it has to be 18 or older, also {mine.book.now.persona.name}. If you do not want that, you can leave at any time."
    >
      <Button small look="main" {busy} onclick={() => sayAdult(mine)}>We are both 18 or older</Button>
      <Button small onclick={() => refuse("explicit")}>No</Button>
    </HereNow>
  {/if}
{/snippet}

<!-- Over the message box: the one thing that matters most comes first. -->
{#if table.alone}
  <HereNow icon="warning" text="There is no connection to the others." more="It comes back by itself. What you have not sent stays here." />
{:else if table.waiting === "new key"}
  <HereNow
    icon="hourglass"
    text={room.role === "host" ? "Changing the lock." : `Waiting for ${host}.`}
    more={room.role === "host"
      ? `${left}, and nobody can write until the others have a new key.`
      : `${left} the story. Nobody can write until ${host} is back, because their browser first changes the lock.`}
  />
{:else if table.waiting === "held back"}
  <HereNow
    icon="warning"
    text="The newest list of who plays is missing."
    more="The server does not give it out. Nothing can be sent until it does."
  />
{/if}
{#if room.role === "host"}{@render ofHost(room)}{:else}{@render ofPlayer(room)}{/if}
{#if writing.length}
  <HereNow
    people={company.faces(writing)}
    text="{listed(writing.map((one) => one.called))} {writing.length === 1 ? 'is' : 'are'} writing"
    writing
  />
{:else if first?.names.length}
  <HereNow icon="hourglass" text="Waiting for {listed(first.names)} to write." more="Everyone writes once before the characters answer.">
    <Button small onclick={first.goOn}>Go on without</Button>
  </HereNow>
{:else if owed && !table.quiet && table.waiting === undefined}
  <HereNow icon="hourglass" text="The characters answer once nobody is writing." />
{:else if room.role === "player" && room.table.goesOn}
  <HereNow icon="stories" text="The story goes on" writing />
{/if}

{#if room.role === "player"}
  {const mine = $derived(room as PlayerRoom)}
  {const { id, name, accent } = $derived(mine.book.now.persona)}
  <Dialog title="How old is {name}?" bind:open={stating}>
    <p>Everyone in a sexual story has a stated age of 18 or over, also whom you play.</p>
    <AgesField
      label="How old {name} is"
      people={[{ id, name, accent: accent ?? undefined, age }]}
      onchange={(_, typed) => (age = typed)}
    />
    {#snippet actions()}
      <Button onclick={() => (stating = false)}>Cancel</Button>
      <Button look="main" {busy} disabled={!grown(age)} onclick={() => agree({ explicit: true }, mine, age)}>We are both 18 or older</Button>
    {/snippet}
  </Dialog>
{/if}
