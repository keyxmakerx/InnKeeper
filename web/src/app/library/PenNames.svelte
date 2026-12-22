<script lang="ts">
  import { penNameFits } from "../../engine";
  import type { Creator } from "../../protocol/Creator";
  import Button from "../../ui/Button.svelte";
  import TextField from "../../ui/TextField.svelte";
  import type { Library } from "./library.svelte";

  type Props = {
    library: Library;
    /** The one to give another name. Without it, a new one is made. */
    creator?: Creator;
    ondone: (creator: Creator) => void;
    oncancel?: () => void;
  };
  let { library, creator, ondone, oncancel }: Props = $props();

  // svelte-ignore state_referenced_locally
  let name = $state(creator?.name ?? "");
  let error = $state("");
  let busy = $state(false);

  async function save(event: SubmitEvent) {
    event.preventDefault();
    const wanted = name.trim();
    if (!penNameFits(wanted)) {
      error = "Use 2 to 40 letters of one alphabet, digits, spaces, dots or dashes.";
      return;
    }
    busy = true;
    error = "";
    try {
      if (creator) await library.api.renameCreator(creator.id, wanted);
      const made = creator ? { id: creator.id, name: wanted } : await library.api.addCreator(wanted);
      await library.refreshMine();
      ondone(made);
    } catch (thrown) {
      error = library.say(thrown, {
        conflict: "Somebody has or had that name. Pick another.",
        too_large: "Five pen names are the most you can have.",
        rate_limited: creator
          ? "A pen name can change once a week. Try again later."
          : "That is enough new names for now. Try again later.",
        forbidden: "Whoever runs this server has stopped you from publishing.",
      });
    } finally {
      busy = false;
    }
  }
</script>

<form onsubmit={save}>
  <TextField
    label={creator ? "New name" : "Pen name"}
    hint="Others see this and never your email. Whoever runs the server can see that it is yours."
    maxlength={40}
    autocomplete="off"
    bind:value={name}
    {error}
  />
  <div class="buttons">
    <Button type="submit" look="main" {busy}>{creator ? "Rename" : "Make this name"}</Button>
    {#if oncancel}<Button onclick={oncancel}>Back</Button>{/if}
  </div>
</form>

<style>
  form {
    display: grid;
    gap: 12px;
    max-width: 460px;
  }
  .buttons {
    display: flex;
    gap: 10px;
  }
</style>
