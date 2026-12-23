import type { ModelPurpose } from "../../protocol/ModelPurpose";

type Listed = {
  id: string;
  name: string;
  purpose?: ModelPurpose;
  context_tokens: number | null;
  tools?: boolean | null;
  reads_scans?: boolean;
};

/** What a service's list says about a model, in one line. */
export function aboutModel(model: Listed): string {
  const { id, name, purpose = "chat", context_tokens, tools, reads_scans } = model;
  const writes = purpose === "chat" && !reads_scans;
  return [
    id !== name && id,
    purpose === "decisions" && "only directs scenes",
    purpose === "pictures" && "makes pictures",
    purpose === "speech" && "reads aloud",
    reads_scans && "only copies text out of pictures",
    context_tokens && `reads ${context_tokens.toLocaleString()} tokens`,
    writes && tools === true && "can use tools",
    writes && tools === false && "cannot use tools",
  ]
    .filter(Boolean)
    .join(", ");
}
