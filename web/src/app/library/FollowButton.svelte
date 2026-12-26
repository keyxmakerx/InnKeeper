<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import { toast } from "../../ui/toasts.svelte.ts";
  import type { Library } from "./library.svelte";

  let { library, creator, name }: { library: Library; creator: string; name: string } = $props();

  const on = $derived(library.follows(creator));
  let busy = $state(false);

  async function change() {
    busy = true;
    try {
      if (on) await library.unfollow(creator);
      else {
        await library.follow(creator);
        toast("Find tells you what is new from them.");
      }
    } catch {
      toast("This could not be saved. Try again.");
    } finally {
      busy = false;
    }
  }
</script>

<Button small {busy} icon={on ? "done" : "add"} aria-pressed={on} aria-label="Follow {name}" onclick={change}>
  {on ? "Following" : "Follow"}
</Button>
