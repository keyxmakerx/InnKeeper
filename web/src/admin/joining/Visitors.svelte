<script lang="ts">
  import type { JoinSettings } from "../../protocol/JoinSettings";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Switch from "../../ui/Switch.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { toast } from "../../ui/toasts.svelte";
  import { Sending } from "../form.svelte";

  type Props = {
    /** As saved when the page opened. What is typed stays when they are read again. */
    settings: JoinSettings;
    save: (change: Partial<JoinSettings>) => Promise<boolean>;
  };

  let { settings, save }: Props = $props();
  // svelte-ignore state_referenced_locally
  const before = settings;
  let ai = $state(before.shared_ai);
  let tokens = $state(String(before.tokens));
  let pictures = $state(String(before.pictures));
  let publish = $state(before.publish);
  let places = $state(String(before.places));
  let storage = $state(String(before.storage_mb));
  const sending = new Sending({ bad_request: "Use whole numbers, at most 4 billion." });
  const number = { inputmode: "numeric", pattern: "[0-9]+", autocomplete: "off", required: true } as const;

  async function send() {
    const change = {
      shared_ai: ai,
      tokens: Number(tokens),
      pictures: Number(pictures),
      publish,
      places: Number(places),
      storage_mb: Number(storage),
    };
    if (await save(change)) toast("Saved. It counts from now on, also for visitors who are here.");
  }
</script>

<form aria-label="Visitors" onsubmit={(event) => sending.run(event, send)}>
  {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
  <Switch
    look="box"
    label="They may use my shared AI"
    hint="Off, they need an AI service of their own. In a story that a member hosts, the member's AI still answers everybody."
    bind:checked={ai}
  />
  {#if ai}
    <div class="pair">
      <TextField label="Tokens in a day" hint="For each visitor" {...number} bind:value={tokens} />
      <TextField label="Pictures in a day" hint="For each visitor" {...number} bind:value={pictures} />
    </div>
  {/if}
  <Switch
    look="box"
    label="They may publish in the library"
    hint="Off, they can only read what others publish. On, each can also fill up to 512 MB there, beside the space below."
    bind:checked={publish}
  />
  <div class="pair">
    <TextField label="How many visitors at most" hint="Then sign-up closes by itself" {...number} bind:value={places} />
    <TextField label="Space for each, in MB" hint="Text takes little, pictures a few MB each" {...number} bind:value={storage} />
  </div>
  <div><Button look="main" type="submit" busy={sending.busy}>Save</Button></div>
</form>

<style>
  form {
    display: grid;
    gap: 14px;
  }
  .pair {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr));
    gap: 14px 18px;
  }
</style>
