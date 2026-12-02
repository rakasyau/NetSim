"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { deviceInfo, type DeviceType } from "@/lib/device-catalog";
import { Icon } from "@/components/icons";

/* ============================================================
 * ProjectsTable — tabel Proyek Saya CyberNet
 * Filter vendor asli, seleksi aman pada hasil terlihat,
 * konfirmasi massal eksplisit, serta paginasi nyata.
 * ============================================================ */

type ProjectNodeSummary = {
  type: string;
  vendor?: string;
};

type ProjectRow = {
  id: string;
  name: string;
  description: string;
  status: string;
  tags: string[];
  nodes: ProjectNodeSummary[];
  updatedAt: string;
};

const PAGE_SIZE = 20;

const STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  completed: "Selesai",
  shared: "Dibagikan",
};

const STATUS_STYLE: Record<string, { text: string; dot: string }> = {
  draft: { text: "text-secondary", dot: "bg-secondary" },
  completed: { text: "text-neon", dot: "bg-neon" },
  shared: { text: "text-emerald", dot: "bg-emerald" },
};

function countByType(nodes: { type: string }[]): [string, number][] {
  const map = new Map<string, number>();
  for (const n of nodes) map.set(n.type, (map.get(n.type) ?? 0) + 1);
  return [...map.entries()].sort((a, b) => b[1] - a[1]);
}

const TYPE_SHORT: Record<string, string> = {
  router: "R",
  switch: "S",
  server: "SRV",
  firewall: "FW",
  pc: "PC",
  laptop: "LT",
  ap: "AP",
  cloud: "CLD",
  printer: "PR",
};

function formatAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "baru saja";
  if (mins < 60) return `${mins} mnt lalu`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} jam lalu`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} hari lalu`;
  return new Date(iso).toLocaleDateString("id-ID", { day: "numeric", month: "short" });
}

