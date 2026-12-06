// Built only in the isolated Chromium test. The shipped client never installs a consent port.
import { createRoot } from "react-dom/client";
import { archivePorts } from "./archive-ports.synthetic.js";
import { App } from "../src/app.js";
import type { FixtureConsent } from "../src/transfer-review.synthetic.js";
declare const fixtureSelect: FixtureConsent["select"];
declare const fixtureConsume: FixtureConsent["consume"];
createRoot(document.getElementById("root")!).render(<App archive={archivePorts} fixtureConsent={{select:fixtureSelect, consume:fixtureConsume}}/>);
