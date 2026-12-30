import { RECIPE_JSON_SCHEMA } from "./recipe-schema";

export interface CompletionResult {
  /** raw JSON text from the model, still unvalidated */
  text: string;
  /** the provider's stop reason, e.g. "stop" or "length" */
  finishReason: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
}

export interface LlmProvider {
  model: string;
  /** Asks for one schema-shaped answer. Throws on a provider or transport error. */
  complete(system: string, user: string): Promise<CompletionResult>;
}

/**
 * Hard ceiling on generated tokens, so a jailbreak still cannot run up a bill.
 *
 * Roomier than a recipe needs because on a reasoning model this budget covers
 * thinking as well as the answer: too tight and the reply is cut off before
 * any JSON is written, which reads as a broken feature rather than a limit.
 */
const MAX_OUTPUT_TOKENS = 6000;

/**
 * The same ceiling for a video, which needs more of it.
 *
 * The current Gemini models think before answering and the thinking comes out
 * of this budget. Watching a twenty-minute video and then writing every
 * ingredient and step ran past 6000: the reply stopped mid-ingredient list and
 * arrived as half a JSON object. At Flash prices the extra room is a few
 * cents at most, and only spent when a video really needs it.
 */
const VIDEO_MAX_OUTPUT_TOKENS = 16000;

/**
 * Gemini's stop reasons in the vocabulary the rest of the app already reads.
 *
 * Gemini says MAX_TOKENS where OpenAI says "length"; without this a cut-off
 * reply was logged as broken JSON instead of as running out of room.
 */
export function geminiFinishReason(reason: string | undefined): string {
  if (!reason) return "";
  if (reason === "MAX_TOKENS") return "length";
  if (reason === "STOP") return "stop";
  return reason.toLowerCase();
}

/**
 * How long one attempt gets before it is abandoned.
 *
 * The whole request has to finish inside the serverless function's budget, and
 * a scan may try a second provider after the first turns one down. Capping
 * each attempt is what makes room for the second: without it one hung call
 * eats the entire budget and the fallback never runs.
 *
 * This is the figure for reading text, where an answer in twenty seconds is a
 * slow one.
 */
const ATTEMPT_TIMEOUT_MS = 20000;

/**
 * The same, for a photograph.
 *
 * Photographs used to share the figure above, and a receipt was lost to it: a
 * long slip is a hundred lines of JSON to write out after thinking about each,
 * and both models were cut off part-way. Three attempts at this length still
 * finish well inside what the platform lets a video import take.
 */
const IMAGE_TIMEOUT_MS = 45000;

/** Room for a long receipt's lines on top of the thinking that precedes them. */
const IMAGE_MAX_OUTPUT_TOKENS = 12000;

/**
 * The same, for watching a video, which is a different kind of wait.
 *
 * A model asked to watch a ten-minute cooking video and write down the recipe
 * routinely takes a minute or more — it is transcribing speech and reading
 * on-screen cards, not answering a prompt. Twenty seconds was never a slow
 * answer here, it was a guaranteed one, and every video import died at it.
 *
 * Deliberately longer than the platform will allow a request to run, so the
 * deadline that actually applies is the platform's. There is no second
 * provider to leave room for: only one model watches videos.
 */
const VIDEO_TIMEOUT_MS = 240000;

/**
 * True when the provider turned the call down for load rather than refusing it.
 *
 * Both providers say this differently — 429 and 503, "overloaded",
 * "high demand", UNAVAILABLE, RESOURCE_EXHAUSTED — and the difference matters:
 * a busy model is worth asking somewhere else, while a bad key or a wrong
 * model id would fail exactly the same way twice.
 */
export function isBusyError(error: unknown): boolean {
  const { status, detail } = (error ?? {}) as { status?: number; detail?: string };
  if (status === 429 || status === 503 || status === 529) return true;
  if (status === 500 || status === 502 || status === 504) return true;
  return /overload|high demand|unavailable|resource[_ ]exhausted|capacity|try again/i.test(
    detail ?? "",
  );
}

