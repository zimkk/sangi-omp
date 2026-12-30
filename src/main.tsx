import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";
import { attachWorkspace } from "./lib/workspaceHost";
import { keepsMenu } from "./lib/input";

// The menu of an empty spot offers to load the window again, which would lose what is open in it
document.addEventListener("contextmenu", (e) => {
  if (!keepsMenu(e)) e.preventDefault();
});

void attachWorkspace().then(() => {
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}).catch(err => {
  const root = document.getElementById("root")!;
  root.style.padding = "32px";
  root.textContent = String(err);
});
