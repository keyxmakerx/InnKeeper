<script lang="ts">
  import { untrack } from "svelte";
  import { openRoleplay, saveRoleplay } from "../../engine/saved";
  import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Select from "../../ui/Select.svelte";
  import Switch from "../../ui/Switch.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { toast } from "../../ui/toasts.svelte";
  import type { Data } from "../data";
  import SaveAsText from "../files/SaveAsText.svelte";
  import { type Place, removeStory, savePlace } from "./shelf";
  import { saveProblem } from "./story.svelte";
  import { inTurnFor } from "./one-by-one";

  type Props = {
    data: Data;
    story: { id: string; name: string; place: Place };
    folders: readonly string[];
    onclose: () => void;
  };
  let { data, story, folders: known, onclose }: Props = $props();

  // As they were when this opened. Another tab can change them.
  const folders = untrack(() => known);

  const NEW = "new";
  let { name } = $state(untrack(() => story));
  let { pinned, archived } = $state(untrack(() => story.place));
  /** An index into `folders`, because a folder can have any name. */
  let picked = $state(untrack(() => String(folders.indexOf(story.place.folder ?? ""))));
  let another = $state("");
  let deleting = $state(false);
  let asText = $state(false);
  let busy = $state(false);
  let problem = $state<string>();

  const folder = $derived(
    picked === NEW ? another.trim() || null : (folders[Number(picked)] ?? null),
  );
  const nameless = $derived(name.trim() === "");

  async function run(work: () => Promise<void>) {
    busy = true;
    problem = undefined;
    try {
      await work();
      onclose();
    } catch (error) {
      if (data.problem !== "closed") problem = saveProblem(error);
    } finally {
      busy = false;
    }
  }
  const save = () =>
    run(async () => {
      if (name.trim() !== story.name) await rename(name.trim());
      const place = { pinned, archived, folder };
      if (JSON.stringify(place) !== JSON.stringify(pick(story.place))) {
        await savePlace(data, story.id, place);
      }
    });
  const pick = ({ pinned, archived, folder }: Place) => ({ pinned, archived, folder });
  const rename = (to: string) =>
    inTurnFor(data, story.id, async () => {
      const item = await data.get<SavedRoleplay>(story.id);
      if (item?.state !== "open") throw new Error("not there");
      const now = openRoleplay(JSON.stringify(item.content));
      const content = JSON.parse(saveRoleplay({ ...now, name: to })) as unknown;
      await data.save({ id: story.id, collection: "chat", content });
    });
  const remove = () =>
    run(async () => {
      await removeStory(data, story.id);
      toast("The story is deleted");
    });
</script>

{#if deleting}
  <Dialog title="Delete “{story.name}”?" bind:open={() => true, (open) => open || (deleting = false)}>
    <p>
      The story, all its messages and its pictures are gone for good, on every device. Its
      characters and personas stay.
    </p>
    {#if problem}<Notice look="problem">{problem}</Notice>{/if}
    {#snippet actions()}
      <Button onclick={() => (deleting = false)}>Keep it</Button>
      <Button look="danger" {busy} onclick={remove}>Delete the story</Button>
    {/snippet}
  </Dialog>
{:else if asText}
  <SaveAsText {data} story={story.id} onclose={() => (asText = false)} />
{:else}
  <Dialog title="Change this story" bind:open={() => true, (open) => open || onclose()}>
    <div class="form">
      <TextField
        label="Name"
        bind:value={name}
        maxlength={200}
        autocomplete="off"
        error={nameless ? "A story needs a name." : undefined}
      />
      <Switch label="Pin it" hint="It stands before the others." bind:checked={pinned} />
      <Select
        label="Folder"
        bind:value={picked}
        options={[
          { value: "-1", label: "No folder" },
          ...folders.map((label, at) => ({ value: String(at), label })),
          { value: NEW, label: "A new folder" },
        ]}
      />
      {#if picked === NEW}
        <TextField label="Name of the folder" bind:value={another} maxlength={60} autocomplete="off" />
      {/if}
      <Switch
        label="Put it in the archive"
        hint="Out of the way. You can still play it."
        bind:checked={archived}
      />
      <div class="more">
        <Button icon="scroll" onclick={() => (asText = true)}>Save as text</Button>
        <Button icon="remove" onclick={() => (deleting = true)}>Delete the story</Button>
      </div>
      {#if problem}<Notice look="problem">{problem}</Notice>{/if}
    </div>
    {#snippet actions()}
      <Button onclick={onclose}>Cancel</Button>
      <Button look="main" {busy} disabled={nameless} onclick={save}>Save</Button>
    {/snippet}
  </Dialog>
{/if}

<style>
  .form {
    display: grid;
    gap: 18px;
  }
  .more {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
</style>
