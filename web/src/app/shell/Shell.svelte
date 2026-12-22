<script lang="ts">
  import { onDestroy, tick } from "svelte";
  import Button from "../../ui/Button.svelte";
  import Frame from "../../ui/Frame.svelte";
  import type { NavItem } from "../../ui/nav";
  import Toasts from "../../ui/Toasts.svelte";
  import { toasts } from "../../ui/toasts.svelte.ts";
  import { address, screenAt } from "./address";
  import { type Inside, screens } from "./screens";
  import Settings from "./Settings.svelte";
  import Start from "./Start.svelte";

  let inside: Inside = $props();
  const { begin: Begin, play: Play, write: Write, services: Services } = screens;

  // A toast can name something from a story, and it outlives this part of the
  // page. The first call is for one that came after the vault had locked.
  const clearToast = () => (toasts.now = undefined);
  clearToast();
  onDestroy(clearToast);

  let screen = $state.raw(screenAt(location.hash));

  const items: NavItem[] = [
    { id: "start", label: "Stories", icon: "stories", href: address.start },
    ...(Services
      ? [{ id: "services", label: "AI services", icon: "key", href: address.services } as const]
      : []),
    { id: "settings", label: "Settings", icon: "settings", href: address.settings },
  ];

  /** No story's title, because the browser keeps page titles in its history. */
  const titles = {
    start: "Your stories",
    begin: "Begin a story",
    play: "Story",
    write: "Story",
    services: "AI services",
    settings: "Settings",
    missing: "Not found",
  } satisfies Record<typeof screen.name, string>;

  const playing = $derived(Play !== undefined && screen.name === "play");
  const writing = $derived(Write !== undefined && screen.name === "write");
  const current = $derived(playing || writing || screen.name === "begin" ? "start" : screen.name);

  async function moved() {
    screen = screenAt(location.hash);
    await tick();
    // As after loading a page: from the top, and read from there.
    const main = document.querySelector("main");
    main?.scrollTo(0, 0);
    main?.focus({ preventScroll: true });
  }
</script>

<svelte:head><title>{titles[screen.name]} · InnKeeper</title></svelte:head>
<svelte:window onhashchange={moved} />

<Frame {items} {current} slim={playing || writing} bare={playing || writing} alone={playing}>
  {#if screen.name === "start"}<Start {...inside} />
  {:else if screen.name === "settings"}<Settings {...inside} />
  {:else if screen.name === "services" && Services}<Services {...inside} />
  {:else if screen.name === "begin" && Begin}
    {#key screen.scene}<Begin {...inside} scene={screen.scene} />{/key}
  {:else if screen.name === "play" && Play}
    {#key screen.story}<Play {...inside} story={screen.story} />{/key}
  {:else if screen.name === "write" && Write}
    {#key screen.story}<Write {...inside} story={screen.story} />{/key}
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
  .missing {
    display: grid;
    gap: 16px;
  }
</style>
