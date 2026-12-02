"use client";

import { useRef, useState } from "react";
import { Icon } from "@/components/icons";

const chapters = [
  { time: 0, label: "0:00", title: "Logo & Pengenalan" },
  { time: 4.8, label: "0:05", title: "Kanvas Topologi & Validasi" },
  { time: 9.8, label: "0:10", title: "AI CLI Generator" },
  { time: 14.2, label: "0:14", title: "Sandbox & Ekspor ZIP" },
];

export function VideoShowcase() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const activeChapter = chapters.reduce((active, chapter) => chapter.time <= currentTime ? chapter : active, chapters[0]);

  function playChapter(time: number) {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = time;
    void video.play().catch(() => {});
  }

  return (
    <section id="video" aria-labelledby="video-title" className="scroll-mt-24 border-y border-border-soft bg-surface/50">
      <div className="mx-auto max-w-[1220px] px-5 py-14 sm:px-8 lg:py-20">
        <h2 id="video-title" className="mb-7 text-balance text-3xl font-semibold tracking-[-0.03em] sm:mb-9 sm:text-4xl">Lihat NetSim Beraksi dalam 18 Detik</h2>
        <div className="overflow-hidden rounded-xl border border-border-muted bg-surface shadow-2xl">
          <video
            ref={videoRef}
            src="/videos/netsim-showcase.mp4"
            poster="/videos/netsim-poster.png"
            controls
            playsInline
            preload="metadata"
            aria-label="Demo NetSim, dari kanvas topologi hingga ekspor konfigurasi"
            onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
            className="block w-full aspect-video bg-[#0B0E11] object-cover"
          />
          <div aria-label="Pilih bab video" role="group" className="grid grid-cols-1 border-t border-border-muted min-[370px]:grid-cols-2 lg:grid-cols-4">
            {chapters.map((chapter) => (
              <button
                key={chapter.time}
                type="button"
                onClick={() => playChapter(chapter.time)}
                aria-current={activeChapter === chapter ? "time" : undefined}
                className={`flex cursor-pointer flex-col items-start gap-2 px-4 py-4 text-left text-[13px] font-medium transition-colors hover:bg-surface-2 sm:px-6 ${activeChapter === chapter ? "bg-surface-2 text-primary" : "text-secondary"}`}
              >
                <span className={`flex items-center gap-2 font-mono text-xs ${activeChapter === chapter ? "text-neon" : "text-dim"}`}>
                  <Icon name="play" size={13} /> {chapter.label}
                </span>
                {chapter.title}
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
