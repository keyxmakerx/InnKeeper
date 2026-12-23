<script lang="ts">
  import { onMount } from "svelte";
  import { VaultError } from "../../app/vault/error";
  import type { LibraryDesk } from "../../protocol/LibraryDesk";
  import type { LibraryLevel } from "../../protocol/LibraryLevel";
  import type { ReasonCount } from "../../protocol/ReasonCount";
  import type { ReportedItem } from "../../protocol/ReportedItem";
  import type { ReportedMessages } from "../../protocol/ReportedMessages";
  import type { ReportedShare } from "../../protocol/ReportedShare";
  import type { ReportReason } from "../../protocol/ReportReason";
  import type { StopFrom } from "../../protocol/StopFrom";
  import type { UserInfo } from "../../protocol/UserInfo";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import OptionCards from "../../ui/OptionCards.svelte";
  import Select from "../../ui/Select.svelte";
  import { toast } from "../../ui/toasts.svelte";
  import * as api from "../api";
  import { desk } from "../desk.svelte";
  import { Sending } from "../form.svelte";
  import Rows from "../Rows.svelte";
  import { day, LEVELS, REASONS, words } from "../words";
  import CorrectForm from "./CorrectForm.svelte";
  import { seen } from "./everything";
  import { itemReading, messagesReading, shareReading } from "./open";
  import ReadingPage, { type Reading } from "./Reading.svelte";

  type Subject = { share: ReportedShare } | { messages: ReportedMessages } | { item: ReportedItem };
  type Question = "read" | "take-down" | "close" | "correct";

  let shares = $state.raw<ReportedShare[]>([]);
  let together = $state.raw<ReportedMessages[]>([]);
  let library = $state.raw<LibraryDesk>();
  let users = $state.raw<UserInfo[]>([]);
  let level = $state<LibraryLevel>("edge");
  let reading = $state.raw<Reading>();
  /** What `reading` shows, or what a question is about. */
  let subject = $state.raw<Subject>();
  let asking = $state<Question>();
  let reason = $state<string>("other");
  let title = $state<HTMLElement>();
  const loading = new Sending();
  const item = $derived(subject && "item" in subject ? subject.item : undefined);
  /** The one on the page, which a newer one may have replaced. */
  const revision = $derived(reading?.revision ?? 0);
  const share = $derived(subject && "share" in subject ? subject.share : undefined);
  const messages = $derived(subject && "messages" in subject ? subject.messages : undefined);
  /** Each sender once, with all reports about them. */
  const senders = $derived.by(() => {
    const each = new Map<string, ReportedShare[]>();
    for (const one of shares) {
      const sender = one.account ?? one.id;
      each.set(sender, [...(each.get(sender) ?? []), one]);
    }
    return [...each].map(([id, all]) => ({ id, all }));
  });
  /** Whoever wrote one of the messages and can still share. */
  const writers = $derived([
    ...new Set(messages?.messages.filter((one) => !one.stopped).flatMap((one) => one.account ?? [])),
  ]);

  const levels = [
    { value: "sfw", label: LEVELS.sfw, about: "Nothing sexual." },
    { value: "nsfw", label: LEVELS.nsfw, about: "Sexual content too, with adults only." },
    { value: "edge", label: LEVELS.edge, about: "Darker things too. Readers have to turn it on." },
  ] as const;
  const reasons = Object.entries(REASONS).map(([value, label]) => ({ value, label }));

  const load = () =>
    loading.run(undefined, () =>
      desk.call(async () => {
        const [sent, played, published, joined] = await Promise.all([
          api.reportedShares(),
          api.reportedMessages(),
          api.library(),
          api.users(),
        ]);
        shares = sent;
        together = played;
        users = joined;
        level = published.highest_level;
        library = published;
      }),
    );
  onMount(load);

  const who = (account: string | null) =>
    users.find(({ id }) => id === account)?.email ?? "Someone who has left";
  const why = (all: ReasonCount[]) =>
    all.map(({ reason, count }) => `${REASONS[reason]} (${count})`).join(", ");
  /** In thousands of bytes, as phones and computers show it. */
  const size = (bytes: number) => `${Math.ceil(bytes / 1000).toLocaleString("en")} KB`;

  function leave() {
    reading = subject = asking = undefined;
  }

  async function run(work: () => Promise<void>, said: string, stay = false) {
    let changed = false;
    asking = undefined;
    try {
      if (!(await desk.call(async () => (await work(), true)))) return;
      toast(said);
      if (!stay) leave();
    } catch (error) {
      changed = !!item && error instanceof api.ApiFailure && error.code === "conflict";
      toast(changed ? "Its creator has just changed it. This is the new version." : words(error));
    }
    await load();
    const id = item?.entry.id;
    const now = library?.reported.find(({ entry }) => entry.id === id);
    if (item && now) {
      if (changed) return open({ item: now });
      subject = { item: now };
    }
    const same = shares.find((one) => one.id === share?.id);
    if (same) subject = { share: same };
    const still = together.find((one) => one.report === messages?.report);
    if (still) subject = { messages: still };
  }

  async function open(next: Subject) {
    asking = undefined;
    try {
      const found = await desk.call(() =>
        "share" in next
          ? shareReading(next.share.id)
          : "messages" in next
            ? messagesReading(next.messages, who)
            : itemReading(next.item.entry.id),
      );
      if (!found) return;
      subject = next;
      reading = found;
      requestAnimationFrame(() => title?.focus());
    } catch (error) {
      toast(error instanceof VaultError ? "This copy is damaged and cannot be opened." : words(error));
      await load();
    }
  }

  const stop = (account: string, from: StopFrom) =>
    run(
      () => api.stopUser({ id: account, from, stopped: true }),
      `${who(account)} cannot ${from === "sharing" ? "share anything privately" : "publish"} now. You can undo that under People.`,
      true,
    );

  function takeDown(event: Event) {
    event.preventDefault();
    const id = item?.entry.id;
    if (!id) return;
    void run(() => api.takeDown({ revision, report: { id, reason: reason as ReportReason } }), "It is taken down.");
  }

  async function setLevel() {
    try {
      const work = () => api.setHighestLevel(level);
      if (await desk.call(async () => (await work(), true))) {
        toast(`The library now accepts up to ${LEVELS[level]}.`);
      }
    } catch (error) {
      toast(words(error));
    }
    await load();
  }

  const id = $props.id();
