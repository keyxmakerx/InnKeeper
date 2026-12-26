<script lang="ts">
  import type { ComponentProps, Snippet } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import Answers from "../../src/ui/Answers.svelte";
  import Company from "../../src/ui/Company.svelte";
  import Dialog from "../../src/ui/Dialog.svelte";
  import People from "../../src/ui/People.svelte";
  import PlayBar from "../../src/ui/PlayBar.svelte";
  import Room from "../../src/ui/Room.svelte";
  import { toast } from "../../src/ui/toasts.svelte.ts";

  /** Playing a story, put together as the app does it. Every page here that shows it uses this. */
  type Props = {
    title: string;
    src: string;
    text: string;
    onsend: () => void;
    people: ComponentProps<typeof People>["people"];
    lit?: string;
    called?: string;
    oncall: (id: string) => void;
    /** Buttons under the people. */
    more?: Snippet;
    /** Opens something else than the people. */
    onhere?: () => void;
    stamp?: Snippet;
    menu?: Snippet;
    /** A `StoryLog`. */
    children: Snippet;
    /** Over the message box. */
    above?: Snippet;
    /** Nobody can write. */
    shut?: boolean;
    aside?: boolean;
    reader?: string;
    answers?: Omit<Partial<ComponentProps<typeof Answers>>, "text" | "aside" | "reader">;
    bar?: Partial<ComponentProps<typeof PlayBar>>;
  };

  let {
    title,
    src,
    text = $bindable(),
    onsend,
    people,
    lit,
    called,
    oncall,
    more,
    onhere = () => (all = true),
    stamp,
    menu,
    children,
    above,
    shut = false,
    aside = $bindable(false),
    reader = $bindable("narrator"),
    answers = {},
    bar: buttons = {},
  }: Props = $props();

  const wide = new MediaQuery("min-width: 1000px");
  let all = $state(false);

  /** Closes the list of people, for what a button in it opens. */
  export function leave() {
    all = false;
  }
</script>

{#snippet company()}
  <Company people={people.map(({ who }) => who)} {lit} {called} {oncall} onmore={() => (all = true)} />
{/snippet}
{#snippet here()}
  <People
    {people}
    {lit}
    {called}
    untitled={!wide.current}
    oncall={(id) => {
      all = false;
      oncall(id);
    }}
    onmodel={() => toast("The model picker opens here")}
    children={more}
  />
{/snippet}
{#snippet write()}
  {@render above?.()}
  {#if !shut}
    <Answers onanyone={() => {}} {...answers} {onsend} bind:text bind:aside bind:reader />
  {/if}
{/snippet}
{#snippet bar()}
  <PlayBar
    {onhere}
    onagain={() => toast("The newest reply is written again here")}
    play={{ state: "ready", onclick: () => toast("They talk among themselves here") }}
    onnudge={() => toast("The nudges open here")}
    last={{ icon: "map", word: "Map", href: "#map-drawn" }}
    {...buttons}
  />
{/snippet}

<Room
  {title}
  back={{ label: "Your stories", href: "#stories" }}
  {src}
  {stamp}
  {menu}
  company={wide.current ? undefined : company}
  people={wide.current ? here : undefined}
  {write}
  {bar}
  stays={text.trim() !== ""}
>
  {@render children()}
</Room>

<Dialog title="Here" side bind:open={all}>{@render here()}</Dialog>
