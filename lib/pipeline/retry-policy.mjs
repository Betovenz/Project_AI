export const MAX_RETRIES_PER_STEP = 3;

export function advanceStepRetry(runtime = {}, step, at) {
  const safeStep = typeof step === "string" && step.trim() ? step.trim() : "runner.unknown";
  const counts = runtime.retryCounts && typeof runtime.retryCounts === "object" ? runtime.retryCounts : {};
  const prior = Number(counts[safeStep] || 0);
  if (!Number.isInteger(prior) || prior < 0 || prior >= MAX_RETRIES_PER_STEP) {
    const error = new Error(`Retry limit reached (${MAX_RETRIES_PER_STEP}/${MAX_RETRIES_PER_STEP})`);
    error.code = "RETRY_LIMIT_REACHED";
    throw error;
  }
  const retryCount = prior + 1;
  const timeline = Array.isArray(runtime.retryTimeline) ? runtime.retryTimeline.slice(-99) : [];
  timeline.push({ at, event: "retry", step: safeStep, retryCount });
  return {
    ...runtime,
    retryCounts: { ...counts, [safeStep]: retryCount },
    retryTimeline: timeline,
  };
}
