import { mount } from "svelte";
import Gallery from "./Gallery.svelte";
import Screens from "./screens/Screens.svelte";

const target = document.getElementById("root");
if (!target) throw new Error("The page has no root element");
// `/?screens` shows whole screens with made-up content instead of single parts.
mount(location.search === "?screens" ? Screens : Gallery, { target });
