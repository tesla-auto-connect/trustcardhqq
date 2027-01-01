// Structured, dependency-free logging shared by the browser app and the Node
// scripts. One record shape everywhere means a client error, a pipeline warning
// and a health-check failure can be read, filtered and shipped by one tool:
//
//   { ts, level, scope, event, data, session, route }
//
// The ring buffer keeps the last records in memory so an error boundary or the
// health check can attach recent context without a logging backend.

const LEVELS = Object.freeze({ debug: 10, info: 20, warn: 30, error: 40, silent: 100 });
const BUFFER_LIMIT = 200;
// Values under these keys never reach a sink: auth tokens, passwords and the
// personal identifiers the app is careful about (NIN, phone, email).
const SENSITIVE_KEY = /(pass|secret|token|authorization|apikey|api_key|service_?role|nin|phone|whatsapp|email|otp)/i;

export function redact(value, depth = 0) {
  if (value == null || depth > 3) return value;
  if (typeof value === "string") return value.length > 300 ? `${value.slice(0, 300)}…` : value;
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => redact(item, depth + 1));
  if (value instanceof Error) return { name: value.name, message: value.message, code: value.code || "" };
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] = SENSITIVE_KEY.test(key) ? "[redacted]" : redact(item, depth + 1);
  }
  return out;
}

export function createLogger({
  scope = "app",
  level = "info",
  sink = null,
  clock = () => new Date(),
  bufferLimit = BUFFER_LIMIT
} = {}) {
  let minLevel = LEVELS[level] ?? LEVELS.info;
  const buffer = [];

  function write(record) {
    buffer.push(record);
    if (buffer.length > bufferLimit) buffer.splice(0, buffer.length - bufferLimit);
    if (sink) {
      try {
        sink(record);
      } catch {
        // A broken sink must never break the caller.
      }
      return;
    }
    const target = record.level === "error" ? console.error
      : record.level === "warn" ? console.warn
        : record.level === "debug" ? console.debug
          : console.info;
    const line = `[${record.scope}] ${record.event}`;
    if (record.data && Object.keys(record.data).length) target(line, record.data);
    else target(line);
  }

  function emit(level, event, data = null, extra = {}) {
    if ((LEVELS[level] ?? 0) < minLevel) return null;
    const record = {
      ts: clock().toISOString(),
      level,
      scope,
      event: String(event || "log"),
      data: data ? redact(data) : null
    };
    if (extra.session) record.session = extra.session;
    if (extra.route) record.route = extra.route;
    write(record);
    return record;
  }

  return {
    scope,
    debug: (event, data, extra) => emit("debug", event, data, extra),
    info: (event, data, extra) => emit("info", event, data, extra),
    warn: (event, data, extra) => emit("warn", event, data, extra),
    error: (event, data, extra) => emit("error", event, data, extra),
    child: (childScope, overrides = {}) => createLogger({
      scope: childScope,
      level: overrides.level || Object.keys(LEVELS).find((name) => LEVELS[name] === minLevel) || "info",
      sink: overrides.sink || sink,
      clock,
      bufferLimit
    }),
    recent: (limit = 50, filter = null) => buffer
      .filter((record) => !filter || filter(record))
      .slice(-limit),
    clear: () => buffer.splice(0, buffer.length),
    setLevel: (next) => {
      minLevel = LEVELS[next] ?? minLevel;
      return minLevel;
    },
    level: () => Object.keys(LEVELS).find((name) => LEVELS[name] === minLevel) || "info"
  };
}

// The logger every module shares. `setLoggerSink` swaps in a remote sink once,
// without every module needing to know where records go.
export function setLoggerSink(sink, { scope = "swiftfind", level = "info" } = {}) {
  return createLogger({ scope, level, sink });
}

export const logger = createLogger({ scope: "swiftfind" });

export { LEVELS };
