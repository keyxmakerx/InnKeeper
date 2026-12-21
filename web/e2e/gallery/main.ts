import { mount } from "svelte";
import Gallery from "./Gallery.svelte";

const target = document.getElementById("root");
if (!target) throw new Error("The page has no root element");
mount(Gallery, { target });
