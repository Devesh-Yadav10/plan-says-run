const CLEAR_LIMIT_MS = 10_000;

// For a delete, which a call that never answers must not block, also before the first render.
// task: the reason it failed, or undefined when it worked
export async function withinLimit(
  what: string,
  task: (limit: AbortSignal) => Promise<string | undefined>,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new AbortController();
  const expired = new Promise<string>((resolve) => {
    timer = setTimeout(() => {
      limit.abort();
      resolve('timeout');
    }, CLEAR_LIMIT_MS);
  });
  const failure = await Promise.race([task(limit.signal), expired]).finally(() =>
    clearTimeout(timer),
  );
  if (failure === undefined) return true;
  console.error(`Could not ${what}: ${failure}`);
  return false;
}
