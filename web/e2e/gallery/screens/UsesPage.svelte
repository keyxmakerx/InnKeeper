<script lang="ts">
  import Frame from "../../../src/ui/Frame.svelte";
  import IconButton from "../../../src/ui/IconButton.svelte";
  import type { NavItem } from "../../../src/ui/nav";
  import Segments from "../../../src/ui/Segments.svelte";
  import { showTheme } from "../../../src/ui/theme";
  import Toasts from "../../../src/ui/Toasts.svelte";
  import TopFrame from "../../../src/ui/TopFrame.svelte";
  import Uses from "./Uses.svelte";

  /** The usage meters by themselves, on the page of a person and on that of the admin. */
  let who = $state<"you" | "admin">(location.hash === "#admin" ? "admin" : "you");
  let dark = $state(matchMedia("(prefers-color-scheme: dark)").matches);
  const nav: NavItem[] = [
    { id: "stories", label: "Stories", icon: "stories", href: "#you" }, { id: "people", label: "Characters", icon: "people", href: "#you" },
    { id: "library", label: "Library", icon: "library", href: "#you" }, { id: "settings", label: "Settings", icon: "settings", href: "#you" },
  ];
  const desk: NavItem[] = [{ id: "people", label: "People", icon: "people", href: "#admin" }, { id: "ai", label: "AI services", icon: "key", href: "#admin" }];
</script>

<div class="tool">
  <Segments label="Whose page" options={[{ value: "you", label: "Your page" }, { value: "admin", label: "The admin’s page" }]} bind:value={who} />
  <IconButton icon={dark ? "flame" : "moon"} label={dark ? "Light" : "Dark"} onclick={() => { dark = !dark; showTheme(dark ? "dark" : "light"); }} />
</div>
<div class="hold">
  {#if who === "you"}<Frame items={nav} current="settings"><Uses /></Frame>
  {:else}<div class="desk"><TopFrame note="Admin" items={desk} current="ai"><Uses admin /></TopFrame></div>{/if}
</div>
<Toasts />

<style>
  :global(body) {
    display: flex;
    flex-direction: column;
    height: 100svh;
    margin: 0;
  }
  :global(#root) {
    display: contents;
  }
  .tool {
    display: flex;
    justify-content: center;
    gap: 8px;
    padding: 6px;
    background: var(--drawer);
    border-bottom: 1px solid var(--line);
  }
  .hold {
    /* The `Frame` fills it, in place of the window. */
    contain: layout;
    flex: 1;
    min-height: 0;
  }
  .desk {
    height: 100%;
    overflow: auto;
  }
</style>
