import { describe, expect, it } from "vitest";
import { adaptPronouns, buildLoraStillPrompt, identityLine, imageRefs, joinScript, parseScriptDraft, sceneText, scriptSystemPrompt } from "./prompts";

describe("prompt building", () => {
  it("rewrites scenes for a woman, whole words only", () => {
    expect(adaptPronouns("He sits; his laptop is in front of him. He films himself. Hello", "woman")).toBe("She sits; her laptop is in front of her. She films herself. Hello");
    expect(adaptPronouns("He sits.", "man")).toBe("He sits.");
  });

  it("names reference images", () => {
    expect(imageRefs(1)).toBe("@Image1");
    expect(imageRefs(3)).toBe("@Image1, @Image2 and @Image3");
    expect(identityLine("man", ["bald shaved head"], 2)).toBe("@Image1 and @Image2 show the same man: keep exactly his face, bald shaved head.");
  });

  it("uses your own scene text over the preset", () => {
    expect(sceneText("kitchen", "  On a rooftop at dusk. ", "man")).toBe("On a rooftop at dusk.");
    expect(() => sceneText("nowhere", undefined, "man")).toThrow();
  });

  it("puts the trigger word first in LoRA prompts", () => {
    expect(buildLoraStillPrompt({ trigger: "sosie_demo", subject: "man", locks: ["bald shaved head", "light stubble beard"], sceneId: "home-office" })).toMatch(/^photo of sosie_demo man, bald shaved head, light stubble beard, /);
  });

  it("asks the LLM for JSON with a word budget", () => {
    const p = scriptSystemPrompt({ language: "fr", seconds: 20, wordsMax: 55 });
    expect(p).toMatch(/French/);
    expect(p).toMatch(/at most 55 spoken words/);
    expect(p).toMatch(/JSON only/);
  });
});

describe("parseScriptDraft", () => {
  const draft = { hook: "Il est ENFIN là.", body: "Le nouveau MacBook, premier avis.", cta: "Abonne-toi.", caption: "Premier avis", hashtags: ["macbook", "#tech", "tech"] };

  it("reads clean JSON and normalises hashtags", () => {
    const d = parseScriptDraft(JSON.stringify(draft));
    expect(d.hashtags).toEqual(["#macbook", "#tech"]);
    expect(joinScript(d)).toBe("Il est ENFIN là. Le nouveau MacBook, premier avis. Abonne-toi.");
  });

  it("survives code fences and a sentence before the JSON", () => {
    expect(parseScriptDraft(`Here you go:\n\`\`\`json\n${JSON.stringify(draft)}\n\`\`\``).hook).toBe("Il est ENFIN là.");
  });

  it("explains what went wrong", () => {
    expect(() => parseScriptDraft("Sorry, I can't.")).toThrow(/didn't answer with JSON/);
    expect(() => parseScriptDraft("{hook: nope}")).toThrow(/broken JSON/);
    expect(() => parseScriptDraft(JSON.stringify({ ...draft, cta: undefined }))).toThrow(/missing parts/);
    expect(() => parseScriptDraft(JSON.stringify({ ...draft, hashtags: ["with space"] }))).toThrow(/missing parts/);
  });
});
