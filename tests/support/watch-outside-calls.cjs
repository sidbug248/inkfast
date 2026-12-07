// Loaded into the test server before anything else. Writes down every attempt to reach another machine,
// so a test can prove the running server makes no outside calls. It watches and records. It blocks nothing.
const { appendFileSync, mkdirSync } = require("node:fs");
const net = require("node:net");
const { isIP } = require("node:net");

// Inside the test data folder, which only test-server.mjs clears, and only before this starts.
const LOG = process.env.INKFAST_WATCH_LOG || "desk-data-test/outside-calls.log";
const isLocal = (host) => !host || host === "localhost" || host === "::1" || host === "::" || host === "0.0.0.0" || /^127\./.test(host) || host === "::ffff:127.0.0.1";

mkdirSync(require("node:path").dirname(LOG), { recursive: true });
appendFileSync(LOG, "");

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = typeof first === "object" && first !== null ? first.host : typeof args[1] === "string" ? args[1] : undefined;
  const socketPath = typeof first === "object" && first !== null ? first.path : undefined;
  if (!socketPath && !isLocal(host)) appendFileSync(LOG, `${host}${isIP(host ?? "") ? "" : " (name)"}\n`);
  return connect.apply(this, args);
};
