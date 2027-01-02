<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from "svelte";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Frame from "../../ui/Frame.svelte";
  import type { NavItem } from "../../ui/nav";
  import Toasts from "../../ui/Toasts.svelte";
  import { toasts } from "../../ui/toasts.svelte.ts";
  import { AccountNews, nameThisDevice, Security, sessionEnded, signOut, vaultMoved } from "../account";
  import { keepCount } from "../ai/uses.svelte";
  import Keeper from "../assistant/Keeper.svelte";
  import { keepTrash } from "../characters/trash/keeping";
  import { Data, type Problem } from "../data";
  import { isFollowed, putAside } from "../share/link.svelte";
  import { invited, isInvited, putInviteAside } from "../together/link.svelte";
  import { Taste } from "../taste/taste.svelte";
  import { isNew, WORTH } from "../worth/seen.svelte";
  import { address, screenAt } from "./address";
  import Changed from "./clash/Changed.svelte";
  import { Conflicts } from "./clash/conflicts.svelte";
  import { type Inside, screens } from "./screens";
  import Settings from "./Settings.svelte";
  import Start from "../home/Start.svelte";
  import SyncNotice from "./SyncNotice.svelte";
  import { Leaving, somethingTyped } from "./unsent.svelte";

  let { account, vault }: Omit<Inside, "data"> = $props();
  let data = $state.raw<Data>();
  let conflicts = $state.raw<Conflicts>();
  let problem = $state.raw<Problem | null>(null);
  let undeletable = $state(0);
  let failed = $state(false);
  let slow = $state(false);

  onMount(() => {
    let gone = false;
    let stopCount = () => {};
    let stopTrash = () => {};
    const wait = setTimeout(() => (slow = true), 4000);
    Data.open({ user: account.user, vault }).then(
      (opened) => {
        if (gone) return opened.close();
        // The page can close in between.
        const count = () =>
          void opened.undeletable().then(
            (ids) => (undeletable = ids.length),
            () => {},
          );
        count();
        opened.subscribe(() => {
          problem = opened.problem;
          count();
          if (problem === "unauthorized") void sessionEnded();
          if (problem === "conflict") void vaultMoved();
        });
        opened.start();
        data = opened;
        conflicts = new Conflicts(opened);
        stopCount = keepCount(opened);
        stopTrash = keepTrash(opened);
        // Only a name in a list, so a failure can wait for the next time.
        nameThisDevice(opened).catch(() => {});
      },
      // Locked in the meantime, or the browser allows no storage.
      () => (failed = !vault.locked),
    );
    return () => {
      gone = true;
      clearTimeout(wait);
      stopCount();
      stopTrash();
      conflicts?.close();
      data?.close();
    };
  });
  const inside = $derived(data && { account, vault, data });
  const {
    begin: Begin,
    new: NewStory,
    bring: Bring,
    play: Play,
    write: Write,
    collection: Collection,
    trash: TrashPage,
    change: Change,
    somebody: Somebody,
    likes: Likes,
    taste: TastePage,
    tired: TiredPage,
    levels: LevelsPage,
    close: MenuPage,
    closeHere: HerePage,
    worth: WorthPage,
    followed: Followed,
    library: Library,
    map: StoryMap,
    mindmap: MindMap,
    services: Services,
    share: Share,
    together: Together,
    invited: Invited,
    joined: Joined,
    seat: Seat,
    last: LastStory,
  } = screens;

  // A toast can name something from a story, and it outlives this part of the
  // page. The first call is for one that came after the vault had locked.
  const clearToast = () => (toasts.now = undefined);
  clearToast();
  onDestroy(clearToast);

  let screen = $state.raw(screenAt(location.hash));
  /** The story that is being played, also while its map lies over it. A reply goes on
   * being written there, and the way back leads to the same spot. */
  let played = $state(untrack(() => (screen.name === "play" ? screen.story : undefined)));

  const items: NavItem[] = [
    { id: "start", label: "Home", icon: "stories", href: address.start },
    ...(Library ? [{ id: "library", label: "Find", icon: "browse", href: address.library } as const] : []),
    ...(Collection
      ? [{ id: "collection", label: "Yours", icon: "library", href: address.collection } as const]
      : []),
    { id: "settings", label: "Settings", icon: "settings", href: address.settings },
  ];

  const taste = $derived(data && new Taste(data));
  $effect(() => {
    const now = taste;
    return () => now?.close();
  });

  /** No story's title, because the browser keeps page titles in its history. */
  const titles = {
    start: "Your stories",
    begin: "Begin a story",
    new: "A new story",
    bring: "Bring in a chat",
    play: "Story",
    write: "Story",
    together: "Play it with others",
    joined: "Story",
    seat: "Story",
    map: "Map",
    mindmap: "Mind map",
    sceneMap: "Map",
    changed: "Changed in two places",
    collection: "Yours",
    trash: "Trash can",
    somebody: "Somebody new",
    change: "Yours",
    likes: "Yours",
    taste: "Your taste",
    tired: "Words you’re tired of",
    levels: "SFW, NSFW and Edge",
    close: "Settings",
    closeHere: "Story",
    worth: "Worth a look",
    share: "Share with one person",
    library: "Library",
    services: "AI services",
    settings: "Settings",
    security: "Security",
    missing: "Not found",
  } satisfies Record<typeof screen.name, string>;

  const asked = $derived(Invited !== undefined && isInvited());
  const arrived = $derived(asked || (Followed !== undefined && isFollowed()));
  const seated = $derived(Seat !== undefined && screen.name === "seat" && !arrived);
  const playing = $derived((Play !== undefined && screen.name === "play" && !arrived) || seated);
  /** A map of the places, or of who belongs to whom. */
  const mapping = $derived(
    ((StoryMap !== undefined && (screen.name === "map" || screen.name === "sceneMap")) || (MindMap !== undefined && screen.name === "mindmap")) && !arrived,
  );
  const writing = $derived(Write !== undefined && screen.name === "write" && !arrived);
  /** It uses the whole window, and says itself what stands in the way of saving. */
  const full = $derived(playing || writing || mapping);
  const worth = $derived(taste !== undefined && isNew(taste.waiting));
  // In a story it has a dot of its own, and Home says it in words. There is never more than one.
  const atHome = $derived(screen.name === "start" && !arrived);
  const dotted = $derived(
    items.map((item) => (item.id === "settings" && worth && !full && !atHome ? { ...item, dot: WORTH } : item)),
  );
  const current = $derived.by(() => {
    if (arrived) return "";
    if (["trash", "somebody", "change", "likes", "sceneMap"].includes(screen.name)) return "collection";
    if (screen.name === "closeHere" || (screen.name === "worth" && screen.story)) return "start";
    if (screen.name === "share") return screen.what === "story" ? "start" : "collection";
    if (screen.name === "mindmap") return played ? "start" : "collection";
    const inStories = ["begin", "new", "bring", "changed", "together", "joined"].includes(screen.name);
    if (full || inStories) return "start";
    return ["security", "services", "taste", "tired", "levels", "close", "worth"].includes(screen.name) ? "settings" : screen.name;
  });

  const has = (name: typeof screen.name) =>
    ["start", "settings", "security"].includes(name) || (name === "sceneMap" ? "map" : name) in screens;

  const leaving = new Leaving();
  onDestroy(() => leaving.close());
  // The browser asks in its own words. It shows them only for a real page load.
  const closing = (event: BeforeUnloadEvent) => {
    if (somethingTyped(true)) event.preventDefault();
  };

  async function moved() {
    // A private link or an invitation that was followed takes the whole page anyway.
    if (!leaving.moved(arrived)) return;
    screen = screenAt(location.hash);
    const isOver =
      (screen.name === "map" && screen.story === played) || (screen.name === "mindmap" && screen.of === played);
    if (!isOver) played = screen.name === "play" ? screen.story : undefined;
    // A link that was just followed has left the address empty.
    if (location.hash) {
      putAside();
      putInviteAside();
    }
    await tick();
    // As after loading a page: from the top, and read from there.
    const main = document.querySelector("main");
    main?.scrollTo(0, 0);
    main?.focus({ preventScroll: true });
  }
