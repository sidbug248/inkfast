// How screens ask the desk to change something. Plain JSON to our own address.
export type DeskReply<T> = { ok: true; data: T } | { ok: false; status: number; error: string; fields: Record<string, string> };

export async function deskPost<T = unknown>(path: string, body: unknown = {}): Promise<DeskReply<T>> {
  try {
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = (await response.json()) as T & { error?: string; fields?: Record<string, string> };
    if (response.ok) return { ok: true, data };
    return { ok: false, status: response.status, error: data.error ?? "That didn't save. Try again.", fields: data.fields ?? {} };
  } catch {
    return { ok: false, status: 0, error: "That didn't save. Check that Inkfast is still running, then try again.", fields: {} };
  }
}
