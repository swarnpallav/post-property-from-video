export function createLogger(scope: string) {
  const p = `[${scope}]`;
  return {
    log: (msg: string) => console.log(`${p} ${msg}`),
    warn: (msg: string) => console.warn(`${p} ${msg}`),
    error: (msg: string, stack?: string) => console.error(`${p} ${msg}`, stack ?? ''),
  };
}

export type AppLogger = ReturnType<typeof createLogger>;
