
"use client";

import { useState } from "react";
import exifr from "exifr";
import { createClient } from "@/lib/supabase/client";
import { requestAiDescription } from "@/lib/photos/request-ai-description";

interface UploadResult {
  name: string;
  success: boolean;
  message: string;
  /** AI outcome, reported separately: a failed AI call is not a failed upload. */
  ai?: { success: boolean; message: string };
}

interface PhotoUploaderProps {
  userId: string;
}

const MAX_FILE_SIZE = 25 * 1024 * 1024;

/** Fired on window after at least one photo uploads; the map listens for it. */
export const PHOTOS_UPLOADED_EVENT = "photos:uploaded";

/**
 * Turns any thrown value into a readable message. Supabase errors are not
 * always Error instances: PostgREST errors are plain objects with
 * message/code/details/hint, and Storage errors carry statusCode/error.
 */
function describeError(error: unknown): string {
  if (typeof error === "string") return error;

  if (error && typeof error === "object") {
    const e = error as Record<string, unknown>;
    const text = (value: unknown) =>
      typeof value === "string" && value.trim() ? value.trim() : undefined;

    const message = text(e.message) ?? text(e.error) ?? "Upload failed.";
    const code =
      text(e.code) ??
      (e.statusCode !== undefined ? String(e.statusCode) : undefined) ??
      (typeof e.status === "number" ? String(e.status) : undefined);

    const parts = [code ? `[${code}] ${message}` : message];
    const details = text(e.details);
    const hint = text(e.hint);
    if (details) parts.push(`Details: ${details}`);
    if (hint) parts.push(`Hint: ${hint}`);

    return parts.join(" — ");
  }

  return "Upload failed.";
}

