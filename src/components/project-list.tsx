"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ProjectCard, type ProjectSummary } from "@/components/project-card";
import { CreateProjectDialog } from "@/components/create-project-dialog";
import { Icon } from "@/components/icons";

/* ---------------------------------------------------------
 * ProjectList — daftar proyek dengan search & filter
 * Sinkronisasi props, pembatalan request lama, dan update lokal instan.
 * ------------------------------------------------------- */

export function ProjectList({ initialProjects }: { initialProjects: ProjectSummary[] }) {
  const [projects, setProjects] = useState<ProjectSummary[]>(initialProjects);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const firstMountRef = useRef(true);

  const fetchProjects = useCallback(async (q: string, st: string) => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (q) params.set("search", q);
      if (st) params.set("status", st);
      const res = await fetch(`/api/projects?${params.toString()}`, {
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error("Gagal memuat daftar proyek.");
      const data = (await res.json().catch(() => ({ projects: [] }))) as {
        projects?: ProjectSummary[];
      };
      setProjects(data.projects ?? []);
    } catch (e) {
      if ((e as Error).name !== "AbortError") {
        setError(e instanceof Error ? e.message : "Gagal memuat daftar proyek.");
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (firstMountRef.current) {
      firstMountRef.current = false;
      return;
    }
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => void fetchProjects(search, status), 350);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      abortRef.current?.abort();
    };
  }, [search, status, fetchProjects]);

  return (
    <>
      {/* Toolbar: search + filter */}
      <div className="flex flex-wrap items-center gap-2.5 mb-5">
        <div className="relative basis-full sm:basis-[200px] sm:flex-1 sm:max-w-[340px]">
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-secondary pointer-events-none">
            <Icon name="search" size={17} />
          </span>
          <input
            type="search"
            aria-label="Cari proyek"
            className="input-dark"
            style={{ paddingLeft: "2.25rem" }}
            placeholder="Cari proyek..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="flex items-center gap-1 bg-surface border border-border-muted rounded-lg p-1">
          {[
            { v: "", label: "Semua" },
            { v: "draft", label: "Draft" },
            { v: "completed", label: "Selesai" },
            { v: "shared", label: "Dibagikan" },
          ].map((f) => (
            <button
              key={f.v}
              type="button"
              aria-pressed={status === f.v}
              onClick={() => setStatus(f.v)}
              className={`text-[12px] px-3 py-1.5 rounded-md cursor-pointer transition-colors ${
                status === f.v
                  ? "bg-surface-2 text-neon font-semibold"
                  : "text-secondary hover:text-primary"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="hidden sm:block flex-1" />

        <button type="button" className="btn-accent text-[13px]" onClick={() => setDialogOpen(true)}>
          <Icon name="add" size={16} />
          Buat Proyek
        </button>
      </div>

      {error && (
        <div role="alert" className="mb-4 text-[13px] bg-red-500/10 border border-red-500/30 text-red-400 rounded-lg px-3 py-2.5">
          {error}
        </div>
      )}

      {loading && projects.length === 0 && (
        <div className="card-dark p-10 text-center text-[13px] text-secondary">
          Memuat proyek...
        </div>
      )}

      {!loading && projects.length === 0 && (
        <div className="card-dark p-10 text-center">
          <p className="text-[15px] font-semibold mb-1 text-primary">
            {search || status ? "Tidak ada hasil" : "Belum ada proyek"}
          </p>
          <p className="text-[13px] text-secondary mb-5">
            {search || status
              ? "Coba ubah kata kunci atau filter."
              : "Buat proyek pertamamu untuk mulai merancang topologi jaringan."}
          </p>
          {!search && !status && (
            <button type="button" className="btn-accent text-[13px]" onClick={() => setDialogOpen(true)}>
              <Icon name="add" size={16} />
              Buat Proyek Pertama
            </button>
          )}
        </div>
      )}

      {projects.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-4">
          {projects.map((p) => (
            <ProjectCard
              key={p.id}
              project={p}
              onDuplicated={(cloned) => setProjects((prev) => [cloned, ...prev])}
              onDeleted={(deletedId) =>
                setProjects((prev) => prev.filter((item) => item.id !== deletedId))
              }
              onStatusUpdated={(id, nextStatus) =>
                setProjects((prev) =>
                  prev.map((item) =>
                    item.id === id ? { ...item, status: nextStatus } : item
                  )
                )
              }
            />
          ))}
        </div>
      )}

      <CreateProjectDialog open={dialogOpen} onClose={() => setDialogOpen(false)} />
    </>
  );
}
