import { z } from "zod";
import { LLM_MODEL, MODELS } from "@/lib/catalog";
import { SPEECH_RATES } from "@/lib/duration";
import { DemoUnrecordedError, assertRateLimit, errorResponse, falFor, isReplay } from "@/lib/fal-server";
import { LanguageSchema } from "@/lib/jobs";
import { parseScriptDraft, scriptSystemPrompt } from "@/lib/prompts";

const Body = z.object({
  topic: z.string().trim().min(3).max(600),
  language: LanguageSchema,
  seconds: z.number().int().min(4).max(90),
});

type RouterOutput = { output?: string; usage?: { cost?: number } };

/**
 * Writes a script from a topic with an LLM (OpenRouter through fal.ai), as JSON
 * validated with zod. One retry if the answer doesn't parse; then a plain error.
 */
export async function POST(request: Request) {
  try {
    const body = Body.parse(await request.json());
    if (isReplay(request)) throw new DemoUnrecordedError("No script was generated for the preset: its scripts were written by hand.");

    const wordsMax = Math.floor(body.seconds * SPEECH_RATES[body.language].slow);
    const system_prompt = scriptSystemPrompt({
      language: body.language,
      seconds: body.seconds,
      wordsMax,
    });
    const fal = falFor(request);
    assertRateLimit(request);
    let cost = 0;
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      const { data } = await fal.subscribe(MODELS.llm, {
        input: { model: LLM_MODEL, prompt: `Topic: ${body.topic}`, system_prompt, reasoning: true, temperature: 0.8 },
      });
      const r = data as RouterOutput;
      cost += r.usage?.cost ?? 0;
      try {
        return Response.json({ draft: parseScriptDraft(r.output ?? ""), cost });
      } catch (error) {
        lastError = error;
      }
    }
    return Response.json({ error: (lastError as Error).message, code: "bad_llm_output", cost }, { status: 502 });
  } catch (error) {
    return errorResponse(error);
  }
}
