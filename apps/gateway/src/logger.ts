export type LogLevel = "debug" | "info" | "warn" | "error";

export type LogFields = Readonly<Record<string, unknown>>;

export interface Logger {
  debug(message: string, fields?: LogFields): void;
  info(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  error(message: string, fields?: LogFields): void;
}

const SEVERITY: Readonly<Record<LogLevel, number>> = { debug: 10, info: 20, warn: 30, error: 40 };

function writeStdout(line: string): void {
  process.stdout.write(`${line}\n`);
}

/** One JSON object per line. Never pass secrets (tokens, headers) as fields. */
export function createLogger(level: LogLevel, sink: (line: string) => void = writeStdout): Logger {
  const emit = (at: LogLevel, message: string, fields?: LogFields): void => {
    if (SEVERITY[at] < SEVERITY[level]) {
      return;
    }
    sink(JSON.stringify({ ts: new Date().toISOString(), level: at, msg: message, ...fields }));
  };
  return {
    debug: (message, fields) => {
      emit("debug", message, fields);
    },
    info: (message, fields) => {
      emit("info", message, fields);
    },
    warn: (message, fields) => {
      emit("warn", message, fields);
    },
    error: (message, fields) => {
      emit("error", message, fields);
    },
  };
}

const noop = (): void => undefined;

export const silentLogger: Logger = { debug: noop, info: noop, warn: noop, error: noop };