export function ProjectsTable({ initialProjects }: { initialProjects: ProjectRow[] }) {
  const [projects, setProjects] = useState(initialProjects);
  const [search, setSearch] = useState("");
  const [vendor, setVendor] = useState("all");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState<string | null>(null);
  const [batchMessage, setBatchMessage] = useState<string | null>(null);
  const router = useRouter();

  const filtered = useMemo(() => {
    let list = projects;
    if (vendor !== "all") {
      list = list.filter(
        (p) =>
          p.tags.some((t) => t.toLowerCase() === vendor) ||
          p.nodes.some((n) => (n.vendor ?? "").toLowerCase() === vendor)
      );
    }
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.description.toLowerCase().includes(q)
      );
    }
    return list;
  }, [projects, search, vendor]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginated = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filtered.slice(start, start + PAGE_SIZE);
  }, [filtered, safePage]);

  const visibleSelectedIds = useMemo(() => {
    const visibleIds = new Set(filtered.map((p) => p.id));
    return [...selected].filter((id) => visibleIds.has(id));
  }, [filtered, selected]);

  const allPageSelected =
    paginated.length > 0 && paginated.every((p) => selected.has(p.id));

  const handleVendorChange = (nextVendor: string) => {
    setVendor(nextVendor);
    setPage(1);
    setSelected(new Set());
  };

  const handleSearchChange = (nextSearch: string) => {
    setSearch(nextSearch);
    setPage(1);
    setSelected(new Set());
  };

  const toggleAllOnPage = (checked: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const p of paginated) {
        if (checked) next.add(p.id);
        else next.delete(p.id);
      }
      return next;
    });
  };

  const toggleOne = (id: string, checked: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  async function duplicateOne(id: string) {
    if (busy) return;
    setBusy(id);
    setBatchMessage(null);
    try {
      const res = await fetch(`/api/projects/${id}/duplicate`, { method: "POST" });
      if (!res.ok) throw new Error("gagal duplikasi");
      const data = (await res.json().catch(() => ({}))) as { project?: ProjectRow };
      if (data.project) {
        setProjects((prev) => [data.project!, ...prev]);
      }
      router.refresh();
    } catch {
      setBatchMessage("Gagal menduplikasi proyek.");
    } finally {
      setBusy(null);
    }
  }

  async function removeOne(id: string) {
    if (busy) return;
    const target = projects.find((p) => p.id === id);
    if (
      !confirm(
        `Hapus proyek "${target?.name ?? id}"? Proyek akan diarsipkan ke tempat sampah.`
      )
    ) {
      return;
    }
    setBusy(id);
    setBatchMessage(null);
    try {
      const res = await fetch(`/api/projects/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("gagal hapus");
      setProjects((prev) => prev.filter((p) => p.id !== id));
      setSelected((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      router.refresh();
    } catch {
      setBatchMessage("Gagal menghapus proyek.");
    } finally {
      setBusy(null);
    }
  }

  async function bulkDuplicate() {
    if (busy || visibleSelectedIds.length === 0) return;
    setBusy("bulk");
    setBatchMessage(null);
    const created: ProjectRow[] = [];
    let failed = 0;

    for (const id of visibleSelectedIds) {
      const res = await fetch(`/api/projects/${id}/duplicate`, { method: "POST" });
      if (res.ok) {
        const data = (await res.json().catch(() => ({}))) as { project?: ProjectRow };
        if (data.project) created.push(data.project);
      } else {
        failed += 1;
      }
    }

    if (created.length > 0) {
      setProjects((prev) => [...created, ...prev]);
      router.refresh();
    }
    if (failed > 0) {
      setBatchMessage(`${created.length} proyek diduplikasi, ${failed} gagal.`);
    }
    setSelected(new Set());
    setBusy(null);
  }

  async function bulkRemove() {
    if (busy || visibleSelectedIds.length === 0) return;
    const targets = filtered.filter((p) => visibleSelectedIds.includes(p.id));
    const previewNames = targets
      .slice(0, 3)
      .map((p) => `"${p.name}"`)
      .join(", ");
    const suffix = targets.length > 3 ? ` dan ${targets.length - 3} lainnya` : "";
    if (
      !confirm(
        `Hapus ${targets.length} proyek terpilih (${previewNames}${suffix})? Proyek akan dipindahkan ke tempat sampah.`
      )
    ) {
      return;
    }

    setBusy("bulk");
    setBatchMessage(null);
    const removedIds = new Set<string>();
    let failed = 0;

    for (const id of visibleSelectedIds) {
      const res = await fetch(`/api/projects/${id}`, { method: "DELETE" });
      if (res.ok) removedIds.add(id);
      else failed += 1;
    }

    if (removedIds.size > 0) {
      setProjects((prev) => prev.filter((p) => !removedIds.has(p.id)));
      setSelected((prev) => {
        const next = new Set(prev);
        for (const id of removedIds) next.delete(id);
        return next;
      });
      router.refresh();
    }
    if (failed > 0) {
      setBatchMessage(`${removedIds.size} proyek dihapus, ${failed} gagal.`);
    }
    setBusy(null);
  }

  return (
    <div>
      {/* Header + Filter */}
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-6 mb-8">
        <div>
          <h2 className="text-[28px] sm:text-[32px] font-semibold tracking-tight text-primary mb-1">
            Proyek Saya
          </h2>
          <p className="text-[14px] text-secondary">
            Kelola dan organisasikan topologi simulasi jaringanmu.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {/* Search */}
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-secondary text-[18px] pointer-events-none">
              <Icon name="search" size={18} />
            </span>
            <input
              type="text"
              aria-label="Cari proyek"
              value={search}
              onChange={(e) => handleSearchChange(e.target.value)}
              placeholder="Cari proyek..."
              className="w-[220px] bg-bg border border-border-muted rounded-lg pl-10 pr-4 py-2 text-[14px] text-primary placeholder:text-dim focus:outline-none focus:border-neon focus:ring-1 focus:ring-neon transition-colors"
            />
          </div>
          {/* Filter vendor asli */}
          <div className="flex bg-surface border border-border-muted rounded-lg p-1 overflow-x-auto">
            {[
              { v: "all", label: "Semua" },
              { v: "cisco", label: "Cisco" },
              { v: "mikrotik", label: "Mikrotik" },
              { v: "linux", label: "Linux" },
            ].map((f) => (
              <button
                key={f.v}
                type="button"
                aria-pressed={vendor === f.v}
                onClick={() => handleVendorChange(f.v)}
                className={`px-3 sm:px-4 py-1.5 rounded-md text-[13px] sm:text-[14px] cursor-pointer transition-colors ${
                  vendor === f.v
                    ? "bg-surface-2 text-primary"
                    : "text-secondary hover:text-primary hover:bg-high"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          {/* Bulk actions hanya untuk hasil terlihat */}
          {visibleSelectedIds.length > 0 && (
            <div className="flex items-center gap-2 border-l border-border-muted pl-3 ml-2">
              <span className="text-[12px] text-secondary">
                {visibleSelectedIds.length} dipilih
              </span>
              <button
                type="button"
                title="Duplikat terpilih"
                disabled={busy !== null}
                onClick={() => void bulkDuplicate()}
                className="p-2 rounded-lg text-secondary hover:text-primary hover:bg-high transition-colors cursor-pointer disabled:opacity-40"
              >
                <Icon name="copy" size={20} />
              </button>
              <button
                type="button"
                title="Hapus terpilih"
                disabled={busy !== null}
                onClick={() => void bulkRemove()}
                className="p-2 rounded-lg text-danger hover:bg-high transition-colors cursor-pointer disabled:opacity-40"
              >
                <Icon name="trash" size={20} />
              </button>
            </div>
          )}
        </div>
      </div>

      {batchMessage && (
        <div
          role="alert"
          className="mb-4 text-[13px] bg-amber-500/10 border border-amber-500/30 text-amber-300 rounded-lg px-3 py-2"
        >
          {batchMessage}
        </div>
      )}

      {/* Table */}
      <div className="card-dark overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-surface-2 border-b border-border-muted label-caps text-secondary">
              <th className="py-3 px-4 w-12 text-center">
                <input
                  type="checkbox"
                  aria-label="Pilih semua proyek di halaman ini"
                  checked={allPageSelected}
                  onChange={(e) => toggleAllOnPage(e.target.checked)}
                  className="w-[18px] h-[18px] rounded-[4px] accent-[#c3f400] cursor-pointer"
                />
              </th>
              <th className="py-3 px-4">Nama Proyek</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4">Infrastruktur</th>
              <th className="py-3 px-4 hidden sm:table-cell">Terakhir Diedit</th>
              <th className="py-3 px-4 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="text-[14px]">
            {paginated.length === 0 && (
              <tr>
                <td colSpan={6} className="py-12 text-center text-secondary">
                  {search || vendor !== "all"
                    ? "Tidak ada hasil yang cocok."
                    : "Belum ada proyek. Buat proyek pertamamu!"}
                </td>
              </tr>
            )}
            {paginated.map((p) => {
              const st = STATUS_STYLE[p.status] ?? STATUS_STYLE.draft;
              const chips = countByType(p.nodes);
              return (
                <tr
                  key={p.id}
                  className="border-b border-border-soft hover:bg-surface-2/65 transition-colors group"
                >
                  <td className="py-3 px-4 text-center">
                    <input
                      type="checkbox"
                      aria-label={`Pilih proyek ${p.name}`}
                      checked={selected.has(p.id)}
                      onChange={(e) => toggleOne(p.id, e.target.checked)}
                      className="w-[18px] h-[18px] rounded-[4px] accent-[#c3f400] cursor-pointer"
                    />
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded bg-container flex items-center justify-center border border-border-muted text-secondary">
                        <Icon name="schema" size={16} />
                      </div>
                      <div>
                        <Link
                          href={`/editor/${p.id}`}
                          className="font-semibold text-primary hover:text-neon transition-colors no-underline"
                        >
                          {p.name}
                        </Link>
                        <div className="text-[12px] text-secondary mt-0.5">
                          ID: {p.id.slice(-6).toUpperCase()}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="py-3 px-4">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-container border border-border-muted text-[12px] font-semibold ${st.text}`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                      {STATUS_LABEL[p.status] ?? "Draft"}
                    </span>
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex gap-2 flex-wrap">
                      {chips.length === 0 && (
                        <span className="text-[12px] text-dim">kosong</span>
                      )}
                      {chips.map(([type, count]) => (
                        <span
                          key={type}
                          title={type}
                          className="px-2 py-0.5 rounded bg-container border border-border-muted tabular-nums text-[12px] text-secondary inline-flex items-center gap-1"
                        >
                          <Icon name={deviceInfo(type as DeviceType)?.iconName ?? "server"} size={12} />
                          {count} {TYPE_SHORT[type] ?? type}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-secondary hidden sm:table-cell">
                    {formatAgo(p.updatedAt)}
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex justify-end items-center gap-1">
                      <Link
                        href={`/editor/${p.id}`}
                        title="Buka Editor"
                        className="text-secondary hover:text-neon hover:bg-high inline-flex items-center justify-center rounded-md size-8 transition-colors no-underline"
                      >
                        <Icon name="cursor" size={17} />
                      </Link>
                      <button
                        type="button"
                        title="Duplikat"
                        onClick={() => void duplicateOne(p.id)}
                        disabled={busy !== null}
                        className="text-secondary hover:text-neon hover:bg-high inline-flex items-center justify-center rounded-md size-8 transition-colors cursor-pointer disabled:opacity-40"
                      >
                        <Icon name="copy" size={17} />
                      </button>
                      <button
                        type="button"
                        title="Hapus"
                        onClick={() => void removeOne(p.id)}
                        disabled={busy !== null}
                        className="text-secondary hover:text-danger hover:bg-high inline-flex items-center justify-center rounded-md size-8 transition-colors cursor-pointer disabled:opacity-40"
                      >
                        <Icon name="trash" size={17} />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {/* Pagination footer */}
        <div className="bg-surface-2 border-t border-border-muted p-4 flex items-center justify-between">
          <span className="text-[13px] sm:text-[14px] text-secondary">
            Menampilkan {paginated.length} dari {filtered.length} proyek (Hal. {safePage}/{totalPages})
          </span>
          <div className="flex gap-1">
            <button
              type="button"
              aria-label="Halaman sebelumnya"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="p-1 rounded bg-container border border-border-muted text-secondary hover:text-primary transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Icon name="chevL" size={20} />
            </button>
            <button
              type="button"
              aria-label="Halaman berikutnya"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="p-1 rounded bg-container border border-border-muted text-secondary hover:text-primary transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Icon name="chevR" size={20} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
