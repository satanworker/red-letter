// In place of ../repo/pulls.ts, ../repo/repoService.ts and ../pulls/pullsStore.ts in the bb plugin's build: what
// docStore imports from them, with nothing behind it. A file in a bb vault has no branches, pull requests or history.
const none = () => Promise.reject(new Error("Not available in bb"));

export class NotInDiff extends Error {
  what = "";
}
export const commentOnPr = none, deletePrComment = none, replyOnPr = none, setThreadResolved = none, touchFile = none;
export const isReviewBranch = () => false;
export const prState = async () => null;

export const branchProtected = async () => false;
export const fileHistory = async () => [];
export const commitPatch = none;

export const pulls = { reviewing: null, list: [], view: "files" };
export const refreshPulls = async () => {};
export const setReviewing = () => {};
