<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { SavedMessage } from "../../protocol/SavedMessage";
  import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
  import Strip from "../../ui/Strip.svelte";
  import type { Data } from "../data";
  import { address } from "../shell/address";
  import { Pictures } from "./pictures.svelte";
  import { readPlaces } from "./shelf";
  import { whenPlayed } from "./when";

  let { data }: { data: Data } = $props();

  let last = $state.raw<{ id: string; name: string; picture: string | null; played: number }>();
  const pictures = untrack(() => new Pictures(data));

  /** The story that was played last. One that was never played is not gone back to. */
  async function find() {
    const chats = await data.list<SavedRoleplay>("chat");
    const places = await readPlaces(data);
    let found: typeof last;
    for (const item of chats) {
      if (item.state !== "open" || !item.content.newest || places.get(item.id)?.archived) continue;
      const message = await data.get<SavedMessage>(item.content.newest);
      const played = message?.state === "open" ? message.content.written : 0;
      const { name, picture } = item.content;
      if (played > (found?.played ?? 0)) found = { id: item.id, name, picture: picture ?? null, played };
    }
    return found;
  }

  let asked = 0;
  function look() {
    const mine = ++asked;
    find().then(
      (found) => {
        if (mine !== asked) return;
        last = found;
        pictures.want([found?.picture]);
      },
      // It closed. Nothing of it may stay on the page.
      () => (last = undefined),
    );
  }
  const forget = untrack(() => data).subscribe((changes) => {
    const ours = changes.some(({ collection }) => collection === "chat" || collection === "settings");
    if (ours || data.problem === "closed") look();
  });
  look();
  onDestroy(() => {
    asked++;
    forget();
    pictures.close();
  });
</script>

{#if last}
  <Strip
    title={last.name}
    line={whenPlayed(last.played, Date.now())}
    src={pictures.src(last.picture)}
    href={address.play(last.id)}
  />
{/if}
