<script lang="ts">
  import { storyAsText } from "../../engine";
  import { openMessage, openRoleplay } from "../../engine/saved";
  import type { SavedMessage } from "../../protocol/SavedMessage";
  import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Segments from "../../ui/Segments.svelte";
  import Switch from "../../ui/Switch.svelte";
  import { download, fileName } from "../characters/collection/files";
  import { isCovered } from "../chat/groups";
  import { Tree } from "../chat/tree";
  import { uncovered } from "../chat/uncovered.svelte";
  import type { Data } from "../data";

  type Props = {
    data: Pick<Data, "problem" | "get" | "list" | "sync" | "fetchPage">;
    story: string;
    onclose: () => void;
  };
  let { data, story, onclose }: Props = $props();

  let format = $state<"txt" | "md">("txt");
  let outOfCharacter = $state(false);
  let hidden = $state(false);
  let busy = $state(false);
  let problem = $state<string>();
  let missing = $state(false);

  /** What stands on screen of it. `whole` is false if older messages are missing. */
  async function read() {
    const item = await data.get<SavedRoleplay>(story);
    if (item?.state !== "open") throw new Error("not there");
    const roleplay = openRoleplay(JSON.stringify(item.content));
    const all = (await data.list<SavedMessage>("message", story)).flatMap((one) =>
      one.state === "open" ? [openMessage(JSON.stringify(one.content))] : [],
    );
    return { roleplay, ...new Tree(all).branch(roleplay.newest) };
  }

  /** On a new device the story can be here before its messages are. */
  async function readWhole() {
    let now = await read();
    try {
      let before: number | undefined;
      while (!now.whole) {
        const next = await data.fetchPage("message", story, before);
        if (next === null) break;
        before = next;
      }
    } catch {
      // Without a connection the file gets what is here, and says so.
    }
    if (!now.whole) now = await read();
    return now;
  }

  async function save() {
    [busy, problem, missing] = [true, undefined, false];
    try {
      const { roleplay, messages, whole } = await readWhole();
      // What is covered on the screen is not in the file either.
      const covered = uncovered.always ? [] : messages.filter(isCovered(roleplay)).map(({ id }) => id);
      const text = storyAsText(roleplay, messages, covered, {
        markdown: format === "md",
        out_of_character: outOfCharacter,
        hidden,
      });
      const type = format === "md" ? "text/markdown" : "text/plain";
      const file = new Blob([text], { type: `${type};charset=utf-8` });
      download({ file, name: fileName(roleplay.name, format), leftOut: [], tiesLeftOut: [], onlyHere: [] });
      missing = !whole;
    } catch {
      if (data.problem !== "closed") problem = "The story could not be read. Try again.";
    } finally {
      busy = false;
    }
  }
</script>

<Dialog title="Save as text" bind:open={() => true, (open) => open || onclose()}>
  <div class="in">
    <Segments
      label="Kind of file"
      options={[
        { value: "txt", label: "Plain text" },
        { value: "md", label: "Markdown" },
      ]}
      bind:value={format}
    />
    <Switch look="box" label="With what was said out of character" bind:checked={outOfCharacter} />
    <Switch look="box" label="With messages hidden from the AI" bind:checked={hidden} />
    <p>Any program can open the file. It is not locked, so whoever gets it can read the story.</p>
    {#if problem}<Notice look="problem">{problem}</Notice>{/if}
    {#if missing}
      <Notice look="warning">
        The file is saved, but older messages could not be opened, so it begins later than the story.
      </Notice>
    {/if}
  </div>
  {#snippet actions()}
    <Button onclick={onclose}>Back</Button>
    <Button look="main" {busy} onclick={save}>Save the file</Button>
  {/snippet}
</Dialog>

<style>
  .in {
    display: grid;
    gap: 14px;
  }
  p {
    margin: 0;
    color: var(--mut);
  }
</style>
