import { mount } from "svelte";
import "../ui/theme.css";
import App from "./App.svelte";

const target = document.getElementById("root");
if (!target) throw new Error("The page has no root element");
mount(App, { target });
