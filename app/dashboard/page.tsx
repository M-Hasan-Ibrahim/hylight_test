import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { createClient } from "@/lib/supabase/server";
import SignOutButton from "./sign-out-button";
import PhotoUploader from "./photo-uploader";

// With cacheComponents enabled, reading cookies (the Supabase session) must
// happen behind a <Suspense> boundary, so the page shell prerenders and the
// user-specific part streams in per request.
export default function DashboardPage() {
  return (
    <main className="min-h-screen bg-slate-950 p-8 text-white">
      <div className="mx-auto max-w-6xl">
        <Suspense fallback={<p className="text-slate-400">Loading…</p>}>
          <Dashboard />
        </Suspense>
      </div>
    </main>
  );
}

async function Dashboard() {
  // Supabase auth reads the current time (Date.now()) to check session expiry.
  // With partialPrefetching, cookies are available during the prefetch, so
  // that time read would otherwise run while prefetching. connection() defers
  // this component to the real request; the Suspense boundary above supplies
  // the prerendered fallback.
  await connection();

  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  return (
    <>
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold">GeoMap</h1>
          <p className="mt-2 text-slate-400">Welcome, {user.email}</p>
        </div>

        <SignOutButton />
      </div>

      <div className="mt-12">
        <PhotoUploader userId={user.id} />

        <div className="mt-8 rounded-xl border border-slate-800 bg-slate-900 p-8">
          <h2 className="text-xl font-semibold">Your photo map</h2>
          <p className="mt-2 text-slate-400">
            Your interactive map will appear here.
          </p>
        </div>
      </div>
    </>
  );
}
