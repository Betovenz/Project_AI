function sortableUrl(value) {
  const entries = [...value.searchParams.entries()]
    .map(([key, item], index) => ({ key, item, index }))
    .sort((left, right) => left.key.localeCompare(right.key)
      || left.item.localeCompare(right.item)
      || left.index - right.index);
  value.search = "";
  for (const { key, item } of entries) value.searchParams.append(key, item);
  return value;
}

export function normalizeOutputUrl(value) {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return "";
  if (/^[A-Za-z]:[\\/]/.test(raw)) {
    return `windows:${raw.replace(/\\/g, "/").toLowerCase()}`;
  }
  try {
    const relative = raw.startsWith("/");
    const url = sortableUrl(new URL(raw, "https://blue-viral.invalid"));
    url.hash = "";
    if (relative && url.hostname === "blue-viral.invalid") return `${url.pathname}${url.search}`;
    return url.href;
  } catch {
    return raw;
  }
}

export function canonicalOutputIdentity(result) {
  if (String(result?.status || "") !== "completed") return "";
  const output = normalizeOutputUrl(result?.outputUrl);
  return output ? `${String(result?.projectId || "")}\u0000${output}` : "";
}

function metadataOf(result) {
  return result?.metadata && typeof result.metadata === "object" && !Array.isArray(result.metadata)
    ? result.metadata
    : {};
}

function primaryScore(result) {
  const aggregate = result?.sceneId == null ? 1_000 : 0;
  const metadata = Object.keys(metadataOf(result)).length * 10;
  const duration = Number.isFinite(Number(result?.durationSeconds)) ? 1 : 0;
  return aggregate + metadata + duration;
}

function choosePrimary(group) {
  return [...group].sort((left, right) => {
    const score = primaryScore(right) - primaryScore(left);
    if (score) return score;
    const rightTime = Date.parse(String(right?.updatedAt || right?.createdAt || "")) || 0;
    const leftTime = Date.parse(String(left?.updatedAt || left?.createdAt || "")) || 0;
    return rightTime - leftTime;
  })[0];
}

export function deduplicateResults(results) {
  const groups = new Map();
  const order = [];
  for (const result of Array.isArray(results) ? results : []) {
    const identity = canonicalOutputIdentity(result);
    const key = identity || `row:${String(result?.id || order.length)}`;
    if (!groups.has(key)) {
      groups.set(key, []);
      order.push(key);
    }
    groups.get(key).push(result);
  }

  return order.map((key) => {
    const group = groups.get(key);
    if (group.length === 1) return group[0];
    const primary = choosePrimary(group);
    const mergedSceneMetadata = Object.assign(
      {},
      ...group.filter((item) => item.sceneId != null).map(metadataOf),
    );
    return {
      ...primary,
      metadata: { ...mergedSceneMetadata, ...metadataOf(primary) },
    };
  });
}

function resultTime(result) {
  return Date.parse(String(result?.updatedAt || result?.createdAt || "")) || 0;
}

function expectedSceneCount(group) {
  const values = group.map((result) => Number(
    metadataOf(result).sceneCount
    ?? result?.sceneCount
    ?? 0,
  )).filter((value) => Number.isInteger(value) && value > 0);
  return values.length ? Math.max(...values) : 1;
}

function newestResult(group) {
  return [...group].sort((left, right) => resultTime(right) - resultTime(left))[0];
}

/**
 * Results gallery policy: one canonical output per project. Scene rows remain in
 * D1 for checkpoints and project lineage, but are not gallery cards when a
 * merged aggregate exists or a multi-scene run is still waiting for its final.
 */
export function selectTopLevelResults(results) {
  const deduplicated = deduplicateResults(results);
  const projects = new Map();
  const projectOrder = [];
  for (const result of deduplicated) {
    const key = String(result?.projectId || `row:${result?.id || projectOrder.length}`);
    if (!projects.has(key)) {
      projects.set(key, []);
      projectOrder.push(key);
    }
    projects.get(key).push(result);
  }

  const selected = [];
  for (const key of projectOrder) {
    const group = projects.get(key);
    const aggregates = group.filter((result) => result?.sceneId == null
      && result?.status === "completed"
      && normalizeOutputUrl(result?.outputUrl));
    if (aggregates.length) {
      selected.push(newestResult(aggregates));
      continue;
    }

    const terminalFailures = group.filter((result) => result?.status === "failed"
      || result?.status === "stopped"
      || result?.queueStatus === "failed"
      || result?.queueStatus === "stopped");
    if (terminalFailures.length) {
      selected.push(newestResult(terminalFailures));
      continue;
    }

    const completedScenes = group.filter((result) => result?.sceneId != null
      && result?.status === "completed"
      && normalizeOutputUrl(result?.outputUrl));
    const queueIsTerminal = completedScenes.some((result) => result?.queueStatus === "completed");
    const hasNoQueueTruth = completedScenes.every((result) => result?.queueStatus == null);
    if (expectedSceneCount(group) === 1 && completedScenes.length && (queueIsTerminal || hasNoQueueTruth)) {
      selected.push(newestResult(completedScenes));
    }
  }

  return selected.sort((left, right) => resultTime(right) - resultTime(left));
}
