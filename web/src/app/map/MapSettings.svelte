<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import { ownOf, themeCalled, usualsOf } from "../../ui/ground";
  import type { OwnTheme } from "../../ui/map-themes";
  import MapLook from "../../ui/MapLook.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Segments from "../../ui/Segments.svelte";
  import Switch from "../../ui/Switch.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { toast } from "../../ui/toasts.svelte.ts";
  import HowDrawn from "./HowDrawn.svelte";
  import type { Data } from "../data";
  import MapSharing from "./MapSharing.svelte";
  import type { MapPage } from "./page.svelte";

  type Props = { data: Data; page: MapPage; open: boolean; view: "map" | "list" };
  let { data, page, open = $bindable(), view = $bindable() }: Props = $props();

  const { ground, maps } = $derived(page);
  const what = $derived(page.story.isScene ? "scene" : "story");
  let asking = $state(false);
  const theme = $derived(themeCalled(ground.theme.from));

  // Trying out colours is one step of Undo, for as long as this stays open.
  let opened = $state("");
  $effect(() => {
    if (open) opened = crypto.randomUUID();
  });
  const setTheme = (from: string, own: OwnTheme) =>
    page.setTheme({ from, name: "", ...usualsOf(own) }, `${opened}/theme`);

  const others = $derived(maps.atlas.maps.filter(({ map }) => map !== ground.map));
  let around = $state("");
  function putAround() {
    page.putAround(around);
    if (page.problem) return;
    around = "";
    open = false;
  }
</script>

<Dialog title="The map" side bind:open>
  <div class="all">
    <!-- Otherwise the page itself has a button for each. -->
    {#if maps.changing}
      <Segments
        label="How to look at it"
        options={[
          { value: "map", label: "Map" },
          { value: "list", label: "List" },
        ]}
        bind:value={view}
      />
    {/if}
    {#if view === "map"}<HowDrawn {page} onlaid={() => (open = false)} />{/if}
    {#if maps.canChange}
      <TextField
        label="Name of this map"
        maxlength={100}
        placeholder={page.nameOfMap({ ...ground, name: "" })}
        value={ground.name}
        onchange={(event) => page.nameMap(event.currentTarget.value)}
      />
      <MapLook
        bind:theme={() => theme, (from) => setTheme(from, {})}
        bind:own={() => ownOf(ground.theme), (own) => setTheme(theme, own ?? {})}
      />
    {/if}
    {#if maps.changing}
      <section>
        <h3>More room</h3>
        <p>Everything comes closer together, so that there is more ground around it.</p>
        <Button
          icon="map"
          onclick={() => {
            open = false;
            if (page.makeRoom()) toast("There is more room around it now.", () => page.undo());
          }}>Make room at the edge</Button
        >
      </section>
    {/if}
    {#if page.others?.guest}
      <Notice>
        {maps.settings?.everyone
          ? "Whoever began the story shows everyone: all of you see where all others are, also where your character goes in secret."
          : "You see what your character knows. Whoever began the story can change the map."}
      </Notice>
    {:else}
      <Switch
        label="Show hidden places"
        hint={page.story.isScene
          ? "Also those that are marked as spoilers. Only until you leave this page."
          : "Also those that your character has not heard of. Only until you leave this page."}
        bind:checked={page.showHidden}
      />
      {#if page.showHidden}
        <Notice look="warning">This can give away what the {what} still keeps from you.</Notice>
      {/if}

      {#if !page.story.isScene}
      <Switch
        label="Show everyone"
        hint={page.others
          ? "For everybody in this story. The others see that it is on. What they have seen stays seen."
          : "Also where people really are when your character cannot know it. This can give away where somebody is hiding."}
        bind:checked={() => maps.settings?.everyone ?? false, (on) => {
          if (on && page.others) asking = true;
          else void page.showEveryone(on);
        }}
      />
      {#if page.isStill}
        <p>
          People mostly stand still on this map, because this story keeps no Ledger. You can turn it on in the
          settings of the story. It costs one more short AI request after each round.
        </p>
      {/if}
      {/if}
    {/if}

    {#if page.leftOff.length && maps.canChange}
      <section>
        <h3>Taken off this map</h3>
        <ul>
          {#each page.leftOff as place (place)}
            <li>
              {page.nameOf(place)}
              <Button
                small
                aria-label="Put back: {page.nameOf(place)}"
                onclick={() => page.putBack(place)}>Put back</Button
              >
            </li>
          {/each}
        </ul>
      </section>
    {/if}
    {#if others.length}
      <section>
        <h3>Other maps of this {what}</h3>
        <ul>
          {#each others as map (map.map)}
            <li>
              {page.nameOfMap(map)}
              <Button
                small
                aria-label="Open: {page.nameOfMap(map)}"
                onclick={() => {
                  page.visit(map.map);
                  open = false;
                }}>Open</Button
              >
            </li>
          {/each}
        </ul>
      </section>
    {/if}
    {#if maps.canChange && !ground.inside && !ground.somewhere}
      <form
        onsubmit={(event) => {
          event.preventDefault();
          putAround();
        }}
      >
        <TextField
          label="A larger map around this one"
          hint="What is the place called that this map shows? It becomes one place on the larger map."
          maxlength={100}
          bind:value={around}
        />
        <Button type="submit" icon="up" disabled={!around.trim()}>Make the larger map</Button>
      </form>
    {/if}
    {#if page.story.isScene}
      <Notice>
        A story takes a copy of this map when it begins. If you publish the scene, you pick whether the map goes along.
      </Notice>
    {:else if !page.others?.guest}
      <MapSharing {data} story={page.story.id} map={ground.map} has={ground.spots.length > 0} onleave={() => (open = false)} />
      <Switch
        label="This story has a map"
        hint="Turned off, it is put away. Nothing on it is lost."
        bind:checked={() => maps.settings?.on ?? false, (on) => void page.turn(on)}
      />
    {/if}
  </div>
</Dialog>
<Dialog title="Show everyone to all of you?" bind:open={asking}>
  <p>
    Everyone can see where all others are, also where your persona goes in secret. This can give
    away where somebody is hiding.
  </p>
  {#snippet actions()}
    <Button onclick={() => (asking = false)}>Cancel</Button>
    <Button
      look="main"
      onclick={() => {
        asking = false;
        void page.showEveryone(true);
      }}>Show everyone</Button
    >
  {/snippet}
</Dialog>

<style>
  .all,
  form {
    display: grid;
    gap: 20px;
  }
  form {
    gap: 10px;
    justify-items: start;
  }
  form > :global(:first-child) {
    width: 100%;
  }
  h3 {
    margin-bottom: 6px;
    font-size: 19px;
  }
  ul {
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 48px;
  }
</style>
