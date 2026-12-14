/**
 * Browser helper: asks the server to generate (or return the cached) AI
 * description for one of the user's photos. Throws with the server's message
 * on failure. The OpenAI key never leaves the server.
 */
export async function requestAiDescription(photoId: string): Promise<string> {
  const response = await fetch(
    `/api/photos/${encodeURIComponent(photoId)}/describe`,
    { method: "POST" }
  );

  let body: { description?: string; error?: string } = {};
  try {
    body = await response.json();
  } catch {
    // Non-JSON error page (e.g. timeout); fall through to status message.
  }

  if (!response.ok || !body.description) {
    throw new Error(
      body.error ?? `AI description failed (HTTP ${response.status}).`
    );
  }

  return body.description;
}
