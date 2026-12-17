"use client";

import Link from "next/link";
import { Video, Clock, ArrowLeft } from "lucide-react";

export default function YoutubePublishingPage() {
  return (
    <div className="space-y-6 pb-12">
      <div className="flex items-start justify-between">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold text-zinc-100">YouTube Publishing</h1>
            <span className="px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-400 text-xs font-semibold">
              Coming Soon
            </span>
          </div>
          <p className="text-sm text-zinc-500 mt-1">
            Direct YouTube Shorts upload is coming soon. Use Google Drive, Cloudinary, or MP4 Download from your Library in the meantime.
          </p>
        </div>
        <Link
          href="/media/library"
          className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-zinc-700 bg-zinc-800 text-zinc-200 text-xs hover:bg-zinc-700 transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Open Library
        </Link>
      </div>

      <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Video className="w-8 h-8 text-red-500" />
          <div>
            <h3 className="text-sm font-semibold text-zinc-100">Direct YouTube Shorts Upload</h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              OAuth channel linking and automated Shorts publishing are disabled in this release.
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/15 text-amber-400 text-xs font-semibold">
          <Clock className="w-3.5 h-3.5" /> Coming Soon
        </span>
      </div>
    </div>
  );
}