/** fetch with a deadline, so one slow provider cannot spend the whole budget. */
async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number = ATTEMPT_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    // An abort reads as a busy provider: same cause, same remedy.
    if ((error as { name?: string }).name === "AbortError") {
      throw Object.assign(new Error("The model took too long to answer"), {
        status: 504,
        detail: "The model took too long to answer",
      });
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Any provider speaking the OpenAI chat-completions API.
 *
 * That covers OpenAI itself and most hosted Qwen, Llama and Mistral endpoints,
 * which is the whole reason the model is reached over this shape rather than a
 * vendor SDK: swapping to one of them is AI_BASE_URL and AI_MODEL, not a
 * rewrite.
 */
class OpenAiCompatibleProvider implements LlmProvider {
  constructor(
    private readonly apiKey: string,
    private readonly baseUrl: string,
    readonly model: string,
  ) {}

  async complete(system: string, user: string): Promise<CompletionResult> {
    // Newer OpenAI models reject `max_tokens` and demand
    // `max_completion_tokens`; several compatible hosts only know the older
    // name. Try the new one and fall back — the rejection arrives before any
    // tokens are generated, so a wrong first guess costs nothing.
    let response = await this.post(system, user, "max_completion_tokens");
    if (!response.ok) {
      const detail = await response.clone().text();
      if (/max_tokens/i.test(detail)) response = await this.post(system, user, "max_tokens");
    }

    if (!response.ok) {
      const body = await response.text();
      throw Object.assign(new Error(`Model provider returned ${response.status}`), {
        status: response.status,
        detail: readProviderMessage(body),
      });
    }

    const body = (await response.json()) as {
      model?: string;
      choices?: { message?: { content?: string }; finish_reason?: string }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };

    return {
      text: body.choices?.[0]?.message?.content ?? "",
      // Carried through so an empty reply can say why — "length" means the
      // token budget ran out, which is a different fix from a malformed one.
      finishReason: body.choices?.[0]?.finish_reason ?? "",
      model: body.model ?? this.model,
      promptTokens: body.usage?.prompt_tokens ?? 0,
      completionTokens: body.usage?.completion_tokens ?? 0,
    };
  }

  private post(system: string, user: string, tokenLimitKey: string) {
    return fetchWithTimeout(`${this.baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        [tokenLimitKey]: MAX_OUTPUT_TOKENS,
        // No temperature: some models accept only their default, and this task
        // wants the least inventive answer available anyway.
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        response_format: {
          type: "json_schema",
          json_schema: { name: "recipe_import", strict: true, schema: RECIPE_JSON_SCHEMA },
        },
      }),
    });
  }
}

/**
 * Builds the configured provider, or returns null when the key is absent.
 *
 * Null rather than a throw: a household without a key configured should be
 * told the feature is not set up, not shown a crash.
 */
export function getProvider(): LlmProvider | null {
  const apiKey = process.env["AI_API_KEY"] ?? process.env["OPENAI_API_KEY"];
  if (!apiKey) return null;
  const baseUrl = process.env["AI_BASE_URL"] ?? "https://api.openai.com/v1";
  const model = process.env["AI_MODEL"] ?? "gpt-5.6-luna";
  return new OpenAiCompatibleProvider(apiKey, baseUrl, model);
}

/** A model that can watch a video, which the chat-completions shape cannot express. */
export interface VideoProvider {
  model: string;
  /** Reads the video at `youtubeUrl` and answers the system prompt about it. */
  completeFromVideo(system: string, youtubeUrl: string): Promise<CompletionResult>;
}

/**
 * Gemini, reached over its REST API.
 *
 * A separate interface from the text provider because the difference is real:
 * this one is handed a URL it fetches and watches itself, and is billed by the
 * video's duration rather than by the length of a prompt.
 *
 * The recipe schema is sent as `responseJsonSchema`, which current models
 * honour; one that rejects it is asked again with `application/json` alone,
 * and the validation that actually protects the app runs on the reply either
 * way.
 */
class GeminiVideoProvider implements VideoProvider {
  readonly model: string;

  constructor(
    private readonly apiKey: string,
    /** tried in order; the first is the one named in settings */
    private readonly models: string[],
  ) {
    this.model = models[0]!;
  }

  /**
   * Asks each model in turn, moving on only when one is busy or gone.
   *
   * "Experiencing high demand" is Google running out of room for one model,
   * not a problem with the key or the video, and it can last for hours — so
   * asking that model again achieves nothing, while a sibling model is
   * usually free. A model that no longer exists (an old id left in settings)
   * is skipped the same way. A timeout is not: the time is already spent.
   */
  async completeFromVideo(system: string, youtubeUrl: string): Promise<CompletionResult> {
    let lastError: unknown;
    for (const model of this.models) {
      try {
        return await this.attempt(model, system, youtubeUrl);
      } catch (error) {
        lastError = error;
        const { status } = error as { status?: number };
        const skippable = status === 404 || (status !== 504 && isBusyError(error));
        if (!skippable) throw error;
        console.warn(`[ai] ${model} could not take the video (${status}), trying the next model`);
      }
    }
    throw lastError;
  }

  private async attempt(
    model: string,
    system: string,
    youtubeUrl: string,
  ): Promise<CompletionResult> {
    // Low media resolution samples the frames coarsely, which is a third of
    // the token cost. A cook's spoken narration is where the amounts are, and
    // the audio track is charged the same at either setting.
    //
    // The recipe's exact shape is sent as a schema, which makes Gemini write
    // valid JSON of that shape instead of merely trying to: without it a reply
    // came back with its tags list numbered `0: "...", 1: "..."` and its last
    // brace missing. A model that will not take the schema, or the low
    // resolution, says so with a 400 before doing any work, and is asked again
    // without whichever it refused.
    let options = { lowResolution: true, schema: true };
    let response = await this.post(model, system, youtubeUrl, options);
    for (let retry = 0; retry < 2 && response.status === 400; retry++) {
      const detail = await response.clone().text();
      if (options.lowResolution && /mediaResolution|media_resolution/i.test(detail)) {
        options = { ...options, lowResolution: false };
      } else if (options.schema) {
        options = { ...options, schema: false };
      } else break;
      console.warn(`[ai] ${model} refused part of the request, asking again without it`);
      response = await this.post(model, system, youtubeUrl, options);
    }

    if (!response.ok) {
      const body = await response.text();
      // The status and the provider's own words are carried on the error so the
      // failure can name itself instead of arriving as "could not reach the
      // model", which says nothing and sends whoever is debugging to the logs.
      throw Object.assign(new Error(`Gemini returned ${response.status}`), {
        status: response.status,
        detail: readProviderMessage(body),
      });
    }

    const body = (await response.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };
    const candidate = body.candidates?.[0];

    return {
      text: (candidate?.content?.parts ?? []).map((p) => p.text ?? "").join(""),
      finishReason: geminiFinishReason(candidate?.finishReason),
      model,
      promptTokens: body.usageMetadata?.promptTokenCount ?? 0,
      completionTokens: body.usageMetadata?.candidatesTokenCount ?? 0,
    };
  }

  private post(
    model: string,
    system: string,
    youtubeUrl: string,
    { lowResolution, schema }: { lowResolution: boolean; schema: boolean },
  ) {
    const base = process.env["GEMINI_BASE_URL"] ?? "https://generativelanguage.googleapis.com";
    return fetchWithTimeout(
      `${base.replace(/\/$/, "")}/v1beta/models/${model}:generateContent`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": this.apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [
            {
              role: "user",
              parts: [
                // No mimeType: a YouTube link is given as the uri alone, and a
                // wildcard like "video/*" is not a mime type the API accepts.
                { fileData: { fileUri: youtubeUrl } },
                { text: "Convert this cooking video into the JSON object described above." },
              ],
            },
          ],
          generationConfig: {
            responseMimeType: "application/json",
            maxOutputTokens: VIDEO_MAX_OUTPUT_TOKENS,
            ...(schema ? { responseJsonSchema: RECIPE_JSON_SCHEMA } : {}),
            ...(lowResolution ? { mediaResolution: "MEDIA_RESOLUTION_LOW" } : {}),
          },
        }),
      },
      VIDEO_TIMEOUT_MS,
    );
  }
}

/**
 * Current Gemini models that watch video, in the order they are asked.
 *
 * 3.5 Flash-Lite first: in production the Flash models turned video calls
 * down as "high demand" again and again, five to eight seconds a refusal,
 * while Flash-Lite answered — and turning a cooking video into a recipe is
 * well within it. 3.8 Flash is the stronger reader when it has room. Stable
 * ids only — preview ids get shut down.
 */
export const GEMINI_VIDEO_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.8-flash",
  "gemini-3.1-flash-lite",
];

/**
 * The models to try, the configured one first and the defaults after it.
 *
 * GEMINI_MODEL may hold several ids separated by commas. Whatever it holds,
 * the defaults still follow, so an outdated id in settings slows a request
 * down by one refusal rather than breaking every one.
 */
export function geminiVideoModels(configured = process.env["GEMINI_MODEL"]): string[] {
  const named = (configured ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  return [...new Set([...named, ...GEMINI_VIDEO_MODELS])];
}

/** Builds the video provider, or null when no Gemini key is configured. */
export function getVideoProvider(): VideoProvider | null {
  const apiKey = process.env["GEMINI_API_KEY"];
  if (!apiKey) return null;
  return new GeminiVideoProvider(apiKey, geminiVideoModels());
}

/** A model that can read a photograph. */
/** One picture. A long receipt may take several, read as one. */
export interface ImagePage {
  /** base64, with no data: prefix */
  data: string;
  mimeType: string;
}

export interface ImageProvider {
  model: string;
  /** Reads the image and answers the system prompt about it. */
  completeFromImage(system: string, pages: ImagePage[]): Promise<CompletionResult>;
}

/**
 * Gemini again, handed the bytes rather than a link.
 *
 * Its own interface for the same reason the video one has its own: a photo is
 * sent inline as base64 and billed by the number of tiles the image covers,
 * which is nothing like a prompt's length or a video's duration. Media
 * resolution is left at the default here — the whole job is reading small
 * printed text, and sampling it coarsely to save tokens would defeat it.
 */
class GeminiImageProvider implements ImageProvider {
  constructor(
    private readonly apiKey: string,
    readonly model: string,
  ) {}

  async completeFromImage(system: string, pages: ImagePage[]): Promise<CompletionResult> {
    const base = process.env["GEMINI_BASE_URL"] ?? "https://generativelanguage.googleapis.com";
    const response = await fetchWithTimeout(
      `${base.replace(/\/$/, "")}/v1beta/models/${this.model}:generateContent`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": this.apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [
            {
              role: "user",
              parts: [
                // Inline bytes need their real mime type, unlike a YouTube uri
                // which takes none.
                ...pages.map((p) => ({ inlineData: { mimeType: p.mimeType, data: p.data } })),
                { text: "Read this receipt into the JSON object described above." },
              ],
            },
          ],
          generationConfig: {
            responseMimeType: "application/json",
            maxOutputTokens: IMAGE_MAX_OUTPUT_TOKENS,
          },
        }),
      },
      IMAGE_TIMEOUT_MS,
    );

    if (!response.ok) {
      const body = await response.text();
      throw Object.assign(new Error(`Gemini returned ${response.status}`), {
        status: response.status,
        detail: readProviderMessage(body),
      });
    }

    const body = (await response.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };
    const candidate = body.candidates?.[0];

    return {
      text: (candidate?.content?.parts ?? []).map((p) => p.text ?? "").join(""),
      finishReason: geminiFinishReason(candidate?.finishReason),
      model: this.model,
      promptTokens: body.usageMetadata?.promptTokenCount ?? 0,
      completionTokens: body.usageMetadata?.candidatesTokenCount ?? 0,
    };
  }
}

/**
 * The OpenAI-compatible route to the same job, for comparison.
 *
 * Published receipt-extraction benchmarks put Gemini ahead on both accuracy
 * and tokens per image, which is why it is the default — but a benchmark run
 * on American invoices says little about an Indian grocery till slip printing
 * "GV PNR 400G", so the choice is a setting and this is the other option.
 *
 * Asked for json_object rather than a strict schema: the prompt already spells
 * the shape out for Gemini's benefit, and the validator on the reply is the
 * actual gate either way. One shape of prompt, two providers.
 */
class OpenAiImageProvider implements ImageProvider {
  constructor(
    private readonly apiKey: string,
    private readonly baseUrl: string,
    readonly model: string,
  ) {}

  async completeFromImage(system: string, pages: ImagePage[]): Promise<CompletionResult> {
    // Same two spellings of the token limit as the text path, for the same
    // reason: newer models reject max_tokens, older hosts only know it.
    let response = await this.post(system, pages, "max_completion_tokens");
    if (!response.ok) {
      const detail = await response.clone().text();
      if (/max_tokens/i.test(detail)) {
        response = await this.post(system, pages, "max_tokens");
      }
    }

    if (!response.ok) {
      const body = await response.text();
      throw Object.assign(new Error(`Model provider returned ${response.status}`), {
        status: response.status,
        detail: readProviderMessage(body),
      });
    }

    const body = (await response.json()) as {
      model?: string;
      choices?: { message?: { content?: string }; finish_reason?: string }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };

    return {
      text: body.choices?.[0]?.message?.content ?? "",
      finishReason: body.choices?.[0]?.finish_reason ?? "",
      model: body.model ?? this.model,
      promptTokens: body.usage?.prompt_tokens ?? 0,
      completionTokens: body.usage?.completion_tokens ?? 0,
    };
  }

  private post(system: string, pages: ImagePage[], tokenLimitKey: string) {
    return fetchWithTimeout(
      `${this.baseUrl.replace(/\/$/, "")}/chat/completions`,
      {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify({
          model: this.model,
          [tokenLimitKey]: IMAGE_MAX_OUTPUT_TOKENS,
          messages: [
            { role: "system", content: system },
            {
              role: "user",
              content: [
                { type: "text", text: "Read this receipt into the JSON object described above." },
                // Inline bytes travel as a data URL on this API, not as a field
                // of their own the way Gemini takes them.
                ...pages.map((p) => ({
                  type: "image_url",
                  image_url: { url: `data:${p.mimeType};base64,${p.data}` },
                })),
              ],
            },
          ],
          response_format: { type: "json_object" },
        }),
      },
      IMAGE_TIMEOUT_MS,
    );
  }
}

/** Which model reads the photo. Gemini unless the household has said otherwise. */
export type ImageProviderChoice = "gemini" | "openai";

/**
 * Builds the chosen image provider, falling back to the other when its key is
 * missing, or null when neither is configured.
 *
 * Falling back rather than failing: both keys live in the same place, and a
 * household that has only one of them should get a working scanner rather than
 * "not set up" because a setting names the key they do not have.
 */
/**
 * Both image providers, preferred one first.
 *
 * A busy model is the common failure by far — "experiencing high demand" comes
 * back far more often than anything else — and waiting and asking the same one
 * again mostly just spends the budget. Two keys are already configured, so the
 * second attempt goes somewhere that is not busy instead.
 */
export function getImageProviders(prefer: ImageProviderChoice = "gemini"): ImageProvider[] {
  const both =
    prefer === "openai" ? (["openai", "gemini"] as const) : (["gemini", "openai"] as const);
  const built = both
    .map((choice) => buildImageProvider(choice))
    .filter((p): p is ImageProvider => p !== null);
  // Last, the quickest model there is a key for. It reads a little less well,
  // and is there for when the better ones are too slow to read at all.
  const key = process.env["GEMINI_API_KEY"];
  const quick = GEMINI_VIDEO_MODELS[0]!;
  if (key && !built.some((p) => p.model === quick)) built.push(new GeminiImageProvider(key, quick));
  return built;
}

function buildImageProvider(choice: ImageProviderChoice): ImageProvider | null {
  if (choice === "gemini") {
    const key = process.env["GEMINI_API_KEY"];
    if (!key) return null;
    // First id only: GEMINI_MODEL may list several for the video fallback.
    const model =
      process.env["GEMINI_IMAGE_MODEL"]?.trim() ||
      geminiVideoModels()[0] ||
      "gemini-3.1-flash-lite";
    return new GeminiImageProvider(key, model);
  }
  const key = process.env["AI_API_KEY"] ?? process.env["OPENAI_API_KEY"];
  if (!key) return null;
  const baseUrl = process.env["AI_BASE_URL"] ?? "https://api.openai.com/v1";
  // The text model unless a vision-specific one is named: on a multimodal
  // model they are the same id, and where they are not this is the override.
  const model = process.env["AI_VISION_MODEL"] ?? process.env["AI_MODEL"] ?? "gpt-5.6-luna";
  return new OpenAiImageProvider(key, baseUrl, model);
}

export function getImageProvider(prefer: ImageProviderChoice = "gemini"): ImageProvider | null {
  return getImageProviders(prefer)[0] ?? null;
}

/** True when some model is configured that can answer in text. */
export const hasTextModel = () =>
  Boolean(
    process.env["AI_API_KEY"] ?? process.env["OPENAI_API_KEY"] ?? process.env["GEMINI_API_KEY"],
  );

/**
 * One JSON answer to a plain question, from whichever model answers first.
 *
 * For small jobs with a shape of their own. The recipe provider is bound to
 * the recipe schema, and the image ones to a photo.
 */
export async function completeJson(system: string, user: string): Promise<CompletionResult> {
  const openAiKey = process.env["AI_API_KEY"] ?? process.env["OPENAI_API_KEY"];
  const geminiKey = process.env["GEMINI_API_KEY"];
  let failure: unknown = new Error("No model is configured");
  if (openAiKey) {
    try {
      return await openAiJson(openAiKey, system, user);
    } catch (error) {
      failure = error;
      console.warn("[ai] text model failed, trying Gemini:", (error as Error).message);
    }
  }
  if (geminiKey) return geminiJson(geminiKey, system, user);
  throw failure;
}

async function openAiJson(key: string, system: string, user: string): Promise<CompletionResult> {
  const base = process.env["AI_BASE_URL"] ?? "https://api.openai.com/v1";
  const model = process.env["AI_MODEL"] ?? "gpt-5.6-luna";
  const response = await fetchWithTimeout(
    `${base.replace(/\/$/, "")}/chat/completions`,
    {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        max_completion_tokens: MAX_OUTPUT_TOKENS,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        response_format: { type: "json_object" },
      }),
    },
    IMAGE_TIMEOUT_MS,
  );
  if (!response.ok) throw await providerError(response);
  const body = (await response.json()) as {
    model?: string;
    choices?: { message?: { content?: string }; finish_reason?: string }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  return {
    text: body.choices?.[0]?.message?.content ?? "",
    finishReason: body.choices?.[0]?.finish_reason ?? "",
    model: body.model ?? model,
    promptTokens: body.usage?.prompt_tokens ?? 0,
    completionTokens: body.usage?.completion_tokens ?? 0,
  };
}

async function geminiJson(key: string, system: string, user: string): Promise<CompletionResult> {
  const base = process.env["GEMINI_BASE_URL"] ?? "https://generativelanguage.googleapis.com";
  const model = GEMINI_VIDEO_MODELS[0]!;
  const response = await fetchWithTimeout(
    `${base.replace(/\/$/, "")}/v1beta/models/${model}:generateContent`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: user }] }],
        generationConfig: {
          responseMimeType: "application/json",
          maxOutputTokens: MAX_OUTPUT_TOKENS,
        },
      }),
    },
    IMAGE_TIMEOUT_MS,
  );
  if (!response.ok) throw await providerError(response);
  const body = (await response.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  };
  const candidate = body.candidates?.[0];
  return {
    text: (candidate?.content?.parts ?? []).map((p) => p.text ?? "").join(""),
    finishReason: geminiFinishReason(candidate?.finishReason),
    model,
    promptTokens: body.usageMetadata?.promptTokenCount ?? 0,
    completionTokens: body.usageMetadata?.candidatesTokenCount ?? 0,
  };
}

async function providerError(response: Response): Promise<Error> {
  return Object.assign(new Error(`Model provider returned ${response.status}`), {
    status: response.status,
    detail: readProviderMessage(await response.text()),
  });
}

/**
 * Digs the human-readable part out of a provider's error body.
 *
 * Both providers wrap the useful sentence — "model not found", "API key not
 * valid" — inside an envelope, and the raw JSON is no use in a toast.
 */
function readProviderMessage(body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string; status?: string } };
    return parsed.error?.message ?? parsed.error?.status ?? body.slice(0, 200);
  } catch {
    return body.slice(0, 200);
  }
}
