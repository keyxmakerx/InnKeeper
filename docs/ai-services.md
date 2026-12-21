# AI services: what differs and where it comes from

Read this before changing `crates/inn-providers`. Services change their formats,
so check the linked page first. Checked December 2026. Nobody had real keys at
the time: the replies in `crates/inn-providers/tests/replies` follow the
documentation and are not recordings.

| Service | Documentation |
|---|---|
| OpenAI | [Chat completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create.md), [errors](https://developers.openai.com/api/docs/guides/error-codes.md) |
| OpenRouter | [Streaming](https://openrouter.ai/docs/api/reference/streaming.md), [errors](https://openrouter.ai/docs/api/reference/errors-and-debugging.md), [reasoning](https://openrouter.ai/docs/guides/best-practices/reasoning-tokens.md), [`provider.zdr`](https://openrouter.ai/docs/guides/routing/provider-selection.md) |
| Ollama | [OpenAI format](https://docs.ollama.com/api/openai-compatibility.md), [allowed web addresses](https://docs.ollama.com/faq.md) |
| llama.cpp | [Server](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md) |
| Anthropic | [Streaming](https://platform.claude.com/docs/en/api/messages-streaming), [stop reasons](https://platform.claude.com/docs/en/api/handling-stop-reasons.md) |
| Gemini | [Generate content](https://ai.google.dev/api/generate-content), [errors](https://aistudio.google.com/docs/api-errors?generate-content=true) |

## Choices that are easy to undo by accident

- **Sampling settings are left out for models that refuse them.** Claude after
  4.6 and OpenAI's reasoning models answer 400 to `temperature` and `top_p`.
  `Service::accepts` tells the screens, so they can say so. Unknown names from
  these two companies count as new models.
- **Anthropic and Gemini requests start and end with the user.** A greeting gets
  a short user turn before it. A request that ends on the character's reply gets
  one after it that asks to continue, because current Claude models refuse to
  complete a reply they are handed.
- **Instructions in the middle of a chat** stay in place for the OpenAI format
  and join the user's turn for the other two.
- **A reply is whole only if the service said why it ended.** Anything else is an
  error, so a dropped connection never looks like a finished message.
- **`max_tokens` includes hidden thinking** on models that think. A low limit can
  end a reply before its first word, with the reason `length`.
- **"Too long" is partly recognised by its wording**, because Anthropic, Google
  and vLLM have no code for it. A miss shows the general error.
- **A refusal is shown as one.** Anthropic can retry on another model, but that
  would send the text to a model the user did not pick.
- **The key is never in the address.** Gemini's examples put it there.

## Privacy switches

| Service | Sent |
|---|---|
| OpenAI, Gemini | `store: false`, always |
| OpenRouter | `provider.zdr: true` and `data_collection: "deny"`. Always for global services. Users can turn it off for their own, because it hides some models |
| Others | No such switch in the request. What they keep is set by the account |
