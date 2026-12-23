// The sync engine the stores talk to: the site's here, the plugin's in bb's build (build-bb.ts swaps the import of
// site.ts for bb.ts). Typed as the contract, so a store can't call what only one engine has.
import type * as bb from "./bb.ts";
import type { SyncEngine } from "./contract.ts";
import * as site from "./site.ts";

export const syncEngine: SyncEngine = site;
// bb's build runs no tsc of its own: its engine is checked here
(null as unknown as typeof bb) satisfies SyncEngine;