export default function PhotoUploader({ userId }: PhotoUploaderProps) {
  const [files, setFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState("");
  const [results, setResults] = useState<UploadResult[]>([]);

  async function handleUpload() {
    if (files.length === 0 || uploading) return;

    setUploading(true);
    setResults([]);

    const supabase = createClient();
    const uploadResults: UploadResult[] = [];

    for (let i = 0; i < files.length; i++) {
      const file = files[i];

      const step = (label: string) =>
        setProgress(`${i + 1}/${files.length} ${file.name}: ${label}`);

      step("Checking file...");

      try {
        // Validate file type
        if (
          file.type !== "image/jpeg" &&
          !/\.jpe?g$/i.test(file.name)
        ) {
          throw new Error("Only JPG/JPEG images are supported.");
        }

        // Validate file size
        if (file.size > MAX_FILE_SIZE) {
          throw new Error("Image exceeds the 25 MB limit.");
        }

        // Extract GPS coordinates from EXIF metadata
        step("Extracting GPS...");
        const gps = await exifr.gps(file);

        if (
          !gps ||
          typeof gps.latitude !== "number" ||
          typeof gps.longitude !== "number"
        ) {
          throw new Error("No GPS coordinates found. Image skipped.");
        }

        // Generate a unique storage path inside the user's folder
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
        const storagePath =
          `${userId}/${crypto.randomUUID()}-${safeName}`;

        // Upload original image to private Supabase Storage
        step("Uploading image...");
        const { error: uploadError } = await supabase.storage
          .from("photos")
          .upload(storagePath, file, {
            contentType: "image/jpeg",
            upsert: false,
          });

        if (uploadError) throw uploadError;

        // Save metadata in PostgreSQL (return the new id for AI analysis)
        const { data: inserted, error: databaseError } = await supabase
          .from("photos")
          .insert({
            user_id: userId,
            storage_path: storagePath,
            latitude: gps.latitude,
            longitude: gps.longitude,
          })
          .select("id")
          .single();

        // Clean up the uploaded file if database insertion fails
        if (databaseError) {
          await supabase.storage
            .from("photos")
            .remove([storagePath]);

          throw databaseError;
        }

        // The upload has succeeded at this point. AI errors are reported
        // separately and never undo or fail the upload.
        step("Generating AI description...");
        let ai: UploadResult["ai"];
        try {
          const description = await requestAiDescription(inserted.id);
          ai = { success: true, message: description };
        } catch (aiError) {
          console.error(`AI description failed for ${file.name}:`, aiError);
          ai = { success: false, message: describeError(aiError) };
        }

        step("Completed.");
        uploadResults.push({
          name: file.name,
          success: true,
          message: `Uploaded successfully (${gps.latitude.toFixed(5)}, ${gps.longitude.toFixed(5)})`,
          ai,
        });
      } catch (error) {
        console.error(`Upload failed for ${file.name}:`, error);

        uploadResults.push({
          name: file.name,
          success: false,
          message: describeError(error),
        });
      }

      setResults([...uploadResults]);
    }

    setProgress("Upload process completed.");

    if (uploadResults.some((result) => result.success)) {
      window.dispatchEvent(new Event(PHOTOS_UPLOADED_EVENT));
    }

    setFiles([]);
    setUploading(false);
  }

  return (
    <section className="mt-8 rounded-xl border border-slate-800 bg-slate-900 p-6">
      <h2 className="text-xl font-semibold text-white">
        Upload photographs
      </h2>

      <p className="mt-2 text-sm text-slate-400">
        Select geotagged JPG images. GPS coordinates will be extracted
        automatically.
      </p>

      <div className="mt-6">
        <input
          id="photo-files"
          type="file"
          accept=".jpg,.jpeg,image/jpeg"
          multiple
          disabled={uploading}
          onChange={(e) =>
            setFiles(Array.from(e.target.files ?? []))
          }
          className="block w-full text-sm text-slate-300
            file:mr-4 file:rounded-lg file:border-0
            file:bg-blue-600 file:px-4 file:py-2
            file:font-semibold file:text-white
            hover:file:bg-blue-700"
        />
      </div>

      {files.length > 0 && (
        <div className="mt-4 rounded-lg bg-slate-800 p-4">
          <p className="mb-2 text-sm font-medium text-white">
            Selected: {files.length} image(s)
          </p>

          {files.map((file) => (
            <p
              key={`${file.name}-${file.size}`}
              className="text-sm text-slate-400"
            >
              {file.name} — {(file.size / 1024 / 1024).toFixed(2)} MB
            </p>
          ))}
        </div>
      )}

      <button
        onClick={handleUpload}
        disabled={files.length === 0 || uploading}
        className="mt-5 rounded-lg bg-blue-600 px-6 py-3
          font-semibold text-white transition
          hover:bg-blue-700 disabled:cursor-not-allowed
          disabled:opacity-40"
      >
        {uploading ? "Uploading..." : `Upload ${files.length || ""} photos`}
      </button>

      {progress && (
        <p className="mt-4 text-sm text-slate-400">
          {progress}
        </p>
      )}

      {results.length > 0 && (
        <div className="mt-5 space-y-3">
          <div className="flex justify-between text-sm font-medium text-white">
            <span>Upload results</span>
            <span>
              {results.filter((r) => r.success).length}/{results.length} successful
            </span>
          </div>

          {results.map((result) => (
            <div
              key={result.name}
              className="rounded-lg bg-slate-800 p-3"
            >
              <p className="text-sm font-medium text-white">
                {result.success ? "✓ " : "✗ "}
                {result.name}
              </p>
              <p
                className={`mt-1 text-xs ${
                  result.success ? "text-green-400" : "text-red-400"
                }`}
              >
                {result.message}
              </p>
              {result.ai && (
                <p
                  className={`mt-1 text-xs ${
                    result.ai.success ? "text-slate-300" : "text-amber-400"
                  }`}
                >
                  {result.ai.success
                    ? `AI description: ${result.ai.message}`
                    : `AI description not generated: ${result.ai.message}`}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
