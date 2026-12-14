import "server-only";
import OpenAI from "openai";

// DeepSeek via its OpenAI-compatible Responses API (official openai SDK).
const BASE_URL = "https://api.deepseek.com";
// The only DeepSeek model with image input.
const MODEL = "deepseek-flash";

const INSTRUCTIONS = `You describe aerial photographs for a geotagged photo map.
Describe the visible landscape, infrastructure, buildings, roads, railways, vegetation and other identifiable objects.
Focus only on what is actually visible in the image.
Do not invent locations, place names, activities or objects, and do not infer anything that cannot be established from the image itself.
Write 2-4 sentences in professional, neutral language. Return only the description.`;

let client: OpenAI | null = null;

function getClient(): OpenAI {
  // DEEPSEEK_API_KEY is read server-side only (never NEXT_PUBLIC_).
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    throw new Error("DEEPSEEK_API_KEY is not configured on the server.");
  }
  client ??= new OpenAI({ apiKey, baseURL: BASE_URL });
  return client;
}

/** Sends the image to the Responses API and returns a short description. */
export async function describePhoto(
  image: ArrayBuffer,
  mimeType: string
): Promise<string> {
  const dataUrl = `data:${mimeType};base64,${Buffer.from(image).toString("base64")}`;

  const response = await getClient().responses.create({
    model: MODEL,
    instructions: INSTRUCTIONS,
    input: [
      {
        role: "user",
        content: [
          { type: "input_text", text: "Describe this aerial photograph." },
          { type: "input_image", image_url: dataUrl, detail: "high" },
        ],
      },
    ],
    // ~2-4 sentences; caps cost. Thinking is on by default on deepseek-flash
    // and reasoning tokens count toward this limit, so turn it off.
    max_output_tokens: 300,
    reasoning: { effort: "none" },
  });

  const description = response.output_text.trim();
  if (!description) {
    throw new Error("The model returned an empty description.");
  }
  return description;
}
