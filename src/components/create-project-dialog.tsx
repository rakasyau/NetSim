"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

/* ---------------------------------------------------------
 * CreateProjectDialog — modal aksesibel buat proyek baru
 * ------------------------------------------------------- */
export function CreateProjectDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === "Tab" && dialogRef.current) {
        const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      prevFocus?.focus();
    };
  }, [open, onClose]);

  if (!open) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const res = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, description }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setError(data.error ?? "Gagal membuat proyek.");
        return;
      }

      setName("");
      setDescription("");
      onClose();
      router.push(`/editor/${data.project.id}`);
      router.refresh();
    } catch {
      setError("Gagal terhubung ke server.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-project-title"
        className="card-dark w-full max-w-[420px] p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id="create-project-title" className="text-[18px] font-semibold text-primary mb-1">
          Buat Proyek Baru
        </h3>
        <p className="text-[13px] text-secondary mb-5">
          Mulai rancang topologi jaringan dari kanvas kosong.
        </p>

        {error && (
          <div
            role="alert"
            className="mb-4 text-[13px] bg-red-500/10 border border-red-500/30 text-red-400 rounded-lg px-3 py-2.5"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div>
            <label htmlFor="new-project-name" className="block label-caps text-secondary mb-1.5">
              Nama Proyek
            </label>
            <input
              id="new-project-name"
              type="text"
              required
              autoFocus
              className="input-dark"
              placeholder="Kantor Cabang — VLAN & OSPF"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor="new-project-desc" className="block label-caps text-secondary mb-1.5">
              Deskripsi <span className="normal-case text-dim font-normal">(opsional)</span>
            </label>
            <textarea
              id="new-project-desc"
              className="input-dark min-h-[80px] resize-y"
              placeholder="Topologi 3 lantai: HR, IT, Finance..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div className="flex gap-3 mt-1">
            <button type="submit" disabled={loading} className="btn-accent flex-1">
              {loading ? "Membuat..." : "Buat & Buka Editor"}
            </button>
            <button type="button" className="btn-dark" onClick={onClose}>
              Batal
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
