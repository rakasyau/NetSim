"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { StatusBadge } from "@/components/status-badge";
import { Icon } from "@/components/icons";

/* ---------------------------------------------------------
 * ProjectCard — kartu proyek di dashboard (CyberNet)
 * Aksi: buka editor, duplikat, hapus (soft delete), ubah status
 * ------------------------------------------------------- */
export type ProjectSummary = {
  id: string;
  name: string;
  description: string;
  status: string;
  tags: string[];
  nodeCount: number;
  updatedAt: string;
};

export function ProjectCard({
  project,
  onDuplicated,
  onDeleted,
  onStatusUpdated,
}: {
  project: ProjectSummary;
  onDuplicated?: (cloned: ProjectSummary) => void;
  onDeleted?: (id: string) => void;
  onStatusUpdated?: (id: string, status: string) => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  async function duplicate() {
    setBusy(true);
    try {
      const res = await fetch(`/api/projects/${project.id}/duplicate`, { method: "POST" });
      if (res.ok) {
        const data = (await res.json().catch(() => ({}))) as { project?: ProjectSummary };
        if (data.project && onDuplicated) {
          onDuplicated(data.project);
        }
        router.refresh();
      }
    } finally {
      setBusy(false);
      setMenuOpen(false);
    }
  }

  async function remove() {
    if (!confirm(`Hapus proyek "${project.name}"? Proyek akan dipindahkan ke tempat sampah dan diarsipkan dari daftar.`)) {
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/projects/${project.id}`, { method: "DELETE" });
      if (res.ok) {
        onDeleted?.(project.id);
        router.refresh();
      }
    } finally {
      setBusy(false);
      setMenuOpen(false);
    }
  }

  async function setStatus(status: string) {
    setBusy(true);
    try {
      const res = await fetch(`/api/projects/${project.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (res.ok) {
        onStatusUpdated?.(project.id, status);
        router.refresh();
      }
    } finally {
      setBusy(false);
      setMenuOpen(false);
    }
  }

  const date = new Date(project.updatedAt).toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

  return (
    <div className="card-dark flex flex-col gap-3 p-4 sm:p-5 hover:border-secondary/55 transition-colors relative group">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-surface-2 border border-border-muted flex items-center justify-center text-secondary flex-shrink-0">
            <Icon name="schema" size={16} />
          </div>
          <h4 className="font-semibold text-[14px] text-primary truncate group-hover:text-neon transition-colors">
            {project.name}
          </h4>
        </div>
        <StatusBadge status={project.status} />
      </div>

      <p className="text-[13px] leading-relaxed text-secondary line-clamp-2">
        {project.description || "Tanpa deskripsi"}
      </p>

      {project.tags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {project.tags.slice(0, 3).map((t) => (
            <span
              key={t}
              className="text-[10px] px-2 py-0.5 rounded-full bg-surface-2 border border-border-muted text-secondary"
            >
              #{t}
            </span>
          ))}
        </div>
      )}

      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-border-soft pt-3">
        <span className="tabular-nums text-[11px] text-dim">
          {project.nodeCount} perangkat · {date}
        </span>
        <div className="flex items-center gap-1">
          <Link
            href={`/editor/${project.id}`}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12px] text-neon font-semibold no-underline hover:bg-surface-2"
          >
            Buka <Icon name="arrowRight" size={14} />
          </Link>
          <div className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              disabled={busy}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-dim hover:bg-high hover:text-primary cursor-pointer disabled:opacity-40"
              aria-label="Aksi proyek"
              aria-expanded={menuOpen}
            >
              <Icon name="more" size={17} />
            </button>
            {menuOpen && (
              <div
                className="absolute right-0 top-8 z-20 card-dark w-[176px] p-1.5 shadow-xl"
                onMouseLeave={() => setMenuOpen(false)}
              >
                <button
                  type="button"
                  onClick={() => void setStatus(project.status === "completed" ? "draft" : "completed")}
                  disabled={busy}
                  className="w-full text-left text-[12px] px-3 py-2 rounded-lg hover:bg-high text-secondary hover:text-primary cursor-pointer"
                >
                  {project.status === "completed" ? "Tandai Draft" : "Tandai Selesai"}
                </button>
                <button
                  type="button"
                  onClick={() => void setStatus("shared")}
                  disabled={busy}
                  className="w-full text-left text-[12px] px-3 py-2 rounded-lg hover:bg-high text-secondary hover:text-primary cursor-pointer"
                >
                  Tandai Dibagikan
                </button>
                <button
                  type="button"
                  onClick={() => void duplicate()}
                  disabled={busy}
                  className="w-full text-left text-[12px] px-3 py-2 rounded-lg hover:bg-high text-secondary hover:text-primary cursor-pointer"
                >
                  Duplikat
                </button>
                <div className="h-px bg-border-soft my-1" />
                <button
                  type="button"
                  onClick={() => void remove()}
                  disabled={busy}
                  className="w-full text-left text-[12px] px-3 py-2 rounded-lg hover:bg-red-500/10 text-danger cursor-pointer"
                >
                  Hapus
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
