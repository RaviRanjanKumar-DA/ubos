/**
 * Small console logger: "<time> LEVEL [Context] message". Errors and warnings go to stderr.
 * Same calls as before: new Logger('Context').log/warn/error/debug(message, ...extra) and Logger.log(message, 'Context').
 */
type Level = 'LOG' | 'WARN' | 'ERROR' | 'DEBUG';

function write(level: Level, context: string | undefined, message: unknown, extra: unknown[]) {
  const text = message instanceof Error ? message.stack ?? message.message : typeof message === 'string' ? message : JSON.stringify(message);
  const tail = extra.filter((x) => x !== undefined && x !== null && x !== '').map((x) => (typeof x === 'string' ? x : x instanceof Error ? x.stack : JSON.stringify(x)));
  const line = `${new Date().toISOString()} ${level.padStart(5)} ${context ? `[${context}] ` : ''}${text}${tail.length ? ' ' + tail.join(' ') : ''}`;
  if (level === 'ERROR' || level === 'WARN') process.stderr.write(line + '\n');
  else process.stdout.write(line + '\n');
}

export class Logger {
  constructor(private readonly context?: string) {}
  log(message: unknown, ...extra: unknown[]) { write('LOG', this.context, message, extra); }
  warn(message: unknown, ...extra: unknown[]) { write('WARN', this.context, message, extra); }
  error(message: unknown, ...extra: unknown[]) { write('ERROR', this.context, message, extra); }
  debug(message: unknown, ...extra: unknown[]) { if (process.env.LOG_DEBUG === 'true') write('DEBUG', this.context, message, extra); }

  static log(message: unknown, context?: string) { write('LOG', context, message, []); }
  static warn(message: unknown, context?: string) { write('WARN', context, message, []); }
  static error(message: unknown, ...extra: unknown[]) { write('ERROR', undefined, message, extra); }
}
