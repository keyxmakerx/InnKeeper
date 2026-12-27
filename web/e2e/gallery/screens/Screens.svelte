<script lang="ts">
  import type { Component } from "svelte";
  import Frame from "../../../src/ui/Frame.svelte";
  import Helper from "../../../src/ui/Helper.svelte";
  import Icon from "../../../src/ui/Icon.svelte";
  import type { NavItem } from "../../../src/ui/nav";
  import { showTheme } from "../../../src/ui/theme";
  import Toasts from "../../../src/ui/Toasts.svelte";
  import Assistant from "./Assistant.svelte";
  import Beside from "./Beside.svelte";
  import Book from "./Book.svelte";
  import Browse from "./Browse.svelte";
  import Clash from "./Clash.svelte";
  import Clothes from "./Clothes.svelte";
  import { faces, items as things, lantern } from "./data";
  import Ended from "./Ended.svelte";
  import Invite from "./Invite.svelte";
  import Item from "./Item.svelte";
  import Join from "./Join.svelte";
  import Map from "./Map.svelte";
  import Moving from "./Moving.svelte";
  import Paint from "./Paint.svelte";
  import Personas from "./Personas.svelte";
  import Publish from "./Publish.svelte";
  import Receive from "./Receive.svelte";
  import Remember from "./Remember.svelte";
  import Stored from "./Stored.svelte";
  import Shapes from "./Shapes.svelte";
  import Safety from "./Safety.svelte";
  import Scribe from "./Scribe.svelte";
  import Sent from "./Sent.svelte";
  import { pictures } from "./art/maps";
  import painted from "./art/map.webp";
  import Share from "./Share.svelte";
  import Together from "./Together.svelte";
  import Uses from "./Uses.svelte";

  /** Only the newest ones. */
  let { fresh = false }: { fresh?: boolean } = $props();

  const nav: NavItem[] = [
    { id: "stories", label: "Stories", icon: "stories", href: "#list" },
    { id: "people", label: "Characters", icon: "people", href: "#assistant" },
    { id: "library", label: "Library", icon: "library", href: "#library" },
    { id: "settings", label: "Settings", icon: "settings", href: "#security" },
  ];
  type Screen = { id: string; title: string; about: string; at: string; src: string; tall?: boolean; full?: boolean };
  const newest: Screen[] = [
    { id: "map-drawn", title: "Map 1: drawn", about: "Flat, and the usual one. Draws itself from the story.", at: "stories", src: pictures.drawn, full: true },
    { id: "map-solid", title: "Map 2: 3D", about: "The same map in plain shapes. “…” has more detail.", at: "stories", src: pictures.solid, full: true },
    { id: "map-picture", title: "Map 3: painted", about: "A picture from your picture AI under the places. This one is a stand-in I drew.", at: "stories", src: painted, full: true },
    { id: "map-change", title: "Change a map", about: "Tap something, add something, paint, or say it in words.", at: "stories", src: pictures.change, full: true },
    { id: "map-paint", title: "Paint a map", about: "Things, ground or colour, with one finger. Two fingers move the map.", at: "stories", src: pictures.paint, full: true },
    { id: "map-shapes", title: "Things for a map", about: "The first 30, each drawn flat, in 3D and in detailed 3D.", at: "stories", src: pictures.things },
    { id: "map-floors", title: "A building with floors", about: "A school, only as an example. You draw your own.", at: "stories", src: pictures.floors, full: true },
    { id: "map-floors-solid", title: "The same building in 3D", about: "Low walls, a raised platform, and the floor below.", at: "stories", src: pictures.inside, full: true },
    { id: "map-desert", title: "Another theme: desert", about: "The same town. Every colour and shape can be changed.", at: "stories", src: pictures.desert, full: true },
    { id: "map-city", title: "Another theme: modern city", about: "The same town again, in 3D.", at: "stories", src: pictures.city, full: true },
    { id: "map-world", title: "Maps inside maps", about: "The world, a town in it, an inn in the town.", at: "stories", src: pictures.world, full: true },
    { id: "map-everyone", title: "The map with “Show everyone” on", about: "Dotted faces are those Mara doesn’t know about.", at: "stories", src: faces.osric.src, tall: true, full: true },
    { id: "moving", title: "Moving around while you play", about: "Tap the place under the title, then “Go there”.", at: "stories", src: faces.wren.src, tall: true, full: true },
    { id: "invite", title: "Inviting others into a story", about: "Who asks to join, a link for one person, and what they will see.", at: "stories", src: lantern.src },
    { id: "join", title: "Being invited", about: "What you agree to, whom you bring, and the code you compare.", at: "stories", src: things[14]!.src! },
    { id: "together", title: "Playing together", about: "Who is here, who is writing. Tap the people at the top.", at: "stories", src: faces.tam.src, tall: true, full: true },
    { id: "together-covered", title: "A scene you weren’t in", about: "Covered for the suspense. A tap opens it.", at: "stories", src: faces.ivo.src, tall: true, full: true },
    { id: "together-apart", title: "When the group splits up", about: "Juno took everybody along. Tap “Stay here” and see what happens.", at: "stories", src: faces.tamsin.src, tall: true, full: true },
    { id: "together-away", title: "When the host is away", about: "You can go on writing. The characters wait.", at: "stories", src: faces.tamsin.src, tall: true, full: true },
    { id: "together-left", title: "After somebody has left", about: "Writing opens again once the host is back.", at: "stories", src: faces.tamsin.src, tall: true, full: true },
    { id: "together-asks", title: "When the host picks another AI", about: "It reads nothing of the story until everybody said yes.", at: "stories", src: faces.maren.src, tall: true, full: true },
    { id: "together-host", title: "As the host", about: "Take somebody out, or end it for everyone.", at: "stories", src: faces.tamsin.src, tall: true, full: true },
    { id: "ended", title: "The end of a shared story", about: "Everyone can keep a copy of what they could read.", at: "stories", src: things[3]!.src! },
  ];
  const older: Screen[] = [
    { id: "beside", title: "Talking about the story", about: "Two places to write, what was agreed, and who hears it.", at: "stories", src: faces.ivo.src, tall: true },
    { id: "uses", title: "How much of an AI service is used", about: "One line for each. A tap shows the rest.", at: "settings", src: things[12]!.src! },
    { id: "library", title: "The library", about: "Browse and search what others published, and choose what you want to see.", at: "library", src: things[5]!.src! },
    { id: "item-circus", title: "One thing in it", about: "What it is, who is in it, making it yours, updates and reports.", at: "library", src: things[0]!.src! },
    { id: "gate-manor", title: "Something you chose not to see", about: "What a link to it shows first.", at: "library", src: things[9]!.src! },
    { id: "publish", title: "Publishing", about: "Exactly what others will see, its level, and what stays with you.", at: "library", src: things[3]!.src! },
    { id: "share", title: "Sharing with one person", about: "A link that opens once.", at: "stories", src: lantern.src },
    { id: "receive", title: "Getting something shared", about: "What the other person sees.", at: "stories", src: things[14]!.src! },
    { id: "assistant", title: "The assistant", about: "Finds things and writes drafts with you. Try “Make a character with me”.", at: "people", src: faces.keeper.src, tall: true },
    { id: "pictures", title: "Pictures by AI", about: "A portrait, a place or this moment. Or a picture of your own.", at: "people", src: faces.mirelle.src, tall: true },
    { id: "memory", title: "What is remembered", about: "Tap a face to see what they know.", at: "stories", src: faces.ivo.src, tall: true },
    { id: "scribe", title: "What was written down after a reply", about: "One small line. A tap shows it all, with Undo.", at: "stories", src: faces.wren.src, tall: true },
    { id: "scribe-history", title: "What the Scribe changed", about: "By date, and what it wasn’t sure about.", at: "stories", src: faces.ivo.src, tall: true },
    { id: "personas", title: "Playing several characters", about: "Tap your face in the message box to switch.", at: "stories", src: faces.maren.src, tall: true },
    { id: "security", title: "Security", about: "Everything that opens your stories, and where you are signed in.", at: "settings", src: things[12]!.src! },
    { id: "conflict", title: "Changed in two places", about: "When your phone and computer disagree.", at: "stories", src: faces.wren.src, tall: true },
    { id: "sent", title: "What will be sent", about: "Everything an AI is told for one reply, and what stays out.", at: "stories", src: lantern.src },
    { id: "ledger", title: "The Ledger, with outfits and numbers", about: "Open someone, then “Outfits” under Clothing. Or add a line that holds a number.", at: "stories", src: faces.wren.src, tall: true },
    { id: "clothes", title: "Clothes on a character’s page", about: "Outfits by name, and how someone begins a new story.", at: "people", src: faces.wren.src, tall: true },
  ];
  const all = $derived(fresh ? newest : [...newest, ...older]);
  const simple: Record<string, Component> = { "map-shapes": Shapes, invite: Invite, join: Join, ended: Ended, moving: Moving, library: Browse, publish: Publish, share: Share, receive: Receive, assistant: Assistant, pictures: Paint, memory: Remember, personas: Personas, scribe: Scribe, security: Safety, conflict: Clash, sent: Sent, ledger: Book, clothes: Clothes, beside: Beside, uses: Uses };

  const read = () => decodeURIComponent(location.hash.slice(1)) || "list";
  let page = $state(read());
  let dark = $state(matchMedia("(prefers-color-scheme: dark)").matches);
  let helping = $state(false);
  const item = $derived(things.find((one) => page === `item-${one.id}` || page === `gate-${one.id}`));
  const at = $derived(all.findIndex((one) => one.id === page || (one.id.startsWith("item") && item)));
  const now = $derived(all[at] ?? (page.startsWith("creator-") || page === "map-big" || page.startsWith("map-laid") || page.startsWith("map-usual") || page.startsWith("map-shapes") || page.startsWith("stored") || page === "map-floors-change" ? all[0] : undefined));
  const Shown = $derived(simple[page.startsWith("map-shapes") ? "map-shapes" : page]);
  const full = $derived(page === "personas" || page === "scribe" || !!now?.full);
  const map = $derived(({
    "map-picture": { look: "picture" }, "map-drawn": { look: "drawn" }, "map-solid": { look: "solid" }, "map-everyone": { look: "drawn", everyone: true },
    "map-change": { look: "drawn", editing: true }, "map-paint": { look: "drawn", editing: true, painting: true }, "map-floors": { look: "drawn", on: "school" }, "map-floors-solid": { look: "solid", on: "school" }, "map-floors-change": { look: "drawn", on: "school", editing: true },
    "map-world": { look: "drawn", on: "world" }, "map-desert": { look: "drawn", theme: "desert" }, "map-city": { look: "solid", theme: "city" }, "map-usual": { look: "solid", large: "usual" }, "map-usual-flat": { look: "drawn", large: "usual" }, "map-big": { look: "solid", large: "big" }, "map-laid": { look: "solid", large: "laid" }, "map-laid-flat": { look: "drawn", large: "laid" },
  } as const)[page]);
  const together = $derived(page.startsWith("together") ? ((page.slice(9) || "here") as "here") : undefined);
