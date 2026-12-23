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
| Gemini | [Generate content](https://ai.google.dev/api/generate-content), [errors](https://aistudio.google.com/docs/api-errors?generate-content=true), [tools](https://ai.google.dev/gemini-api/docs/generate-content/function-calling.md.txt), [signatures](https://ai.google.dev/gemini-api/docs/generate-content/thought-signatures) |
| RedPill | [Chat](https://docs.redpill.ai/api-reference/chat/create-a-chat-completion.md), [keeping nothing](https://docs.redpill.ai/guides/zero-data-retention.md), [protected hardware](https://docs.redpill.ai/confidential-ai/trust-boundary) |
| NanoGPT | [Overview](https://docs.nano-gpt.com/introduction), [choosing companies](https://docs.nano-gpt.com/api-reference/miscellaneous/provider-selection), [models](https://docs.nano-gpt.com/api-reference/endpoint/models) |
| Featherless | [Overview](https://featherless.ai/docs/api-overview-and-common-options), [models](https://featherless.ai/docs/api-reference-models) |
| Arli AI | [Overview](https://www.arliai.com/docs/api) |
| Infermatic | [Overview](https://ui.infermatic.ai/docs) |
| Hemmingway Unlocked | [Guide](https://hemmingway.io/blog/hemmingway-unlocked-api/), [privacy](https://hemmingway.io/privacy/), [terms](https://hemmingway.io/terms/#additional-rules-for-hemmingway-unlocked) |
| Lebrel | [Docs](https://lebrel.ai/docs), [privacy](https://lebrel.ai/privacy), [terms](https://lebrel.ai/terms) |
| Maple | [Its program](https://maple.ai/docs/proxy), [settings](https://maple.ai/docs/proxy/configuration), [privacy](https://maple.ai/privacy), [terms](https://maple.ai/terms) |

## Choices that are easy to undo by accident

- **Settings are left out for models that do not use them.**
  `crates/inn-providers/src/settings.rs` has one answer for each setting and
  model, with the page and day it was read. Unknown names from OpenAI, Anthropic
  and Google count as new models, and those decide most things by themselves.
- **Every message keeps a block of its own** in the Anthropic and Gemini formats.
  Joined to the next one, it would read differently a turn later, and the opening
  of the chat would no longer repeat.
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

## Calls straight from the browser

OpenAI, OpenRouter, xAI, Anthropic and Gemini all let a web page call them: they
answer the browser's question beforehand (the CORS preflight) with a yes for our
headers. Checked on 21 December 2026 without an account. At OpenAI, OpenRouter
and xAI we also checked that the page may read the answer to a wrong key. Local
programs have to be told the address of this site first, such as with
`OLLAMA_ORIGINS`.

RedPill, NanoGPT (at `api.nano-gpt.com`), Featherless, Arli AI, Infermatic, Lebrel
and Hemmingway do the same, checked on 22 December 2026 for the chat and the list of models. The page may
read their answer to a wrong key too. The lists of RedPill, NanoGPT, Lebrel and Hemmingway are public,
so there a wrong key shows only with the first message. Lebrel refuses a page that sends
a key with the question for its list, so `models_call` leaves the key out.

Each address in the page's policy is also a place that injected code could send
stories to. So only hosts that serve nothing but an API go in. `nano-gpt.com` is a
whole website, and a browser ignores the path in a policy after a redirect. OpenRouter and
Hemmingway have no separate host to choose. Our requests carry no cookies, so being signed
in there changes nothing.

## Services with a monthly price

RedPill, NanoGPT, Featherless, Arli AI, Infermatic, Lebrel and Hemmingway. Their pages were read on
22 December 2026, and nobody had a key. What the screens say about storing is what
each says about itself, and names who says it.

- **RedPill** says that everything at its address runs in protected hardware and that
  its gateway stores no text ([privacy](https://redpill.ai/privacy)). It gives out signed
  proof, which we do not check, so no screen may call it proven. Hardware says nothing
  about what is kept, so `aci_verified` and `zdr` go out together. Section 19 of its
  [terms](https://redpill.ai/terms) lets it use content to improve its service. Without a model that
  fits, RedPill answers 404 or 503. Nothing asks again without them.
- **NanoGPT** passes text on to other companies and calls `zdr` "best effort"
  ([privacy guide](https://nano-gpt.com/privacy-guide)). Any choice of company, such as
  `only`, is billed beside the monthly plan. `zdr` is not among those, but nobody has seen
  a bill. The list we ask for has only what the plan covers. Its terms forbid sexual
  content with Anthropic models.
- These two and OpenRouter read `provider` in the OpenAI format, so `Service::takes`
  lets nothing go to them in another one. NanoGPT also takes it at `/v1/messages`, which
  nobody has tried.
- `Service::takes` also keeps pictures away from both. NanoGPT says that `zdr`
  ["does not cover image generation or editing"](https://docs.nano-gpt.com/api-reference/image-generation),
  and RedPill's page on keeping nothing does not name making pictures. At NanoGPT, a model
  name with `:memory` stores the conversation and `:online` searches the web with it, so
  both need a person's own key and the switch off. `:online` does the same at OpenRouter.
- **Featherless** and **Infermatic** sell their personal plans for one person, so `/admin`
  does not suggest them. Featherless has tens of thousands of models, and we ask only for
  what the key's plan can use, at most 1,000.
- **Arli AI** and Infermatic have no switch in the request.
- **Lebrel** runs the models whose names begin with `lebrel/` itself, in protected
  hardware with signed proof that we do not check. It passes all others on to companies
  whose own terms ["may include storing it"](https://lebrel.ai/privacy). No request can ask
  them not to, so `Service::takes` and the list of models leave them out unless a person
  turns the switch off for their own key. Without `max_tokens` its replies end at 2,048
  tokens. It advises against a key in a web page. That is about websites that hand out
  their owner's key, while here each person's key stays in their own browser.
- **Hemmingway Unlocked** sells a personal plan for one person, so `/admin` does not suggest
  it. A key made for Unlocked reaches its one model under every name in the list. A check
  reads each message first, and a refusal comes as 403 with `wise_refused`, which says
  nothing about the key. Its pages do not say whether a refused message is kept. A prepaid
  key needs a header that says the person is an adult, which we do not send. It describes only
  the OpenAI format and no pictures, so `Service::takes` refuses the rest.
- Featherless, Arli AI and RedPill do not say whether they train on text. Featherless's
  page on privacy is from June 2024.

## Maple

Maple works only through its own program, which locks the text for Maple's protected
computers and says that it checks their proof. Inside the program the text is readable, so
what counts is who runs it. Nobody had a key: everything was tested with a stand-in.

- **For everybody**, the program runs beside the server as `maple-proxy` (`compose.yaml`).
  Only this name may be asked without https and still not count as "run by whoever runs
  this server" (`stays_nearby`), because Maple reads the text. At another address in the
  home network nobody can tell, so the form in `/admin` says to leave the address alone.
- **With a key of one's own**, it runs on the person's own computer. The service carries
  `through: "maple"`, and InnKeeper refuses every address but this computer's, in the form
  and again before each request. So no such key reaches the program beside the server,
  whose owner could read along, and the content policy needs no new address. `staysHere` says
  whether text stays on the computer. Use it, not `isLocal`, for anything people read.
- **The key goes into InnKeeper, never into the program.** With web pages let in, the
  program takes a key only from each request. It has no setting for which pages. "Maple
  Research" and the Docker image let web pages in, "Maple Work" does not.
- **Name no setting for Maple's address** in the app or the guide. With plain http to the
  same computer, the program stops checking Maple's proof.
- For adult stories take its DeepSeek and not its Inkling, whose maker
  [forbids explicit content](https://thinkingmachines.ai/model-acceptable-use-policy/).

## A user's own services

`Models` (`web/src/app/ai/mine.svelte.ts`) holds every model a person can use, and
`AiPage.svelte` is the screen for it. Each service is one `provider` record with
its address, key and the models the person picked. The default model is in a
`settings` record of its own.

- The id of the record is the service's name in a roleplay's list. A changed address
  or kind makes a new record, so the app asks again.
- `ModelRef::service` is what `readerOf` gives: a `ServiceRef`.
- A default that is gone is asked for again. It is never replaced by itself.
- "How it writes" keeps a person's own settings for a model beside the default, in the one
  `settings` record about AI, because the list of own services has no entry for models that
  the admin offers. They follow a service that moves and go when it is removed. The screen
  shows what the service does by itself as the value that changes nothing.
- OpenRouter's usual list of models is public and says nothing about the key, so we
  ask for `/models/user`, which needs it.
- Answers are limited as on our server: 64 KB for a failure, 8 MB and one minute for
  the list of models, 15 minutes for a reply.
- **Ollama with its MLX engine**, so on a Mac, keeps conversations on disk for
  24 hours. `OLLAMA_KV_CACHE_DISK_SIZE=0` turns that off, and the form says so.

## How much was used

One line for each service, `ui/Usage.svelte`, shows what the service says and what
InnKeeper counted. `meter.ts` puts it into words for both the app and `/admin`.

- **RedPill, NanoGPT and OpenRouter say how much was used** (`usage_call`). The browser
  asks for a person's own key, and the server for one that the admin pays for. The question
  needs the key, so it also shows a wrong one while a person adds a service. Nobody has seen a
  real answer. All others say nothing, and the line says so.
- **A person's own replies** are counted by their browser for each service of their own,
  each model the admin offers, and each day (`uses.svelte.ts`). Each browser keeps one
  encrypted `settings` record, `about: "ai_use"`, for seven days. It names no story. The
  server stores how often a record was saved, so the counts wait in memory for up to 15
  minutes, or until the tab is hidden or this page opens. A browser that is not used again
  keeps its last days for longer.
- **The server** counts requests to each global service by week, for everyone together. It
  shows the admin only finished weeks, rounded up to tens, and only those that began after
  three of the people who are here now had joined. It asks a service about its own meter
  only when the admin presses. It writes down what one
  person used only while they have a daily limit, and only for today.

## Errors

People see a service's own words only for their own services. For a global one
they get the code alone, because the words can name the admin's organisation,
credit, email address, network or part of the key.

**`out_of_credit`** means that waiting does not help: no credit, a limit on money
is reached, or the plan has ended or leaves out this model. **`not_allowed`** is a
403 without another reason: the key is known, but not for this. A 403 that may be
about the text counts as `refused`, which neither the log nor the admin sees. Read on
22 December 2026, never tried for real:

| Service | How it says so |
|---|---|
| Any | 402 |
| [OpenAI](https://developers.openai.com/api/docs/guides/error-codes.md) | 429 with `credit_balance_exhausted`, `insufficient_quota` or one of four codes for spending limits |
| [Anthropic](https://platform.claude.com/docs/en/api/errors) | 402 `billing_error`, or 429 with `enforced_spend_limit_reached`. A limit that people set for themselves is a plain 400 |
| [OpenRouter](https://openrouter.ai/docs/api/reference/errors-and-debugging.md) | 402, or 403 with a `limit_source`. With `openrouter_in_flight_budget` it is only busy |
| [Gemini](https://aistudio.google.com/docs/api-errors?generate-content=true) | 402 with `RESOURCE_EXHAUSTED`. The same with 429 is a rate limit |
| NanoGPT | 402, or 429 with a code for a limit in dollars |
| Hemmingway | 402, or 403 `not_in_wise` once the membership has ended. 429 `allowance` passes by itself |
| Lebrel, RedPill | 402. Lebrel also holds back credit for a moment |
| xAI, Featherless | Their pages do not say, so the general error can come |

The words name the model, and claim nothing about the account for certain. After
either answer, or a key that is not accepted, the memory, the Ledger, the scene
director and other work that nobody waits for leave this model alone until somebody
writes or presses something. People with a shared model read that they did nothing
wrong and can pick another one. The admin sees a line at the service: which of the
three, and since which day. The server keeps that in memory only, without the
time, the person or the model, until an answer works, the service is changed or the
server restarts.

Two errors come from watching the reply itself, the same way on the server and in
the browser:

- **`silent`**: nothing came for 5 minutes before the first word, or for one
  minute after it. Thinking counts as words. Any byte starts the time again, also
  a comment such as OpenRouter's `: OPENROUTER PROCESSING`. The server also ends
  every reply after 15 minutes, with `timed_out`.
- **`refused`**: the service marked the answer as a refusal or blocked it. OpenAI
  has the field `refusal` and the reason `content_filter`, Anthropic the reason
  `refusal`, and Gemini a `blockReason` and several reasons to finish. The words
  of a marked refusal are dropped. Part of a reply can come before the error. We
  never judge the words: a model that declines in plain text has replied.

## Tool calls

Nothing here or on the server runs a tool. A finished call comes out as one
event, and the browser decides what to do with it.

- **Calls come out only when they are complete.** Those of a reply that was cut
  short or refused are dropped. Arguments that are not a JSON object are an error.
- **`ToolCall::state` must be sent back unchanged.** Gemini 3 refuses to go on
  without its signature, and OpenRouter wants its reasoning notes back. The state
  names its model, so switching models in between is safe: Gemini then gets the
  placeholder its documentation allows.
- **Anthropic's thinking blocks are not kept.** They are optional, and sending
  them back after any change to the chat is refused.
- **Every call needs an answer** right after it, or Anthropic and OpenAI refuse
  the request. Whoever shortens a chat must cut before the call, not after it.
- Some local servers number every call 0 or end with `stop`. Both are handled.

**Some OpenAI models take tools only in the Responses format**, which we do not
speak: GPT-6 Astra and GPT-6.1 Sol according to
[OpenAI](https://developers.openai.com/api/docs/guides/reasoning), and there are
reports about GPT-5.6. `Accepts::tools` says no for the first two. For any other
model a refusal comes back as the error `no_tools`.

**Which models take tools** is in the lists of OpenRouter and RedPill
(`supported_parameters`), NanoGPT (`capabilities.tool_calling`) and Featherless
(`features.tool_use`). The others do not say, so whoever offers the model does. No list
says that a model only copies text out of pictures. That goes by `ocr` in its name.

## Answers from a list

`ChatRequest::choices` holds the reply to numbered answers, for the small AI that
directs a scene. All three formats take a JSON Schema for it
([OpenAI](https://developers.openai.com/api/docs/guides/structured-outputs),
[Anthropic](https://platform.claude.com/docs/en/build-with-claude/structured-outputs),
[Gemini](https://ai.google.dev/gemini-api/docs/structured-output)), and so do
Ollama, llama.cpp, KoboldCpp, LM Studio and vLLM.

- **Only numbers go into the schema.** Anthropic keeps schemas for up to 24 hours
  after their last use, apart from the messages. A character's name would stay
  there.
- **No service is trusted to keep to it.** Claude 5.6 can end with
  `schema_enforcement_failed`, and some services behind OpenRouter treat a schema
  as a hint. `read_choices` checks each answer, and whoever asks needs a rule for
  going on without one.
- A model that refuses the schema is asked once more without it.
- Gemini's documents disagree about the names of the fields. `responseMimeType`
  with `responseJsonSchema` is what a real request accepted on 22 December 2026.

## Models that only decide

A few small models write nothing. They get a text and questions, and answer with
how likely each option is. That suits directing a scene: one short request, no
words to check, and a second choice when the first is not sure. `decide` in the
app asks them, through `POST /api/relay/decide` for a global one.

The format is `POST /v1/systemone`, spoken by
[Ollama](https://docs.ollama.com/api/systemone), llama.cpp,
[LM Studio](https://lmstudio.ai/docs/developer/jev-compat/systemone) and
[OpenRouter](https://openrouter.ai/docs/api/api-reference/systemone/submit-a-system-one-request)
beside the OpenAI format, under the same address and key. So it is no kind of
service. `ModelPurpose` says it of a model, and each request takes only models of
its purpose.

- OpenRouter's list tells which models only decide, once asked for them
  (`output_modalities=text,decisions`). The others do not say, so the person
  chooses it beside the model.
- **The order of options and of the parts of the state is kept**, because the
  model reads them in that order.
- `choice` gives a likelihood for each option and `noul` the one of yes. We ask no
  other kind. Anything that is not a number from 0 to 1 counts as no answer.
- The service's own words never come back for a global model and are never logged:
  llama.cpp quotes the request in its errors.
- `cache_prompt` is never sent. With it, llama.cpp keeps the text for the next
  request.
- At most 16 questions with 64 options, 512 KB and two minutes. The models read far
  less, and then the answer is `context_too_long`.
- OpenRouter gets the same privacy switches as for a chat.

## Pictures

`makePicture` in the app asks a model whose purpose is `pictures`, straight from the
browser for a user's own service and through `POST /api/relay/picture` for a global
one. The rules are in section 7 of `architecture.md`, "Pictures by AI".

| Service | Request | To know |
|---|---|---|
| [OpenAI](https://developers.openai.com/api/reference/resources/images/methods/generate) | `POST /images/generations` | Refuses `response_format`. Keeps requests for up to 30 days to look for abuse, unless the account has another agreement |
| [OpenRouter](https://openrouter.ai/docs/guides/overview/multimodal/image-generation) | The same, with `aspect_ratio` and `provider` | Without `response_format: "b64_json"` it may store the picture and send its address. We send `zdr`, but nobody has seen it work for pictures, so no screen may promise it |
| RedPill, NanoGPT, Lebrel, Hemmingway | None. `Service::takes` refuses | See "Services with a monthly price" |
| stable-diffusion.cpp, LocalAI and others | The same, with `size` | |
| [Gemini](https://ai.google.dev/gemini-api/docs/generate-content/image-generation) | `:generateContent` with `responseModalities: ["IMAGE"]` | Never tried for real. Google's page shows `responseFormat` in one place and its libraries send `imageConfig`, so we do. Drafts carry `thought: true` and are skipped. A refusal comes as a good answer without a picture. Each picture carries Google's invisible SynthID mark |
| [ComfyUI](https://docs.comfy.org/development/comfyui-server/comms_routes) | `POST /api/prompt`, and the picture over `/ws` | See "ComfyUI" below |
| [AUTOMATIC1111](https://github.com/AUTOMATIC1111/stable-diffusion-webui/wiki/API), KoboldCpp, stable-diffusion.cpp | `POST /sdapi/v1/txt2img`, a service kind of its own | See below |

- **`picture_call` is the only place that builds a request.** It puts our words about
  adults last, on a line of their own, because AUTOMATIC1111 drops the rest of a line
  after a `#`. `pictureWords` gives them to the screen.
- **Every `<` and `>` in a description is replaced.** stable-diffusion.cpp runs
  `<sd_cpp_extra_args>` from the description, which could replace all of it, and
  AUTOMATIC1111 loads files named by `<lora:…>`.
- **Nothing in a description may reach past its end**, where our words stand. In
  AUTOMATIC1111 and the like, a `[` or `(` that nothing closes changes how much everything
  after it counts, `#` hides the rest of a line from the brackets, and `AND` begins
  another picture. `plain` takes out `[`, `]`, `\`, `#`, control characters and every
  `(` or `)` without a partner, and writes `AND` small. `(rain:1.3)` still works, with
  plain numbers up to 2, because `(x:1000)` would drown everything else. Every other `:`
  at the end of a bracket goes, so it never matters what a program takes for a number.
  Of brackets inside brackets only the outermost pair stays, because their weights are
  multiplied.
  Not covered: what an owner switches on or adds, such as `compel` in SD.Next, or an
  extension that reads `{a|b}`.
- **AUTOMATIC1111 writes the last description to `params.txt`** unless it was started
  with `--no-prompt-history`. `GET /sdapi/v1/cmd-flags` tells, and we ask before every
  picture. A global service that writes gets nothing (`keeps_record`). Users can go on
  with a program of their own. That answer also holds the program's passwords, so all
  but the one value is dropped. The other programs with this format answer 404.
- Never send `override_settings`, `script_name` or `alwayson_scripts`. They change the
  program for everybody. So its model is whatever it has loaded.
- Its key is `name:password` from `--api-auth`. A key without a colon goes out as a
  bearer token, which the other programs want.
- Closing the page does not stop AUTOMATIC1111, which only knows how to stop whatever
  runs at the moment, perhaps for somebody else.
- **The picture must be in the answer.** An address is a failure, and nothing fetches
  it. The server looks at the first bytes. The browser takes the file apart, checks its
  size and drops everything else, such as the description that programs hide in it.
- Limits: one picture at a time for each user, 10 a minute, 5 minutes for each, 24 MB as
  text, and six in memory at once for everyone. Measured on 22 December 2026: one user
  with four requests who reads nothing adds 25 MB to the server, 31 such users 145 MB.
- `picture_allowances` holds how many a user may ask for in a day. A picture counts
  unless the service answered with an error. A refusal inside a good answer, as Gemini
  gives it, counts too, because the picture may have been made and paid for.

### ComfyUI

Read in its source code on 22 December 2026 (`server.py`, `execution.py`, `main.py`,
`custom_nodes/websocket_image_save.py`). Tested only against pretend ones. A page served
over https that opens a socket to a program on the same computer was not tried.

- **Whoever runs it pastes a workflow** in the format of "Export (API)". `read_workflow`
  guesses where description, size and seed go, and a person can change that.
- **The workflow is cut down to what the picture needs.** We follow the inputs back from
  the first `SaveImageWebsocket`, or else the first `SaveImage` or `PreviewImage`, which is
  turned into one. That node sends the picture over the socket and writes no file. Other
  outputs are gone. A node in the middle with "save" or "preview" in its name counts as
  `keeps_record`. We cannot see what nodes by others really do.
- Values are set in the parsed JSON and never pasted into its text.
- **Previews arrive in the same form as the picture.** Only what comes while our output
  node runs is taken.
- **ComfyUI has no sign-in and lists every job with its description.** So `ComfyJob` has
  `stop` and `forget`, which name our own job, and both callers use them after success, an
  error, a timeout and a closed page. An entry enters the history only once the job is
  over, so we wait up to a minute for that. ComfyUI cannot be stopped while it loads a
  model. If nobody saw the job end, or ComfyUI was out of reach, we delete again after 15
  seconds and 1, 5, 15 and 60 minutes, more or less. An entry can stay behind if our
  server stops or the page closes before that.
- **Versions before 0.3.57 are refused** (`too_old`), when the service is added and before
  every picture. Until 0.3.44 ComfyUI gave each job an id of its own, so ours deleted
  nothing. Until 0.3.56 it ignored the id when asked to stop, and stopped somebody else's
  picture. If the answer to a new job names another id all the same, that one is deleted.
- Each job has a new random `client_id`. Without one, its messages go to everyone.
- ComfyUI may keep the last description in its memory. The switch `forget` clears that, and
  the loaded model with it.
- The relay opens the socket with the same `reqwest` client as everything else, so no
  redirect is followed. `tokio-tungstenite` only reads the messages. It can write them to
  the log at the level TRACE, and ours is fixed at INFO.
- The page's policy lists `ws:` beside `http:` for this computer, and beside every address
  in `INNKEEPER_EXTRA_AI_ORIGINS`. A browser can send no key with a socket.
- `--enable-cors-header` without an address lets every website read the list. With one,
  other websites can still start jobs, but see nothing of them.

## Speech

`speak` in the app asks a model whose purpose is `speech`, straight from the browser
for a person's own service and through `POST /api/relay/speak` for a global one. The
rules are in section 7 of `architecture.md`, "Reading aloud".

| Service | Request | To know |
|---|---|---|
| [OpenAI](https://developers.openai.com/api/reference/resources/audio/subresources/speech/methods/create.md) | `POST /audio/speech` | At most 4096 characters. It has no list of its voices, so a person types the name. Its speech models end on 6 January 2027, so none is offered as a ready choice |
| [OpenRouter](https://openrouter.ai/docs/guides/overview/multimodal/tts.md) | [The same](https://www.openrouter.ai/docs/api/api-reference/tts/create-speech.md) | Voices stand in its list of models |
| Our own helper, and programs such as Kokoro-FastAPI | The same, and `GET /audio/voices` for the list | |

- **`speech_call` is the only place that builds a request**, and `read_voices` the only
  one that reads a list. It knows the forms above. A list that it does not know is empty,
  and then the page asks for the voice's name.
- Nobody has tried a paid service for real.
- **`voice/` is the helper**: a small server around Kokoro 82M, which speaks 9 languages
  and accents with 54 voices. German is not one of them. It uses only the processor. On 4
  threads the first sound of 4.4 seconds is there after 1.3 seconds, with two listeners
  after 2.6 and with four after 5.4. It makes one part at a time, lets 8 wait and answers
  429 to the rest.
- The helper reads a long text in pieces of about 15 seconds of sound, and looks before
  each whether somebody still listens. A text of more than about two and a half minutes
  gets 413, because InnKeeper waits for 50 seconds. A number of more than six figures is
  read figure by figure. After each piece it gives its memory back: 1.3 GB was the most in
  our tests, and between requests it holds about 0.8. The relay takes 600 letters, and the
  app sends about 240.
- Kokoro hardly pauses at a dash or an ellipsis, and cannot act out a feeling. So
  `aloud/script.ts` cuts a message into parts, and the pauses between them are ours.

## Privacy switches

| Service | Sent |
|---|---|
| OpenAI, Gemini | `store: false`, always |
| OpenRouter | `provider.zdr: true` and `data_collection: "deny"`. Always for global services. Users can turn it off for their own, because it hides some models |
| RedPill | `provider.aci_verified: true`, always. `provider.zdr: true` always for global services, and unless turned off for a person's own |
| NanoGPT | `provider.zdr: true`, in the same way |
| Lebrel | No switch. Only models it runs itself are used: always for global services, and unless turned off for a person's own |
| Others | No such switch in the request. What they keep is set by the account |

Gemini has a second difference, which no switch covers. With a free key,
[Google's terms](https://ai.google.dev/gemini-api/terms) of 23 March 2026 let it use what
is sent to improve its products, and let people read it. With billing turned on for the
key they do not, and that is required when people in the EEA, Switzerland or the UK use
the service. We cannot see which kind of key it is, so the line stands beside every
Gemini service, for users and for the admin.

Where a screen describes the switch, it says: "Not stored after the reply, apart
from a short-lived cache in memory." More would not be true:

- OpenRouter counts [caching in memory](https://openrouter.ai/docs/features/zdr)
  as not keeping the text, so it happens with the switch on. It notes that Google
  is stricter about that word.
- With `zdr` on, OpenRouter still uses what it calls Safety Retention services if
  the settings of the account allow them. So the owner of the account decides
  this too, and the admin and account screens should say so.

## Which AI does what

There are five jobs: writing the story, the scene director, the Scribe (memory and
the Ledger), Keeper and pictures. `Models` in `web/src/app/ai/mine.svelte.ts` is the
only place that decides who does one, and `jobs.ts` beside it holds their names.

1. What is set in the story goes first, then the user's own choice, then what the
   admin has the job begin with. Without any of them the Scribe is the story's own
   model, Keeper is the default model, and there is no scene director.
   For Keeper the admin's beginning counts only while the user has no default model of
   their own, because its first message is sent without a question.
2. In the user's settings a missing field means "not said", so the admin's beginning
   counts, and `null` means "none of its own".
3. A choice gives no permission. The story still asks before a service reads it.
4. A model that was picked and is gone, or wants money or another key, is not
   replaced. The job waits and the page says why: memory reads the messages later, the
   turn order decides in place of the scene director, and Keeper gives the question
   back. Another service may cost somebody money, or may not be allowed to read.

The server stores only the admin's beginnings, in `starting_models`.

## Who may read a roleplay

Every roleplay lists the services allowed to read it, and the app's one sending
function refuses all others. The list holds random ids only, never an address. A
user's own service gets a new id whenever its address changes. A global one is
named by `OfferedModel.reader`, which changes with the service's address, path
included, because some gateways pick the company by the path. Either way the user
is asked again. A `ServiceRef` says which kind an id is, and the browser decides
that from where the service came from, so the server cannot offer a model under
the name of a user's own service. For a global one the server compares the id
once more before it sends anything.

This cannot catch an admin who runs a program at the same address that passes
the text on to somebody else.

## Prompt caching

`ChatRequest::repeats` says how many messages, from the first, will likely come
back unchanged. From the documentation of
[Anthropic](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)
and [OpenRouter](https://openrouter.ai/docs/guides/best-practices/prompt-caching.md),
not measured:

- **Anthropic** caches only what is marked. We mark the end of the repeated
  instructions and of the repeated messages, always for 5 minutes. Reading a
  repeated opening costs 5% of the input price on Opus and Sonnet 5.5 and 5.6,
  10% on most older models. Storing it costs 125%. Anthropic keeps a hash of the
  opening for that time, apart for each organisation, and lists the feature as
  eligible for zero retention. The one-hour kind costs 200% and is never used.
- **OpenRouter**: OpenAI, Gemini 2.5 and later, DeepSeek and Grok cache by
  themselves. Claude and Qwen need a mark, which we do not send yet: its page on
  retention speaks only of the first kind, so a real request has to show first
  that a mark works with `zdr` on. OpenRouter also remembers for 10 minutes which
  provider served a chat, by a hash of its first messages.
- With `repeats` at 0 nothing is marked, because storing without reading only
  costs more.
- The opening must stay the same to the letter. Lore placed near the top breaks
  it, and then storing costs more than it saves.
- Everyone who uses the admin's key shares its cache. Whoever sends exactly the same
  opening as somebody else within 5 minutes could notice from the speed. We accept
  that, because the whole opening has to match.
