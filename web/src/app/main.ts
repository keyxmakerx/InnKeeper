import { mount } from "svelte";
import "../ui/theme.css";
import { showTheme } from "../ui/theme";
import App from "./App.svelte";
import { savedTheme } from "./shell/theme";

const target = document.getElementById("root");
if (!target) throw new Error("The page has no root element");
showTheme(savedTheme());
mount(App, { target });
