// The first call of the start can wait for Android to start Health Connect
export const ANSWER_LIMIT_MS = 10_000;

// Rejects when Health Connect doesn't answer, so that nothing waits for it for ever
export function answerInTime<T>(answer: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new DOMException('Health Connect did not answer', 'TimeoutError')),
      ANSWER_LIMIT_MS,
    );
  });
  return Promise.race([answer, expired]).finally(() => clearTimeout(timer));
}
