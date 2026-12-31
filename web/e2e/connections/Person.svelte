<script lang="ts">
  import Front from "../../src/ui/Front.svelte";
  import Frame from "../../src/ui/Frame.svelte";
  import SideBlock from "../../src/ui/SideBlock.svelte";
  import Connections from "./Connections.svelte";
  import { items } from "./nav";
  import { by, type Town } from "./town.svelte";
  type Props = { town: Town; id: string; onvisit: (id: string) => void; onkeeper: () => void; onpicture: () => void; onchanged: () => void };
  let props: Props = $props();
  const one = $derived(by(props.id));
</script>
<Frame {items} current="yours">
  {#key props.id}
    <div class="page">
      <Front title={one.name} line="{one.line}{one.age ? ` ${one.age} years old.` : ''}" src={one.src} tall back={{ label: "The Last Light", href: "#story" }} />
      <div class="cols">
        <Connections {...props} />
        <div class="rest">
          <SideBlock title="Profile"><p>What {one.short} looks like, how {one.his === "her" ? "she" : "he"} talks and everything else stays on this page as it is today.</p></SideBlock>
          <SideBlock title="Who reads the lines"><p>The narrator, and {one.short}’s own AI. Only the lines about whoever is in the scene or was just named go along, never the whole list.</p></SideBlock>
        </div>
      </div>
    </div>
  {/key}
</Frame>
<style>
  .cols { display: grid; grid-template-columns: minmax(0, 1fr); gap: 30px; margin-top: 22px; }
  .rest { display: grid; align-content: start; gap: 18px; color: var(--mut); font-size: 15px; }
  @media (min-width: 1000px) { .cols { grid-template-columns: minmax(0, 1fr) 270px; gap: 48px; } }
</style>
