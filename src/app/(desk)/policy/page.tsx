import type { Metadata } from "next";
import { PolicyScreen } from "@/components/PolicyScreen";
import { policyFacts } from "@/engine/view";

export const metadata: Metadata = { title: "Policy" };

export default function PolicyPage() {
  const { activeId, open } = policyFacts();
  return <PolicyScreen activeId={activeId} open={open} />;
}