</script>

{#snippet sent(one: ReportedShare, name: string)}
  <span class="when">{day(one.day)}, {size(one.size)}</span>
  <Button
    small
    aria-label="Read {name} from {who(one.account)}"
    onclick={() => ((subject = { share: one }), (asking = "read"))}>Read</Button
  >
{/snippet}

{#snippet sender(all: ReportedShare[])}
  <span>From {who(all[0]?.account ?? null)}{#if all.length > 1}, {all.length} reports{/if}</span>
  {#if all.length === 1}
    {#each all as one (one.id)}{@render sent(one, "the share")}{/each}
  {:else}
    <ul class="all">
      {#each all as one, at (one.id)}<li>{@render sent(one, `share ${at + 1}`)}</li>{/each}
    </ul>
  {/if}
{/snippet}

{#if reading && subject}
  <div class="top">
    <Button icon="back" onclick={leave}>All reports</Button>
    <h1 bind:this={title} tabindex="-1">{seen(reading.title)}</h1>
    {#if item}
      <p>
        By {item.entry.creator.name}, who is {who(item.account)}. Marked {LEVELS[item.entry.level]}.
        {#if item.reasons.length}Reported: {why(item.reasons)}.{/if}
      </p>
      <div class="both">
        <Button
          onclick={() =>
            run(
              () => api.dismissReports({ id: item.entry.id, revision }),
              "The reports are closed. It stays.",
            )}
          >It can stay</Button
        >
        <Button onclick={() => (asking = "correct")}>Change its level</Button>
        {#if !item.stopped}
          <Button onclick={() => stop(item.account, "publishing")}>Stop them publishing</Button>
        {/if}
        <Button look="danger" onclick={() => ((reason = item.reasons[0]?.reason ?? "other"), (asking = "take-down"))}
          >Take it down</Button
        >
      </div>
    {:else if share}
      <p>Sent by {who(share.account)}, and reported by the one person they sent it to.</p>
      <div class="both">
        {#if share.account && !share.stopped}
          <Button onclick={() => share.account && stop(share.account, "sharing")}
            >Stop them sharing</Button
          >
        {/if}
        <Button onclick={() => (asking = "close")}>Close the report</Button>
      </div>
    {:else if messages}
      <p>
        One of the players reported these. The names of the accounts come from the server. Who wrote
        a message, a person or the AI, is only what the sender’s browser said.
      </p>
      <div class="both">
        {#each writers as writer (writer)}
          <Button onclick={() => stop(writer, "sharing")}>Stop {who(writer)} sharing</Button>
        {/each}
        <Button onclick={() => (asking = "close")}>Close the report</Button>
      </div>
    {/if}
  </div>
  {#key reading}<ReadingPage {reading} />{/key}
{:else}
  <h1>Reports</h1>
  {#if loading.problem}
    <Notice look="problem">{loading.problem}</Notice>
    <p><Button icon="retry" onclick={load}>Try again</Button></p>
  {/if}
  {#if library}
    <section aria-labelledby="shares">
      <h2 id="shares">Private shares</h2>
      {#if shares.length}
        <Rows label="Reported shares" items={senders}>
          {#snippet row({ all })}
            {@render sender(all)}
          {/snippet}
        </Rows>
      {:else}
        <p class="quiet">
          Nothing reported. You can never see what people send each other, unless the person who got
          it reports it.
        </p>
      {/if}
    </section>

    <section aria-labelledby="together">
      <h2 id="together">Stories played together</h2>
      {#if together.length}
        <Rows label="Reported messages" items={together.map((one) => ({ id: one.report, one }))}>
          {#snippet row({ one })}
            <span>{one.messages.length === 1 ? "One message" : `${one.messages.length} messages`}</span>
            <span class="when">{day(one.day)}</span>
            <Button
              small
              aria-label="Read what was reported on {day(one.day)}"
              onclick={() => ((subject = { messages: one }), (asking = "read"))}>Read</Button
            >
          {/snippet}
        </Rows>
      {:else}
        <p class="quiet">
          Nothing reported. You can never see what people play together, unless one of the players
          reports a message. Then you see that message and nothing else.
        </p>
      {/if}
    </section>

    <section aria-labelledby="items">
      <h2 id="items">In the library</h2>
      {#if library.reported.length}
        <Rows
          label="Reported items"
          items={library.reported.map((one) => ({ id: one.entry.id, one }))}
        >
          {#snippet row({ one })}
            <span class="item">
              {one.entry.name}
              <small>{LEVELS[one.entry.level]}, by {one.entry.creator.name}. {why(one.reasons)}</small>
            </span>
            <Button small aria-label="Look at {one.entry.name}" onclick={() => open({ item: one })}
              >Look</Button
            >
          {/snippet}
        </Rows>
      {:else}
        <p class="quiet">Nothing reported.</p>
      {/if}
    </section>

    {#if library.withdrawn.length}
      <section aria-labelledby="withdrawn">
        <h2 id="withdrawn">Taken back by their creators</h2>
        <p class="quiet">
          These had a report, or a level that you changed. The text is gone. This line stays for 90
          days, in case the same thing comes back.
        </p>
        <Rows label="Taken back" items={library.withdrawn}>
          {#snippet row(one)}
            <span class="item">
              {who(one.account)}
              <small>
                {why(one.reasons)}
                {#if one.corrected}Level or themes changed by an admin.{/if}
              </small>
            </span>
            <span class="when">{day(one.day)}</span>
          {/snippet}
        </Rows>
      </section>
    {/if}

    <section aria-labelledby="level">
      <h2 id="level">What the library accepts</h2>
      <p class="quiet">
        This counts for new and changed items. What is already there stays. Stories that nobody
        publishes are not affected.
      </p>
      <OptionCards label="Highest level" options={levels} bind:value={level} onchange={setLevel} />
    </section>
  {:else if !loading.problem}
    <p>Opening…</p>
  {/if}
{/if}

<Dialog
  title={messages ? "Read these messages?" : "Read this private share?"}
  open={asking === "read"}
  onclose={() => asking === "read" && (asking = subject = undefined)}
>
  <p>
    {messages
      ? "People wrote these in a story that they play together, and one of them reported them."
      : "Someone wrote this for one other person, who reported it."} It may be upsetting. It opens as plain
    text, and pictures stay closed until you open them.
  </p>
  <p>Other admins are told that you read it, but not what is in it.</p>
  {#snippet actions()}
    <Button onclick={() => (asking = subject = undefined)}>Cancel</Button>
    <Button look="main" onclick={() => subject && open(subject)}>Read it</Button>
  {/snippet}
</Dialog>

<Dialog
  title="Close this report?"
  open={asking === "close"}
  onclose={() => asking === "close" && (asking = undefined)}
>
  <p>
    This deletes your copy of {messages ? "the messages" : "the share"} for good, so nobody can read
    it here again. If you may still
    need it, leave the report open.
  </p>
  {#snippet actions()}
    <Button onclick={() => (asking = undefined)}>Leave it open</Button>
    <Button
      look="danger"
      onclick={() =>
        run(async () => {
          if (share) await api.closeShare(share.id);
          else if (messages) await api.closeMessages(messages.report);
        }, "The report is closed.")}
      >Close and delete</Button
    >
  {/snippet}
</Dialog>

<Dialog
  title="Take it down?"
  open={asking === "take-down"}
  onclose={() => asking === "take-down" && (asking = undefined)}
>
  <form {id} onsubmit={takeDown}>
    <p>
      “{item?.entry.name}” leaves the library with its pictures, for good. Its creator sees the
      reason. Copies that people have made stay with them.
    </p>
    <Select label="Reason" options={reasons} bind:value={reason} />
  </form>
  {#snippet actions()}
    <Button onclick={() => (asking = undefined)}>Cancel</Button>
    <Button look="danger" type="submit" form={id}>Take it down</Button>
  {/snippet}
</Dialog>

{#if asking === "correct" && item}
  <CorrectForm
    {item}
    {revision}
    onclose={() => (asking = undefined)}
    saved={async () => {
      toast("Its level is changed. The report is still open.");
      const now = item.entry.id;
      await load();
      const same = library?.reported.find(({ entry }) => entry.id === now);
      if (same) subject = { item: same };
    }}
  />
{/if}

<style>
  section,
  .top,
  form {
    display: grid;
    gap: 14px;
  }
  .top {
    justify-items: start;
  }
  h1 {
    overflow-wrap: anywhere;
  }
  .both {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
  .all {
    display: grid;
    flex-basis: 100%;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .all li {
    display: flex;
    align-items: center;
    gap: 16px;
  }
  .item {
    display: grid;
    flex: 1;
    min-width: 60%;
    gap: 2px;
  }
  small,
  .quiet {
    color: var(--mut);
  }
  small {
    font-size: 0.875rem;
  }
</style>
