import React from "react";
import ReactDOM from "react-dom/client";
import "@/index.css";
import "@/dark.css";
import App from "@/App";
import { applyTheme } from "@/context/ThemeContext";
import { installNoAutofill } from "@/lib/noAutofill";

// apply the saved theme before the first paint (no white flash in dark mode)
try { applyTheme(localStorage.getItem("theme") === "dark" ? "dark" : "light"); } catch { /* ignore */ }

// no saved-login autofill into search boxes / key fields (see lib/noAutofill.js)
try { installNoAutofill(); } catch { /* ignore */ }

const root = ReactDOM.createRoot(document.getElementById("root"));
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
