// The verify link a desk hands out. Pure, so the screen, the PDF stamp and the tests build the same link.
//
// A signed receipt's link carries its fingerprint (fp). Once something has been added after signing, it also pins the
// chain as it is now: n, how many records there are, and head, the hash of the last one. Records added later are
// fine. A chain that's shorter than n, or whose nth record isn't head, had something taken away, and the link says No.
// Links without n and head check as they always did (spec/receipt-v0.4.json).

type Linkable = { id: string; stamp?: { digest: string } | null; addenda?: { hash: string }[] };

export function verifyPath(receipt: Linkable): string {
  const base = `/verify/${receipt.id}`;
  if (!receipt.stamp) return base;
  const chain = receipt.addenda ?? [];
  return `${base}?fp=${receipt.stamp.digest}${chain.length ? `&n=${chain.length}&head=${chain[chain.length - 1].hash}` : ""}`;
}
