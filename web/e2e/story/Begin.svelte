<script lang="ts">
  import { storyRecords } from "../../src/app/characters/story/testing";
  import { partedRecords } from "../../src/app/map/testing";
  import { withMemories } from "../../src/app/memory/accept";
  import { newPiece } from "../../src/engine";
  import { printOf } from "../../src/engine/own";
  import type { Knowers } from "../../src/engine/types/Knowers";
  import type { OwnPiece } from "../../src/protocol/OwnPiece";
  import type { Piece } from "../../src/protocol/Piece";
  import type { SavedRoleplay } from "../../src/protocol/SavedRoleplay";
  import type { Data, Item } from "../../src/app/data";
  import { address } from "../../src/app/shell/address";
  import Button from "../../src/ui/Button.svelte";

  let { data }: { data: Data } = $props();
  $effect(() => void Object.assign(window, { data }));

  async function begin(crowd = 0) {
    const records = await storyRecords(crowd);
    await data.saveAll(records);
    location.hash = address.write(records.at(-1)!.id);
  }

  /** Two stories with the same people and lore. The second is called "The other one". */
  async function twice() {
    const records = await storyRecords();
    const { id, collection, content } = records.at(-1)!;
    const other = crypto.randomUUID();
    await data.saveAll([...records, { id: other, collection, content: { ...(content as object), id: other, name: "The other one" } }]);
    location.hash = address.write(id);
  }

  /** What the Scribe would have written, in a story called something else. It changed a
   * piece of lore, and asks about Osric. */
  async function scribe() {
    const story = records(await data.list<SavedRoleplay>("chat")).find(({ name }) => name !== "The other one")!;
    const [inn] = records(await data.list<Piece>("lore", story.books[0]!));
    const osric = records(await data.list<Piece>("character")).find(({ name }) => name === "Osric Vane")!;
    const version = (piece: Piece, text: string, part: Partial<OwnPiece>): OwnPiece => {
      const [first, ...more] = piece.sections;
      const sections = [{ ...first!, text: `${first!.text}\nSince then: ${text}` }, ...more];
      const now = { piece: { ...piece, picture: null, drafted_from_private: true, sections } };
      const id = crypto.randomUUID();
      return {
        id, piece: piece.id, now, what: "character", book: null, own_picture: false, from: null, turn: 1, change: id,
        written: Date.now(), by: "ai", state: "holds", did: "updated", because: [], original: printOf(piece), gone: [], ...part,
      };
    };
    const written = [
      version(inn!, "the bridge is gone.", { what: "lore", book: story.books[0]! }),
      version(osric, "he has a scar on his left hand.", { state: "waits" }),
    ];
    await data.saveAll(written.map((one) => ({ id: one.id, collection: "own" as const, parent: story.id, content: one })));
    // It comes from what is remembered. Osric was not there when the others spoke of his scar.
    const everybody = [...story.cast.map(({ piece }) => piece), ...story.personas.map(({ id }) => id)];
    const others = everybody.filter((id) => id !== osric.id);
    const remember = (text: string, known_by: Knowers) =>
      withMemories(data, story.id, (memory) => {
        const wording = { title: "", text, about: [], pieces: [], keywords: [], known_by };
        return memory.act({ type: "write", kind: "item", wording });
      });
    await remember("the bridge is gone.", "everyone");
    await remember("he has a scar on his left hand.", { only: others });
    location.hash = address.write(story.id);
  }
  const records = <T,>(items: Item<T>[]) => items.flatMap((one) => (one.state === "open" ? [one.content] : []));

  /** Marta said where she is heading, and is on the way now. */
  async function part() {
    const { records, story } = await partedRecords(false, 1);
    await data.saveAll(records);
    location.hash = address.write(story);
  }

  /** As if the assistant had written in Marta, the story and the lorebook after reading other things. */
  async function draft() {
    const records = await storyRecords();
    for (const wanted of ["character", "lorebook", "chat"]) {
      const one = records.find(({ collection }) => collection === wanted)!;
      one.content = { ...(one.content as object), drafted_from_private: true };
    }
    await data.saveAll(records);
    location.hash = address.write(records.at(-1)!.id);
  }

  let ai = $state("");

  /** An AI service of one's own, which the test runs itself. */
  async function addAi() {
    await data.save({
      collection: "provider",
      content: {
        name: "The Attic",
        kind: "openai_compatible",
        base_url: ai,
        key: null,
        no_retention: true,
        models: [
          { id: "small", name: "Small One", context_tokens: null },
          { id: "large", name: "Large One", context_tokens: null },
          { id: "brush", name: "Brush", context_tokens: null, purpose: "pictures" },
        ],
      },
    });
    ai = "";
  }

  /** 150 characters and 1,000 entries of lore. */
  async function fill() {
    const records = await storyRecords(150);
    const book = records.find(({ collection }) => collection === "lorebook")!.id;
    const lore = Array.from({ length: 1000 }, (_, n) => {
      const content = { ...newPiece({ built_in: "place" }, []), name: `Room ${n + 1}` };
      return { id: content.id, collection: "lore" as const, parent: book, content };
    });
    await data.saveAll([...records, ...lore]);
    location.hash = address.collection;
  }
</script>

<Button onclick={() => begin()}>Write a story</Button>
<Button onclick={() => begin(150)}>Write a crowded story</Button>
<Button onclick={draft}>Write a story with the assistant</Button>
<Button onclick={part}>Write a story in which somebody leaves</Button>
<Button onclick={twice}>Write two stories</Button>
<Button onclick={scribe}>Let the Scribe write</Button>
<Button onclick={fill}>Fill the collection</Button>
<input aria-label="Address of an AI" bind:value={ai} />
<Button onclick={addAi}>Add the AI</Button>
