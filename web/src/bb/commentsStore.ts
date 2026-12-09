// In place of ../comments/commentsStore.ts in the bb plugin's build: comments only go into the file (inline.ts), there
// are no pull requests to put them on.
import type { Pr } from "../comments/commentsPr.ts";
import type { PrLink, PrThread } from "../repo/pulls.ts";

export type Mode = "pr" | "file";
export const comments = {
  fileOnly: true,
  viaPr: false,
  pr: null as Pr | null,
  text: null as string | null,
  prThreads: [] as PrThread[],
  prs: [] as PrLink[],
  review: "",
  mode: "file" as Mode,
  sending: false,
  error: "",
};
export const targetPr = (): PrLink | null => null;
export const commentsOnPr = () => false;
export const commentsShown = (): Mode | null => null;
export const loadComments = () => {};
export const clearComments = () => {};
export const refreshComments = async () => {};
export const setCommentsMode = () => {};
export const writeOnPr = async () => undefined;
export const commentViaPr = async () => {};
