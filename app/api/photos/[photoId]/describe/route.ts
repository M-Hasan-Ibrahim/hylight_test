import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { describePhoto } from "@/lib/openai/describe-photo";

// Large originals + vision call can take a while.
export const maxDuration = 60;

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) {
    return String((error as { message: unknown }).message);
  }
  return "Unknown error";
}

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ photoId: string }> }
) {
  const { photoId } = await params;
  const supabase = await createClient();

  // 1. Authenticate
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  }

  // 2-3. Load the photo only if it belongs to this user
  const { data: photo, error: photoError } = await supabase
    .from("photos")
    .select("id, storage_path, ai_description, ai_status")
    .eq("id", photoId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (photoError) {
    return NextResponse.json(
      { error: `Could not load photo: ${photoError.message}` },
      { status: 500 }
    );
  }

  if (!photo) {
    return NextResponse.json(
      { error: "Photo not found or not owned by you." },
      { status: 404 }
    );
  }

  // 4. Never pay twice for a completed description
  if (photo.ai_status === "completed" && photo.ai_description) {
    return NextResponse.json({
      description: photo.ai_description,
      status: "completed",
      cached: true,
    });
  }

  try {
    // 5. Download the original from the private bucket (user's own session)
    const { data: file, error: downloadError } = await supabase.storage
      .from("photos")
      .download(photo.storage_path);

    if (downloadError || !file) {
      throw new Error(
        `Could not download image: ${downloadError?.message ?? "empty file"}`
      );
    }

    // 6. Analyse
    const description = await describePhoto(
      await file.arrayBuffer(),
      file.type || "image/jpeg"
    );

    // 7-8. Save
    const { error: updateError } = await supabase
      .from("photos")
      .update({ ai_description: description, ai_status: "completed" })
      .eq("id", photo.id)
      .eq("user_id", user.id);

    if (updateError) {
      throw new Error(`Could not save description: ${updateError.message}`);
    }

    // 9. Return
    return NextResponse.json({ description, status: "completed" });
  } catch (error) {
    const message = errorMessage(error);
    // Message only: never log request headers or keys.
    console.error(`AI description failed for photo ${photo.id}: ${message}`);

    // Mark as failed; the photo itself is left untouched.
    await supabase
      .from("photos")
      .update({ ai_status: "failed" })
      .eq("id", photo.id)
      .eq("user_id", user.id);

    return NextResponse.json(
      { error: `AI description failed: ${message}`, status: "failed" },
      { status: 502 }
    );
  }
}
