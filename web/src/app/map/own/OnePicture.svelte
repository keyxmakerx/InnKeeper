<script lang="ts">
  import Icon from "../../../ui/Icon.svelte";
  import type { MapTheme } from "../../../ui/map-themes";
  import { NotAPicture, redraw } from "../../characters/pictures.svelte";
  import { type Picture, seen } from "./making";
  import Shown from "./Shown.svelte";

  type Props = { picture: Picture; theme: MapTheme; onchange: (picture: Picture) => void };
  /** A small picture of one's own, which stands on the map like a sign. */
  let { picture, theme, onchange }: Props = $props();
  const id = $props.id();

  /** It is drawn as large as a house, so more would only take room. */
  const LONGEST = 256;
  let problem = $state<string>();
  let isOver = $state(false);

  async function take(files: FileList | null | undefined) {
    const [file] = files ?? [];
    if (!file) return;
    problem = undefined;
    try {
      const bytes = (await redraw(file, LONGEST)) as Uint8Array<ArrayBuffer>;
      // Those that were kept belong to the page, and only this one to the sheet.
      if (picture.bytes && picture.src) URL.revokeObjectURL(picture.src);
      onchange({ bytes, src: URL.createObjectURL(new Blob([bytes])) });
    } catch (error) {
      problem =
        error instanceof NotAPicture
          ? "This file is not a picture that can be used here."
          : "This picture could not be opened.";
    }
  }
</script>

<div class="work">
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <label
    class={{ over: isOver }}
    ondragover={(event) => {
      event.preventDefault();
      isOver = true;
    }}
    ondragleave={() => (isOver = false)}
    ondrop={(event) => {
      event.preventDefault();
      isOver = false;
      void take(event.dataTransfer?.files);
    }}
  >
    {#if picture.src}<img src={picture.src} alt="" />{:else}<Icon name="picture" size={34} />{/if}
    <b><Icon name="add" size={18} />{picture.src ? "Choose another" : "Choose a picture"}</b>
    <input
      type="file"
      accept="image/*"
      aria-describedby="{id}-hint"
      onchange={(event) => {
        void take(event.currentTarget.files);
        event.currentTarget.value = "";
      }}
    />
  </label>
  {#if picture.src}<Shown look={seen({ picture })} {theme} />{/if}
</div>
<p id="{id}-hint">
  A picture with a clear background looks best. It is made small, and saved so only you can open it.
</p>
<div role="alert">{#if problem}<p class="problem"><Icon name="warning" size={16} />{problem}</p>{/if}</div>

<style>
  .work {
    display: flex;
    gap: 10px;
    --along: row;
  }
  .work > :global(.shown) {
    flex: 0 0 34%;
  }
  label {
    position: relative;
    display: grid;
    flex: 1;
    align-content: center;
    justify-items: center;
    gap: 12px;
    min-height: 210px;
    padding: 14px;
    border: 2px dashed var(--edge);
    border-radius: var(--r);
    color: var(--mut);
    cursor: pointer;
  }
  label:hover,
  .over {
    border-color: var(--ink);
    background: var(--soft);
  }
  label:has(:focus-visible) {
    outline: 2px solid var(--acc);
    outline-offset: 2px;
  }
  img {
    max-width: 100%;
    max-height: 200px;
  }
  b {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--ink);
  }
  input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    opacity: 0;
    cursor: pointer;
  }
  p {
    color: var(--mut);
    font-size: 14px;
    line-height: 1.4;
  }
  .problem {
    display: flex;
    gap: 6px;
    color: var(--bad);
    font-weight: 600;
  }
</style>
