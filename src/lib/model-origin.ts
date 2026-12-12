import type { ModelHost, Tool } from "./types";

// A model's origin: who provides it, and where it ran. Optional on every tool, for people and for agents.

export const MODEL_HOSTS: ModelHost[] = ["provider_cloud", "this_computer", "unknown"];

export const isModelHost = (value: unknown): value is ModelHost => typeof value === "string" && (MODEL_HOSTS as string[]).includes(value);

/** The choices a person sees when filing. */
export const HOST_CHOICE: Record<ModelHost, string> = {
  provider_cloud: "The provider's cloud",
  this_computer: "This computer",
  unknown: "Not known",
};

export const hasOrigin = (tool: Tool) => Boolean(tool.provider || tool.ran_in);

/** One plain sentence for a receipt or a verify page. companyName says whose computer "this computer" was. */
export function originWords(tool: Tool, companyName: string): string {
  const from = tool.provider ? `From ${tool.provider}. ` : "";
  const where =
    tool.ran_in === "provider_cloud"
      ? `Ran in ${tool.provider ? `${tool.provider}'s` : "the provider's"} cloud.`
      : tool.ran_in === "this_computer"
        ? `Ran on a computer at ${companyName}, not in a provider's cloud.`
        : tool.ran_in === "unknown"
          ? "Where it ran isn't known."
          : "";
  return `${from}${where}`.trim();
}

/** The short form for the PDF stamp: "Claude Sonnet 5.5, Anthropic, provider's cloud". */
export function originShort(tool: Tool): string {
  const where = tool.ran_in === "provider_cloud" ? "provider's cloud" : tool.ran_in === "this_computer" ? "on the company's computer" : tool.ran_in === "unknown" ? "ran where unknown" : "";
  return [tool.model ?? tool.tool, tool.provider, where].filter(Boolean).join(", ");
}
