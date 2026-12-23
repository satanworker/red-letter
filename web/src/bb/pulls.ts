// In place of ../repo/pulls.ts in the bb plugin's build: a bb vault has no pull requests. The reads the stores make on
// every open and tick answer "none" without asking anyone; the rest is ../repo/pulls.ts's (never reached: its UI needs
// a pull request to exist).
import type { OpenPr, Pr, PrDetail, PrState, RepoPr } from "../repo/pulls.ts";

export * from "../repo/pulls.ts";

export const openPulls = async (_repo: string): Promise<{ prs: OpenPr[]; stamp: string }> => ({ prs: [], stamp: "" });
export const prState = async (_repo: string, _head: string): Promise<PrState | null> => null;
export const openPrFrom = async (_repo: string, _head: string, _base?: string): Promise<Pr | null> => null;
export const prDetails = async (_repo: string, _prs: OpenPr[], _fresh?: boolean): Promise<PrDetail[]> => [];
export const listPulls = async (_repo: string, _prs: OpenPr[], _fresh?: boolean): Promise<RepoPr[]> => [];
