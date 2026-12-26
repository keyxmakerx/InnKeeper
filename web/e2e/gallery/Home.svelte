<script lang="ts">
  import Button from "../../src/ui/Button.svelte";
  import Faces, { type Face } from "../../src/ui/Faces.svelte";
  import Front from "../../src/ui/Front.svelte";
  import IconButton from "../../src/ui/IconButton.svelte";
  import Steps from "../../src/ui/Steps.svelte";
  import Tile from "../../src/ui/Tile.svelte";
  import { toast } from "../../src/ui/toasts.svelte.ts";
  import inn from "./art/inn.webp";
  import { art } from "./faces";
  import circus from "./screens/art/circus.webp";
  import reef from "./screens/art/reef.webp";
  import station from "./screens/art/station-nine.webp";
  import train from "./screens/art/train.webp";

  const stories = [
    { title: "The Last Room at the Lantern", line: "Tonight", src: inn, pinned: true },
    { title: "Dead Air at Station Nine", line: "Yesterday", src: station },
    { title: "What the lighthouse keeper’s daughter never told anybody in Harbour", line: "Last week", src: reef },
    { title: "Slack Tide", line: "In March" },
  ];
  const people: Face[] = [
    { id: "ottoline", name: "Ottoline", src: art.ottoline, accent: "purple", href: "#library" },
    { id: "tam", name: "Tam", src: art.tam, accent: "green", href: "#library" },
    { id: "wren", name: "Wren", accent: "orange", href: "#library" },
    { id: "corin", name: "Corin Halloway-Finch", src: art.corin, accent: "blue", href: "#library" },
    { id: "ilse", name: "Ilse", src: art.ilse, accent: "red", href: "#library" },
    { id: "rook", name: "Rook", src: art.rook, accent: "teal", href: "#library" },
  ];
  const places: Face[] = [
    { id: "inn", name: "An inn", src: inn },
    { id: "circus", name: "A circus", src: circus },
    { id: "train", name: "A train", src: train },
    { id: "station", name: "A station among the stars", src: station },
  ];
  let place = $state("circus");
  let face = $state("tam");
</script>

<div class="home">
  <Front title="The Last Room at the Lantern" line="The common room, 19:40" src={inn} back={{ label: "Parts", href: "#home" }}>
    <Button look="main" icon="play" href="#play">Carry on</Button>
    <Button onclick={() => toast("A new story starts here")}>New story</Button>
  </Front>
  <section>
    <h2>Your stories</h2>
    <ul>
      {#each stories as story (story.title)}
        <li>
          <Tile {...story} href="#play">
            {#snippet corner()}<IconButton icon="more" label="Change {story.title}" />{/snippet}
          </Tile>
        </li>
      {/each}
    </ul>
  </section>
  <section>
    <h2>Your people</h2>
    <Faces label="Your people" items={people} />
  </section>
  <section>
    <h2>Ready to play</h2>
    <ul>
      <li><Tile title="The Circus on the Ice" line="romance, winter" src={circus} onclick={() => toast("Opening")} /></li>
      <li><Tile title="The Night Train" line="mystery" src={train} level="nsfw" onclick={() => toast("Opening")} /></li>
    </ul>
  </section>
  <section>
    <h2>Somebody new</h2>
    <Steps at={2} of={3} />
    <Faces label="Where it begins" items={places} shape="place" choosing bind:value={place} />
    <Faces label="A face" items={people} choosing bare bind:value={face} />
  </section>
</div>

<style>
  .home,
  section {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
  }
  .home {
    gap: 28px;
  }
  ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(210px, 46%), 1fr));
    gap: 10px;
  }
</style>
