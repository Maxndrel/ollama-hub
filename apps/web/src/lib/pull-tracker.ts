export interface TrackedProgress {
  readonly digest?: string | undefined;
  readonly completed?: number | undefined;
  readonly total?: number | undefined;
}

/**
 * Ollama reports progress per layer (digest). This keeps the latest numbers for every
 * layer and returns the overall percentage, so the bar does not jump back to 0 for each
 * new layer. Returns null until at least one layer has a known size.
 */
export function createPullTracker(): (progress: TrackedProgress) => number | null {
  const layers = new Map<string, { completed: number; total: number }>();

  return (progress) => {
    if (progress.digest !== undefined && progress.total !== undefined && progress.total > 0) {
      layers.set(progress.digest, {
        completed: Math.min(progress.completed ?? 0, progress.total),
        total: progress.total,
      });
    }
    let completed = 0;
    let total = 0;
    for (const layer of layers.values()) {
      completed += layer.completed;
      total += layer.total;
    }
    return total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : null;
  };
}