</script>

<svelte:head><title>{asked ? "Invited to play" : arrived ? "Shared with you" : titles[screen.name]} · InnKeeper</title></svelte:head>
<svelte:window onhashchange={moved} onbeforeunload={closing} />

<Frame items={dotted} {current} slim={full} bare={full} alone={playing || mapping}>
  <!-- A screen that fills the window says it in its own way. -->
  {#if data && !full}
    <div class="notices">
      <SyncNotice
        {data}
        {problem}
        {undeletable}
        clashes={screen.name === "changed" ? 0 : (conflicts?.list.length ?? 0)}
      />
      <AccountNews {account} security={address.security} />
    </div>
  {/if}
  {#if failed}
    <div class="missing">
      <h1>No room to work</h1>
      <p>
        Your browser does not let InnKeeper keep anything on this device, not even locked. Private
        windows often do that. Try a normal window, or allow storage for this address.
      </p>
      <div><Button icon="leave" onclick={signOut}>Sign out</Button></div>
    </div>
  {:else if !inside}
    <div class="missing">
      <p class={{ unseen: !slow }} role="status">Opening your stories…</p>
      {#if slow}<div><Button icon="leave" onclick={signOut}>Sign out</Button></div>{/if}
    </div>
  {:else if asked && Invited}{#key invited.link}<Invited {...inside} />{/key}
  {:else if arrived && Followed}<Followed {...inside} />
  {:else if screen.name === "start"}<Start {...inside} {worth} />
  {:else if screen.name === "settings"}<Settings {...inside} page={screen.page} />
  {:else if screen.name === "changed" && conflicts}<Changed data={inside.data} {conflicts} />
  {:else if screen.name === "collection" && Collection}<Collection {...inside} />
  {:else if screen.name === "trash" && TrashPage}<TrashPage {...inside} />
  {:else if screen.name === "security"}<Security {account} data={inside.data} {vault} back={address.settings} />
  {:else if screen.name === "library" && Library}<Library {...inside} page={screen.page} />
  {:else if screen.name === "services" && Services}<Services {...inside} />
  {:else if screen.name === "change" && Change}
    {#key screen.thing}<Change {...inside} thing={screen.thing} />{/key}
  {:else if screen.name === "somebody" && Somebody}<Somebody {...inside} />
  {:else if screen.name === "likes" && Likes}
    {#key screen.persona}<Likes {...inside} persona={screen.persona} />{/key}
  {:else if screen.name === "taste" && TastePage}<TastePage {...inside} />
  {:else if screen.name === "tired" && TiredPage}<TiredPage {...inside} />
  {:else if screen.name === "levels" && LevelsPage}<LevelsPage {...inside} />
  {:else if screen.name === "close" && MenuPage}
    {#key screen.level}<MenuPage {...inside} level={screen.level} />{/key}
  {:else if screen.name === "closeHere" && HerePage}
    {#key screen.story}<HerePage {...inside} story={screen.story} />{/key}
  {:else if screen.name === "worth" && WorthPage}
    {#key screen.story}<WorthPage {...inside} {...(screen.story && { story: screen.story })} />{/key}
  {:else if screen.name === "share" && Share}
    {#key screen.id}<Share {...inside} what={screen.what} id={screen.id} />{/key}
  {:else if screen.name === "begin" && Begin}
    {#key screen.scene}<Begin {...inside} scene={screen.scene} />{/key}
  {:else if screen.name === "new" && NewStory}
    {#key screen.having}<NewStory {...inside} {...(screen.having && { having: screen.having })} />{/key}
  {:else if screen.name === "bring" && Bring}
    <Bring {...inside} />
  {:else if screen.name === "together" && Together}
    {#key screen.story}<Together {...inside} story={screen.story} />{/key}
  {:else if screen.name === "joined" && Joined}
    {#key screen.place}<Joined {...inside} place={screen.place} />{/key}
  {:else if screen.name === "seat" && Seat}
    {#key screen.place}<Seat {...inside} place={screen.place} map={screen.map} />{/key}
  {:else if screen.name === "write" && Write}
    {#key screen.story}<Write {...inside} story={screen.story} piece={screen.piece} />{/key}
  {:else if screen.name === "sceneMap" && StoryMap}
    {#key screen.scene}<StoryMap {...inside} story={screen.scene} isScene map={screen.map} />{/key}
  {:else if (screen.name === "play" || screen.name === "map" || screen.name === "mindmap") && Play && StoryMap}
    {#if played}
      {#key played}
        <div class="played" hidden={screen.name !== "play"}>
          <Play {...inside} story={played} under={screen.name !== "play"} />
        </div>
      {/key}
    {/if}
    {#if screen.name === "map"}
      {#key screen.story}<StoryMap {...inside} story={screen.story} from={screen.from} map={screen.map} />{/key}
    {:else if screen.name === "mindmap" && MindMap}
      {#key `${screen.of} ${screen.middle}`}
        <MindMap {...inside} of={screen.of} {...(screen.middle && { middle: screen.middle })} playing={played === screen.of} />
      {/key}
    {/if}
  {:else}
    <div class="missing">
      <h1>Nothing here</h1>
      <p>This address leads nowhere. The link may be cut off or from another version.</p>
      <div><Button look="main" href={address.start}>Your stories</Button></div>
    </div>
  {/if}
  {#snippet strip()}
    <!-- Home shows the stories themselves. -->
    {#if inside && LastStory && !full && !arrived && current !== "start"}<LastStory {...inside} />{/if}
  {/snippet}
  {#snippet helper()}
    {#if data}<Keeper {data} {screen} {has} unseen={playing} lone={mapping && screen.name !== "mindmap"} />{/if}
  {/snippet}
</Frame>
<Dialog title="Leave this page?" open={!!leaving.asking} onclose={() => leaving.stay()}>
  <p>What you typed here is not saved yet. If you leave now, it is lost.</p>
  {#snippet actions()}
    <Button onclick={() => leaving.leave()}>Leave</Button>
    <Button look="main" onclick={() => leaving.stay()}>Stay here</Button>
  {/snippet}
</Dialog>
<Toasts />

<style>
  .notices {
    max-width: 1080px;
  }
  .notices > :global(*) {
    margin-bottom: 22px;
  }
  /* A picture at the top of a page reaches up by that much. */
  .notices:has(> :global(*)) {
    margin-bottom: 24px;
  }
  .played:not([hidden]) {
    display: contents;
  }
  .missing {
    display: grid;
    gap: 16px;
  }
</style>
