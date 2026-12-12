// Work the visitor can stop: its result, or the signal's reason as soon as the signal aborts. Work that ignores the
// signal keeps running, and its late result is dropped.

export function untilStopped<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) {
    return work;
  }
  // A signal stopped before the work began fires no further `abort` event, so the wait ends here.
  if (signal.aborted) {
    work.catch(() => {});
    return Promise.reject(signal.reason);
  }
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}
