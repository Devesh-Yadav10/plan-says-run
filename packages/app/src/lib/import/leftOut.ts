const LEFT_OUT_WHOLE = /^(Keeping no record of|Skipping) /;

// Logs a warning of the import without the ids and values it names
export const warnLeftOut = (message: string) =>
  console.warn(
    LEFT_OUT_WHOLE.test(message)
      ? 'A run or activity was left out'
      : 'Part of a run or activity was left out',
  );
