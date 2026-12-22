import { mount } from "svelte";
import Screens from "./Screens.svelte";

const target = document.getElementById("root");
if (!target) throw new Error("The page has no root element");
mount(Screens, { target });
