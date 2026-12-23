import { mount } from "svelte";
import Gallery from "./Gallery.svelte";
import Screens from "./screens/Screens.svelte";
import Tour from "./screens/Tour.svelte";

const target = document.getElementById("root");
if (!target) throw new Error("The page has no root element");
// `/?screens` shows whole screens with made-up content instead of single parts.
if (location.search === "?screens") mount(Screens, { target, props: {} });
// `/?tour` is the page to try: the map and playing together behind four tabs.
else if (location.search === "?tour") mount(Tour, { target });
else mount(Gallery, { target });
