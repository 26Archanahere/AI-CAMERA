"use client";

import { useEffect, useState } from "react";

import CameraPanel from "@/components/CameraPanel";
import { fetchHealth } from "@/lib/api";

type BackendState = "checking" | "connected" | "error";

export default function Home() {
  const [backend, setBackend] = useState<BackendState>("checking");

  useEffect(() => {
    let cancelled = false;

    async function checkBackend() {
      try {
        await fetchHealth();
        if (!cancelled) setBackend("connected");
      } catch {
        if (!cancelled) setBackend("error");
      }
    }

    void checkBackend();
    const interval = setInterval(() => {
      void checkBackend();
    }, 10_000);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  const connectionLabel = {
    checking: "Checking connection",
    connected: "API connected",
    error: "API unavailable",
  }[backend];

  const connectionStyle = {
    checking: "bg-amber-400",
    connected: "bg-emerald-400",
    error: "bg-rose-400",
  }[backend];

  return (
    <main className="min-h-screen overflow-hidden">
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top_right,_rgba(37,99,235,0.13),_transparent_38%)]" />
      <div className="relative mx-auto flex min-h-screen max-w-7xl flex-col px-5 py-6 sm:px-8 lg:px-12">
        <header className="flex items-center justify-between border-b border-white/[0.08] pb-6">
          <a href="/" className="flex items-center gap-3" aria-label="VisionAI home">
            <span className="grid h-10 w-10 place-items-center rounded-xl border border-blue-400/20 bg-blue-500/10 text-blue-300">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                className="h-5 w-5"
                aria-hidden="true"
              >
                <path
                  d="M3 12s3.2-6 9-6 9 6 9 6-3.2 6-9 6-9-6-9-6Z"
                  stroke="currentColor"
                  strokeWidth="1.6"
                />
                <circle cx="12" cy="12" r="2.6" stroke="currentColor" strokeWidth="1.6" />
              </svg>
            </span>
            <span>
              <span className="block text-sm font-semibold tracking-wide text-white">
                VisionAI
              </span>
              <span className="block text-xs text-slate-500">Computer vision workspace</span>
            </span>
          </a>

          <div
            className="flex items-center gap-2.5 rounded-full border border-white/[0.08] bg-white/[0.03] px-3.5 py-2 text-xs text-slate-300"
            role="status"
            aria-live="polite"
          >
            <span className={`h-2 w-2 rounded-full ${connectionStyle}`} />
            {connectionLabel}
          </div>
        </header>

        {backend === "error" && (
          <p
            className="mt-4 rounded-lg border border-rose-400/20 bg-rose-400/[0.07] px-4 py-3 text-xs text-rose-300"
            role="alert"
          >
            Backend unreachable at{" "}
            {process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000"}.
            Start the FastAPI server — detection cannot run without it.
          </p>
        )}

        <section className="grid flex-1 content-center gap-12 py-14 lg:grid-cols-[1.05fr_0.95fr] lg:gap-20">
          <div className="flex flex-col justify-center">
            <p className="mb-5 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.2em] text-blue-300">
              <span className="h-px w-6 bg-blue-400" />
              Local-first vision
            </p>
            <h1 className="max-w-2xl text-4xl font-semibold leading-[1.12] tracking-tight text-white sm:text-5xl lg:text-6xl">
              Your vision
              <br />
              <span className="text-slate-400">starts here.</span>
            </h1>
            <p className="mt-6 max-w-lg text-base leading-7 text-slate-400">
              A private computer vision workspace. Camera frames are analyzed by
              the local FastAPI backend with YOLO. It recognizes common objects
              and animals, but not every object, plant, or species.
            </p>

            <div className="mt-9 flex flex-wrap gap-3">
              <div className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-4 py-3">
                <span className="block text-xs text-slate-500">Inference</span>
                <span className="mt-1 block text-sm font-medium text-slate-200">
                  Runs on your machine
                </span>
              </div>
              <div className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-4 py-3">
                <span className="block text-xs text-slate-500">AI API key</span>
                <span className="mt-1 block text-sm font-medium text-slate-200">
                  Not required
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center">
            <CameraPanel />
          </div>
        </section>

        <footer className="flex flex-col gap-2 border-t border-white/[0.08] pt-5 text-xs text-slate-600 sm:flex-row sm:items-center sm:justify-between">
          <span>VisionAI · Development workspace</span>
          <span>
            Common COCO categories only; detections come from the FastAPI YOLO backend.
          </span>
        </footer>
      </div>
    </main>
  );
}
