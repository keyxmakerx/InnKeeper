<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from "svelte";
  import Button from "../../ui/Button.svelte";
  import Frame from "../../ui/Frame.svelte";
  import type { NavItem } from "../../ui/nav";
  import Toasts from "../../ui/Toasts.svelte";
  import { toasts } from "../../ui/toasts.svelte.ts";
  import { AccountNews, nameThisDevice, Security, sessionEnded, signOut, vaultMoved } from "../account";
  import { Data, type Problem } from "../data";
  import { isFollowed, putAside } from "../share/link.svelte";
  import { address, screenAt } from "./address";
  import Changed from "./clash/Changed.svelte";
  import { Conflicts } from "./clash/conflicts.svelte";
  import { type Inside, screens } from "./screens";
  import Settings from "./Settings.svelte";
  import Start from "./Start.svelte";
  import SyncNotice from "./SyncNotice.svelte";

  let { account, vault }: Omit<Inside, "data"> = $props();
  let data = $state.raw<Data>();
  let conflicts = $state.raw<Conflicts>();
  let problem = $state.raw<Problem | null>(null);
  let undeletable = $state(0);
  let failed = $state(false);
  let slow = $state(false);

  onMount(() => {
    let gone = false;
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
        // Only a name in a list, so a failure can wait for the next time.
        nameThisDevice(opened).catch(() => {});
      },
      // Locked in the meantime, or the browser allows no storage.
      () => (failed = !vault.locked),
    );
    return () => {
      gone = true;
      clearTimeout(wait);
      conflicts?.close();
      data?.close();
    };
  });
  const inside = $derived(data && { account, vault, data });
  const {
    begin: Begin,
    play: Play,
    write: Write,
    collection: Collection,
    change: Change,
    followed: Followed,
    library: Library,
    map: StoryMap,
    services: Services,
    share: Share,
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
    { id: "start", label: "Stories", icon: "stories", href: address.start },
    ...(Collection
      ? [{ id: "collection", label: "Collection", icon: "people", href: address.collection } as const]
      : []),
    ...(Library
      ? [{ id: "library", label: "Library", icon: "library", href: address.library } as const]
      : []),
    { id: "settings", label: "Settings", icon: "settings", href: address.settings },
  ];

  /** No story's title, because the browser keeps page titles in its history. */
  const titles = {
    start: "Your stories",
    begin: "Begin a story",
    play: "Story",
    write: "Story",
    map: "Map",
    changed: "Changed in two places",
    collection: "Your collection",
    change: "Your collection",
    share: "Share with one person",
    library: "Library",
    services: "AI services",
    settings: "Settings",
    security: "Security",
    missing: "Not found",
  } satisfies Record<typeof screen.name, string>;

  const arrived = $derived(Followed !== undefined && isFollowed());
  const playing = $derived(Play !== undefined && screen.name === "play" && !arrived);
  const mapping = $derived(StoryMap !== undefined && screen.name === "map" && !arrived);
  const writing = $derived(Write !== undefined && screen.name === "write" && !arrived);
  /** It uses the whole window, and says itself what stands in the way of saving. */
  const full = $derived(playing || writing || mapping);
  const current = $derived.by(() => {
    if (arrived) return "";
    if (screen.name === "change") return "collection";
    if (screen.name === "share") return screen.what === "story" ? "start" : "collection";
    if (full || screen.name === "begin" || screen.name === "changed") return "start";
    return screen.name === "security" || screen.name === "services" ? "settings" : screen.name;
  });

  async function moved() {
    screen = screenAt(location.hash);
    const isOver = screen.name === "map" && screen.story === played;
    if (!isOver) played = screen.name === "play" ? screen.story : undefined;
    // A link that was just followed has left the address empty.
    if (location.hash) putAside();
    await tick();
    // As after loading a page: from the top, and read from there.
    const main = document.querySelector("main");
    main?.scrollTo(0, 0);
    main?.focus({ preventScroll: true });
  }
</script>

<svelte:head><title>{arrived ? "Shared with you" : titles[screen.name]} · InnKeeper</title></svelte:head>
<svelte:window onhashchange={moved} />

<Frame {items} {current} slim={full} bare={full} alone={playing || mapping}>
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
  {:else if arrived && Followed}<Followed {...inside} />
  {:else if screen.name === "start"}<Start {...inside} />
  {:else if screen.name === "settings"}<Settings {...inside} />
  {:else if screen.name === "changed" && conflicts}<Changed data={inside.data} {conflicts} />
  {:else if screen.name === "collection" && Collection}<Collection {...inside} />
  {:else if screen.name === "security"}<Security {account} data={inside.data} {vault} back={address.settings} />
  {:else if screen.name === "library" && Library}<Library {...inside} page={screen.page} />
  {:else if screen.name === "services" && Services}<Services {...inside} />
  {:else if screen.name === "change" && Change}
    {#key screen.thing}<Change {...inside} thing={screen.thing} />{/key}
  {:else if screen.name === "share" && Share}
    {#key screen.id}<Share {...inside} what={screen.what} id={screen.id} />{/key}
  {:else if screen.name === "begin" && Begin}
    {#key screen.scene}<Begin {...inside} scene={screen.scene} />{/key}
  {:else if screen.name === "write" && Write}
    {#key screen.story}<Write {...inside} story={screen.story} piece={screen.piece} />{/key}
  {:else if (screen.name === "play" || screen.name === "map") && Play && StoryMap}
    {#if played}
      {#key played}
        <div class="played" hidden={screen.name === "map"}>
          <Play {...inside} story={played} under={screen.name === "map"} />
        </div>
      {/key}
    {/if}
    {#if screen.name === "map"}
      {#key screen.story}<StoryMap {...inside} story={screen.story} />{/key}
    {/if}
  {:else}
    <div class="missing">
      <h1>Nothing here</h1>
      <p>This address leads nowhere. The link may be cut off or from another version.</p>
      <div><Button look="main" href={address.start}>Your stories</Button></div>
    </div>
  {/if}
</Frame>
<Toasts />

<style>
  .notices {
    max-width: 1080px;
  }
  .notices > :global(*) {
    margin-bottom: 22px;
  }
  .played:not([hidden]) {
    display: contents;
  }
  .missing {
    display: grid;
    gap: 16px;
  }
</style>
