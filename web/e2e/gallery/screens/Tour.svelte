<script lang="ts">
  import type { Snippet } from "svelte";
  import Frame from "../../../src/ui/Frame.svelte";
  import type { NavItem } from "../../../src/ui/nav";
  import Segments from "../../../src/ui/Segments.svelte";
  import Toasts from "../../../src/ui/Toasts.svelte";
  import Ended from "./Ended.svelte";
  import Invite from "./Invite.svelte";
  import Join from "./Join.svelte";
  import Map from "./Map.svelte";
  import Shapes from "./Shapes.svelte";
  import Together from "./Together.svelte";

  /** The map and playing together, for somebody who sees them for the first time. It opens on a finished map. */
  type View = { id: string; label: string; about: string; bare: boolean; show: Snippet };
  const tabs = $derived<{ name: string; views: View[] }[]>([
    {
      name: "Map",
      views: [
        { id: "map", label: "Drawn", about: "A town, as your character knows it. Tap a place.", bare: true, show: drawn },
        { id: "map-solid", label: "3D", about: "The same town in 3D. Two fingers turn it.", bare: true, show: solid },
        { id: "map-picture", label: "Painted", about: "The same town on a picture from an AI.", bare: true, show: picture },
      ],
    },
    {
      name: "Change it",
      views: [
        { id: "change", label: "Add", about: "Tap something to move it, or tap Add.", bare: true, show: change },
        { id: "paint", label: "Paint", about: "One finger lays trees, ground or colour.", bare: true, show: paint },
        { id: "things", label: "Things", about: "The first 30 things you can put on it.", bare: false, show: things },
      ],
    },
    {
      name: "Buildings",
      views: [
        { id: "building", label: "Drawn", about: "A map can be a building with several floors.", bare: true, show: floors },
        { id: "building-solid", label: "3D", about: "The same building in 3D.", bare: true, show: inside },
      ],
    },
    {
      name: "Together",
      views: [
        { id: "together", label: "Everyone in one place", about: "Friends play in one story.", bare: true, show: together },
        { id: "together-apart", label: "The group splits up", about: "Go along, or stay where you are.", bare: true, show: together },
        { id: "together-covered", label: "A scene you missed", about: "It stays covered until you open it.", bare: true, show: together },
        { id: "together-away", label: "The host is away", about: "You can write on. The characters wait.", bare: true, show: together },
        { id: "invite", label: "Inviting a friend", about: "What the host sees.", bare: false, show: invite },
        { id: "join", label: "Being invited", about: "What the friend sees.", bare: false, show: join },
        { id: "ended", label: "The end of the story", about: "Everyone can keep a copy.", bare: false, show: ended },
      ],
    },
  ]);
  const nav: NavItem[] = [
    { id: "stories", label: "Stories", icon: "stories", href: "#map" },
    { id: "people", label: "Characters", icon: "people", href: "#map" },
    { id: "library", label: "Library", icon: "library", href: "#map" },
    { id: "settings", label: "Settings", icon: "settings", href: "#map" },
  ];
  const all = $derived(tabs.flatMap((tab) => tab.views));
  const read = () => location.hash.slice(1);
  let page = $state(read());
  const now = $derived(all.find((one) => one.id === page) ?? all[0]!);
  const tab = $derived(tabs.find((one) => one.views.includes(now))!);
  const go = (id: string) => (location.hash = id);
</script>

{#snippet drawn()}<Map />{/snippet}
{#snippet solid()}<Map look="solid" />{/snippet}
{#snippet picture()}<Map look="picture" />{/snippet}
{#snippet change()}<Map editing />{/snippet}
{#snippet paint()}<Map editing painting />{/snippet}
{#snippet things()}<Shapes />{/snippet}
{#snippet floors()}<Map on="school" />{/snippet}
{#snippet inside()}<Map on="school" look="solid" />{/snippet}
{#snippet together()}<Together now={(now.id.slice(9) || "here") as "here"} />{/snippet}
{#snippet invite()}<Invite />{/snippet}
{#snippet join()}<Join />{/snippet}
{#snippet ended()}<Ended />{/snippet}

<svelte:window onhashchange={() => (page = read())} />

<div class="tour">
  <nav aria-label="What to look at">
    {#each tabs as one (one.name)}<a href="#{one.views[0]!.id}" aria-current={one === tab ? "page" : undefined}>{one.name}</a>{/each}
  </nav>
  <section class="which" aria-label="What this is">
    <p>{now.about}</p>
    {#if tab.views.length > 3}
      <select aria-label="Which part" value={now.id} onchange={(event) => go(event.currentTarget.value)}>
        {#each tab.views as { id, label } (id)}<option value={id}>{label}</option>{/each}
      </select>
    {:else}
      {#key tab.name}<Segments label="Which one" options={tab.views.map(({ id, label }) => ({ value: id, label }))} bind:value={() => now.id, go} />{/key}
    {/if}
  </section>
  <div class="hold">
    {#key now.id}<Frame items={nav} current="stories" slim={now.bare} bare={now.bare} alone>{@render now.show()}</Frame>{/key}
  </div>
</div>
<Toasts />

<style>
  .tour { display: flex; flex-direction: column; height: 100svh; }
  nav { display: flex; background: var(--wine); }
  nav a { flex: 1 1 auto; display: grid; place-items: center; min-height: 48px; padding: 0 8px; border-bottom: 3px solid #0000; color: var(--onwine); font: 600 18px/1 var(--head); text-decoration: none; white-space: nowrap; }
  nav a[aria-current] { border-color: var(--lamplight); color: #fff; }
  nav a:focus-visible { outline-color: #fff; outline-offset: -4px; }
  .which { display: flex; align-items: center; justify-content: space-between; gap: 6px 12px; min-height: 58px; padding: 7px 14px; border-bottom: 1px solid var(--line); background: var(--panel); }
  .which p { flex: 1 1 0; min-width: 0; font-size: 15px; line-height: 1.25; }
  .which :global(fieldset) { flex: none; }
  .which :global(fieldset span) { padding: 4px 11px; }
  select { flex: none; max-width: 58%; min-height: 44px; padding: 0 10px; border: 1.5px solid var(--edge); border-radius: var(--r); background: var(--field); color: inherit; font: 600 15px/1.2 var(--ui); }
  /* The `Frame` fills it, in place of the window. */
  .hold { contain: layout; flex: 1; min-height: 0; }
  @media (min-width: 900px) { nav a { flex: none; padding: 0 26px; } .which { justify-content: start; gap: 20px; } .which p { flex: none; } .which > :global(:last-child) { order: -1; } }
</style>
