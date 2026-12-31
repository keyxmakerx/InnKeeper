import { mount } from "svelte";
import "../../src/ui/theme.css";
import { type Look, showLook, showTheme, type Theme } from "../../src/ui/theme";
import { showPicture } from "../../src/ui/picture";
import { scene } from "./town.svelte";
import Way from "./Way.svelte";

// For taking pictures: `?step=4&view=all&look=ink&theme=light`.
const asked = new URLSearchParams(location.search);
const look = (asked.get("look") ?? "velvet") as Look;
showLook(look);
showTheme((asked.get("theme") ?? "dark") as Theme);
void showPicture(scene);
mount(Way, { target: document.getElementById("root")!, props: { step: Number(asked.get("step") ?? 0), view: asked.get("view") ?? undefined, look } });
