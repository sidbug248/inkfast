// The first thing every request meets. The desk only answers to its own name on this computer, so a page on
// another site can't reach it by pointing a made-up web address here, and nobody on the network can read it,
// even if the server was started some other way. --desk-on-network opens it for half an hour at most. The share door talks to the desk from this computer.
import { NextResponse, type NextRequest } from "next/server";
import { deskOnNetwork, publicDemo } from "@/lib/network";

const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);

const nameOf = (host: string) => (host.startsWith("[") ? host.slice(0, host.indexOf("]") + 1) : host.split(":")[0]).toLowerCase();

export function proxy(request: NextRequest) {
  // The public sample holds nothing private and refuses every change, so it answers to whatever address it's hosted at.
  if (publicDemo() || deskOnNetwork().on || LOCAL.has(nameOf(request.headers.get("host") ?? ""))) {
    // The desk's frame needs the address to mark the menu. Only this sets it: anything sent in under that name is replaced.
    const headers = new Headers(request.headers);
    headers.set("x-inkfast-path", request.nextUrl.pathname);
    return NextResponse.next({ request: { headers } });
  }
  return new NextResponse("This desk only answers on this computer.\n", { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
