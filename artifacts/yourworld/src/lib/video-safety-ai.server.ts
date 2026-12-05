import { GoogleGenAI } from "@google/genai";

let client: GoogleGenAI | null = null;

function getGeminiClient() {
  const baseUrl = process.env["AI_INTEGRATIONS_GEMINI_BASE_URL"];
  const apiKey = process.env["AI_INTEGRATIONS_GEMINI_API_KEY"];
  if (!baseUrl || !apiKey) {
    throw new Error("The managed Gemini safety-review integration is unavailable.");
  }

  client ??= new GoogleGenAI({
    apiKey,
    httpOptions: {
      apiVersion: "",
      baseUrl,
    },
  });
  return client;
}

export async function generateVideoSafetyVerdict(
  systemInstruction: string,
  metadata: string,
  frames: string[],
) {
  const response = await getGeminiClient().models.generateContent({
    model: "gemini-2.5-flash",
    contents: [
      {
        role: "user",
        parts: [
          { text: metadata },
          ...frames.map((frame) => ({
            inlineData: { mimeType: "image/jpeg", data: frame },
          })),
        ],
      },
    ],
    config: {
      temperature: 0,
      responseMimeType: "application/json",
      systemInstruction,
    },
  });
  return response.text ?? "";
}
