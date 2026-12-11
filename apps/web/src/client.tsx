import { createRoot } from "react-dom/client";
import { App } from "./app.js";
import { ReadBoundary } from "./components.js";
createRoot(document.getElementById("root")!).render(<ReadBoundary><App/></ReadBoundary>);
