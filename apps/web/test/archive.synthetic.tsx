// Fixed archive used by the original visual and journey regression suites.
import { createRoot } from "react-dom/client";
import { archivePorts } from "./archive-ports.synthetic.js";
import { App } from "../src/app.js";
import { ReadBoundary } from "../src/components.js";
createRoot(document.getElementById("root")!).render(<ReadBoundary><App archive={archivePorts}/></ReadBoundary>);