</script>

<svelte:window onhashchange={() => { page = read(); helping = false; document.querySelector("main")?.scrollTo(0, 0); }} />

{#if now}
  <nav class="tool" aria-label="Preview">
    <a href="#list"><Icon name="back" size={16} />All screens</a>
    <span>{Math.max(at, 0) + 1} of {all.length}</span>
    <button type="button" aria-label={dark ? "Light" : "Dark"} onclick={() => { dark = !dark; showTheme(dark ? "dark" : "light"); }}><Icon name={dark ? "flame" : "moon"} size={17} /></button>
    <a href="#{all[(Math.max(at, 0) + 1) % all.length]!.id}">Next<Icon name="next" size={16} /></a>
  </nav>
  <div class="hold">
    {#key page}
      <Frame items={nav} current={now.at} slim={full} bare={full} alone={full}>
        {#snippet helper()}{#if page !== "assistant" && !full}<Helper title="Keeper" bind:open={helping}><p>The assistant has a screen of its own in this preview.</p></Helper>{/if}{/snippet}
        {#if item}<Item {item} gate={page.startsWith("gate")} />
        {:else if page.startsWith("creator-")}<Browse by={page.slice(8)} />
        {:else if page === "scribe-history"}<Remember scribe />
        {:else if page.startsWith("stored")}<Stored theme={page.includes("city") ? "modern city" : "countryside"} inn={page.includes("inn")} look={page.includes("solid") ? "solid" : "drawn"} editing={page.includes("change") || page.includes("paint")} painting={page.includes("paint")} />
        {:else if map}<Map {...map} />
        {:else if together}<Together now={together} />
        {:else if Shown}<Shown />{/if}
      </Frame>
    {/key}
  </div>
{:else}
  <main class="list">
    <h1>{fresh ? "Three maps, and playing together" : "Every screen that had no picture yet"}</h1>
    <p>Tap one and try it. The buttons work, the people and stories are made up, and nothing you type goes anywhere.</p>
    {#if fresh}<p><b>Early draft.</b> Still to come: more things to put on a map, your own 3D shapes, and the full round of tests.</p>{/if}
    <ul>
      {#each all as one (one.id)}
        <li><a href="#{one.id}"><img src={one.src} alt="" class={{ tall: one.tall }} /><span><b>{one.title}</b>{one.about}</span></a></li>
      {/each}
    </ul>
  </main>
{/if}
<Toasts />

<style>
  .tool { display: flex; align-items: center; gap: 12px; height: 44px; padding: 0 12px; background: #000; color: #fff; font-size: 14px; }
  .tool a, .tool button { display: flex; align-items: center; gap: 5px; min-height: 44px; padding: 0 4px; color: #fff; text-decoration: none; font-weight: 600; }
  .tool span { margin: 0 auto; opacity: 0.75; }
  .tool :focus-visible { outline-color: #fff; outline-offset: -3px; }
  /* A `Frame` fills it, in place of the window. */
  .hold { contain: layout; height: calc(100svh - 44px); }
  .list { max-width: 900px; margin: 0 auto; padding: 36px 18px 60px; }
  .list p { max-width: 56ch; margin: 10px 0 24px; }
  ul { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 6px 30px; }
  li a { display: flex; align-items: center; gap: 16px; min-height: 96px; color: var(--mut); line-height: 1.35; text-decoration: none; font-size: 15px; }
  li a:hover b { text-decoration: underline 1px; text-underline-offset: 3px; }
  li img { flex: none; width: 112px; height: 70px; border-radius: 4px; }
  li img.tall { width: 66px; height: 76px; margin: 0 23px; border-radius: 60px 60px 4px 4px; object-position: 50% 0; }
  b { display: block; color: var(--ink); font: 700 21px/1.15 var(--head); }
  @media (max-width: 640px) { ul { grid-template-columns: minmax(0, 1fr); } }
</style>
