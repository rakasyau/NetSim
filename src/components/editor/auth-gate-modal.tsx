"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { Icon } from "@/components/icons";

export type AuthGateReason = "save" | "ai" | "export-zip";

const copy = {
  save: {
    title: "Masuk untuk Menyimpan Proyek",
    description: "Topologi dan konfigurasi Sandbox tersimpan sementara di browser ini. Masuk atau daftar gratis untuk langsung menyimpannya sebagai proyek permanen di akunmu.",
  },
  ai: {
    title: "Aktifkan Asisten AI NetSim",
    description: "Gunakan akun gratis untuk Buat Topologi, Buat Config, dan Chat AI (Gemini). Kuota dan riwayat chat tersimpan di akunmu. Draf Sandbox otomatis ikut tersimpan sebagai proyek saat kamu masuk.",
  },
  "export-zip": {
    title: "Masuk untuk Ekspor Paket ZIP",
    description: "Kamu bisa mengunduh PNG dan JSON langsung dari Sandbox. Untuk mengemas konfigurasi multi-vendor dalam ZIP, masuk atau daftar gratis agar draf ini tersimpan sebagai proyek.",
  },
};

export function AuthGateModal({ open, reason, onClose }: {
  open: boolean;
  reason: AuthGateReason;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current;
    if (!open || !el) return;
    if (!el.open) el.showModal();
    return () => {
      if (el.open) el.close();
    };
  }, [open]);

  const callback = encodeURIComponent(`/sandbox?action=${reason === "ai" ? "ai" : "save"}`);
  return (
    <dialog ref={dialog} role="dialog" aria-modal="true" aria-labelledby="gate-title"
      aria-describedby="gate-description"
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border border-border-muted bg-surface p-0 text-primary shadow-2xl backdrop:bg-black/70"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className="p-6 sm:p-7">
        <div className="mb-5 flex items-start justify-between">
          <span className="inline-flex size-10 items-center justify-center rounded-lg border border-neon/20 bg-neon/5 text-neon">
            <Icon name={reason === "ai" ? "sparkle" : "lock"} size={20} />
          </span>
          <button type="button" aria-label="Tutup dialog" className="btn-dark !p-2" onClick={onClose}>
            <Icon name="close" size={15} />
          </button>
        </div>
        <h2 id="gate-title" className="text-xl font-semibold tracking-tight">{copy[reason].title}</h2>
        <p id="gate-description" className="mt-2 text-sm leading-relaxed text-secondary">{copy[reason].description}</p>
        <div className="mt-6 grid grid-cols-2 gap-2">
          <Link className="btn-accent" href={`/login?callbackUrl=${callback}`}>Masuk Akun</Link>
          <Link className="btn-dark" href={`/register?callbackUrl=${callback}`}>Daftar Gratis</Link>
        </div>
        <button className="mt-4 w-full cursor-pointer py-1 text-sm text-secondary hover:text-primary" type="button" onClick={onClose}>
          Lanjut Coba di Sandbox
        </button>
      </div>
    </dialog>
  );
}
