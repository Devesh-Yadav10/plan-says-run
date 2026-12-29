export type Progress = { readonly done: number; readonly of: number } | 'started';

// What a button says before and during the work it starts
export function progressLabel(
  progress: Progress | undefined,
  idle: string,
  started: string,
  counted: (done: number, of: number) => string,
): string {
  if (progress === undefined) return idle;
  return progress === 'started' ? started : counted(progress.done, progress.of);
}
