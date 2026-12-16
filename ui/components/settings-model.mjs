export const stages = Object.entries({
  Plan: ["brainstorm", "spec", "grilling", "codebase-design", "improve-code"],
  Design: ["design-context", "frontend-design", "figma-design", "prototype", "refine", "motion-design", "design-review", "improve-ui"],
  Build: ["implement", "diagnose", "humanizer", "changelog", "docs", "product-video"],
  Check: ["prod-review", "blast-radius", "break-it", "model-check", "green-repo", "resolve-review", "external-review"],
  Ship: ["oneshot", "lead", "commit-message", "pr", "pr-wait", "stale-pr", "issue-tracker"],
  Upkeep: ["configure", "dev-tidy", "worktree", "worktree-setup", "reflect", "deslop"],
});
export const staged = new Set(stages.flatMap(([, names]) => names));

export const compactPattern = /^\s*(?:[1-9][0-9]{5}|1000000)?\s*$/;
