// The verify-only door. It stands on the network and lets through verify pages, what they need to draw
// themselves, and nothing else. It can't change anything: it only ever forwards reads, to a desk that stays
// on this computer. There's no way to reach the desk's own screens or its data through it.
import { createServer, request as forward } from "node:http";

const ALLOWED = [
  /^\/verify\/[A-Za-z0-9-]{1,64}$/,
  /^\/verify\/[A-Za-z0-9-]{1,64}\/proof\.json$/,
  /^\/verify\/[A-Za-z0-9-]{1,64}\/opengraph-image(-[A-Za-z0-9]+)?$/,
  /^\/_next\/static\/[A-Za-z0-9._~-]+(\/[A-Za-z0-9._~-]+)*$/,
  /^\/fonts\/[A-Za-z0-9.-]+$/,
  /^\/icon\.svg$/,
  /^\/favicon\.ico$/,
];

/** Whether a request may pass. Looks at the raw path, so nothing can be hidden in dots or percent signs. */
export function doorAllows(method, rawUrl) {
  if (method !== "GET" && method !== "HEAD") return false;
  const path = String(rawUrl).split("?")[0];
  if (path.includes("..") || path.includes("%") || path.includes("\\") || path.includes("//")) return false;
  return ALLOWED.some((pattern) => pattern.test(path));
}

const REFUSED = "This door only opens verify links. The desk itself stays on the computer it runs on.\n";

/** Starts the door. Resolves once it's listening. */
export function openDoor({ port, deskPort, host = "0.0.0.0" }) {
  const server = createServer((incoming, outgoing) => {
    if (!doorAllows(incoming.method, incoming.url)) {
      outgoing.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      outgoing.end(REFUSED);
      return;
    }
    const upstream = forward(
      {
        host: "127.0.0.1",
        port: deskPort,
        method: incoming.method,
        path: incoming.url,
        // Only what a page read needs. Nothing a visitor sends can stand in for the desk's own requests.
        headers: { host: `127.0.0.1:${deskPort}`, accept: incoming.headers.accept ?? "*/*", "accept-language": incoming.headers["accept-language"] ?? "" },
      },
      (reply) => {
        outgoing.writeHead(reply.statusCode ?? 502, reply.headers);
        reply.pipe(outgoing);
      },
    );
    upstream.on("error", () => {
      outgoing.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
      outgoing.end("The desk isn't answering right now, so this can't be checked. Treat that as a no.\n");
    });
    upstream.end();
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve(server));
  });
}
