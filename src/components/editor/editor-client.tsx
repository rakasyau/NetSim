"use client";

/* ---------------------------------------------------------
 * EditorClient — layout editor CyberNet:
 * topbar + mini rail + toolbar editor + canvas + panel kanan
 * responsif, ekspor PNG full-bounds, ZIP terverifikasi,
 * flush autosave saat navigasi, dan kontrol aksesibel.
 * ------------------------------------------------------- */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { getNodesBounds, getViewportForBounds } from "@xyflow/react";
import { toPng } from "html-to-image";
import { Toolbelt } from "@/components/editor/toolbelt";
import { TopologyCanvas } from "@/components/editor/topology-canvas";
import { PropertyPanel } from "@/components/editor/property-panel";
import { ConfigEditor } from "@/components/editor/config-editor";
import { AiPanel, type ChatMsg } from "@/components/editor/ai-panel";
import { useEditorStore, type StoredNodeConfig } from "@/components/editor/editor-store";
import { toFlow, toStored, type FlowEdge, type FlowNode } from "@/lib/topology-types";
import { NetSimLogo } from "@/components/brand-logo";
import type { AuthGateReason } from "./auth-gate-modal";
import { Icon } from "@/components/icons";

type ProjectData = {
  id: string;
  name: string;
  topologyRevision?: number;
  topology?: { nodes?: unknown[]; edges?: unknown[] } | null;
  configs?: StoredNodeConfig[];
  draftScripts?: Record<string, string>;
  initialChatHistory?: ChatMsg[];
};

type EditorProps = {
  project: ProjectData;
  mode?: "project" | "sandbox";
  isAuthenticated?: boolean;
  savingToCloud?: boolean;
  localDraftUnavailable?: boolean;
  onRequireAuth?: (reason: AuthGateReason) => void;
  onPromoteToProject?: () => Promise<void> | void;
  onResetSandbox?: () => void;
};

export function EditorClient({
  project, mode = "project", isAuthenticated = true, savingToCloud = false, localDraftUnavailable = false,
  onRequireAuth, onPromoteToProject, onResetSandbox,
}: EditorProps) {
  const sandbox = mode === "sandbox";
  const guest = sandbox && !isAuthenticated;
  const homeHref = guest ? "/" : "/dashboard";
  const router = useRouter();
  const init = useEditorStore((s) => s.init);
  const saveState = useEditorStore((s) => s.saveState);
  const saveError = useEditorStore((s) => s.error);
  const conflictDetected = useEditorStore((s) => s.conflictDetected);
  const interactionMode = useEditorStore((s) => s.interactionMode);
  const setInteractionMode = useEditorStore((s) => s.setInteractionMode);
  const save = useEditorStore((s) => s.save);
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);

  const [exporting, setExporting] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportError, setExportError] = useState<{ message: string; format: "png" | "zip" } | null>(null);
  const [placeholderNotice, setPlaceholderNotice] = useState<string | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiMode, setAiMode] = useState<"chat" | "topology" | "config">("chat");
  const [helpOpen, setHelpOpen] = useState(false);
  const [rightTab, setRightTab] = useState<"props" | "config">("props");
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
  const [zoomPct, setZoomPct] = useState(90);
  const canvasRef = useRef<HTMLDivElement>(null);

  const openAi = (panelMode: "chat" | "topology" | "config") => {
    if (sandbox) {
      if (onRequireAuth) onRequireAuth("ai");
      else if (isAuthenticated) void onPromoteToProject?.();
      return;
    }
    setAiMode(panelMode);
    setAiOpen(true);
  };

  // Inisialisasi ulang setiap kali project.id berubah
  const initializedProjectId = useRef<string | null>(null);
  useEffect(() => {
    if (initializedProjectId.current === project.id) return;
    initializedProjectId.current = project.id;
    const { nodes, edges } = toFlow(project.topology as Parameters<typeof toFlow>[0]);
    init(project.id, nodes as FlowNode[], edges as FlowEdge[], {
      localOnly: sandbox,
      serverRevision: project.topologyRevision ?? 0,
      configs: project.configs ?? [],
    });
    if (sandbox && project.draftScripts) {
      for (const [id, script] of Object.entries(project.draftScripts)) {
        useEditorStore.getState().setDraftScript(id, script);
      }
    }
  }, [init, project, sandbox]);

  useEffect(() => {
    if (sandbox || new URLSearchParams(window.location.search).get("openAi") !== "1") return;
    const frame = requestAnimationFrame(() => {
      setAiMode("chat");
      setAiOpen(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [project.id, sandbox]);

  // Zoom % dari React Flow (TopologyCanvas dispatch event)
  useEffect(() => {
    const onZoom = (e: Event) => {
      const detail = (e as CustomEvent<number>).detail;
      if (typeof detail === "number" && Number.isFinite(detail)) {
        setZoomPct(Math.round(detail * 100));
      }
    };
    const onZoomBtn = (e: Event) => {
      const delta = (e as CustomEvent<number>).detail;
      if (typeof delta === "number") {
        setZoomPct((z) => Math.max(20, Math.min(250, z + delta)));
      }
    };
    window.addEventListener("netsim:zoomchange", onZoom);
    window.addEventListener("netsim:zoom", onZoomBtn);
    return () => {
      window.removeEventListener("netsim:zoomchange", onZoom);
      window.removeEventListener("netsim:zoom", onZoomBtn);
    };
  }, []);

  async function navigateSafely(href: string) {
    const s = useEditorStore.getState();
    if (s.saveState === "dirty" || s.saveState === "saving") {
      const ok = await s.save();
      if (!ok) {
        const proceed = confirm(
          "Perubahan terbaru belum tersimpan. Tetap tinggalkan halaman editor?"
        );
        if (!proceed) return;
      }
    }
    router.push(href);
  }

  async function exportPng() {
    const viewportEl = canvasRef.current?.querySelector(".react-flow__viewport") as HTMLElement | null;
    if (!viewportEl) return;
    const currentNodes = useEditorStore.getState().nodes;
    if (currentNodes.length === 0) {
      setExportError({ format: "png", message: "Kanvas masih kosong — tambahkan perangkat sebelum ekspor PNG." });
      setExportOpen(false);
      return;
    }

    setExporting(true);
    setExportOpen(false);
    setExportError(null);

    try {
      const bounds = getNodesBounds(currentNodes);
      const imageWidth = Math.max(960, Math.ceil(bounds.width + 180));
      const imageHeight = Math.max(600, Math.ceil(bounds.height + 180));
      const vp = getViewportForBounds(bounds, imageWidth, imageHeight, 0.35, 1.5, 0.15);

      const dataUrl = await toPng(viewportEl, {
        backgroundColor: "#0B0E11",
        width: imageWidth,
        height: imageHeight,
        pixelRatio: 2,
        style: {
          width: `${imageWidth}px`,
          height: `${imageHeight}px`,
          transform: `translate(${vp.x}px, ${vp.y}px) scale(${vp.zoom})`,
        },
      });
      const a = document.createElement("a");
      a.href = dataUrl;
      a.download = `${project.name || "topologi"}.png`;
      a.click();
    } catch (e) {
      console.error("Export PNG gagal:", e);
      setExportError({ format: "png", message: "Gagal mengekspor gambar PNG. Silakan coba lagi." });
    } finally {
      setExporting(false);
    }
  }

  function exportJson() {
    setExportOpen(false);
    setExportError(null);
    const s = useEditorStore.getState();
    const stored = toStored(s.nodes as FlowNode[], s.edges as FlowEdge[]);
    const blob = new Blob(
      [
        JSON.stringify(
          {
            name: project.name,
            exportedAt: new Date().toISOString(),
            topologyRevision: s.serverRevision,
            topology: stored,
          },
          null,
          2
        ),
      ],
      { type: "application/json" }
    );
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${project.name || "topologi"}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  async function exportZip(allowPlaceholders = false) {
    if (sandbox) {
      setExportOpen(false);
      if (guest) onRequireAuth?.("export-zip");
      else await onPromoteToProject?.();
      return;
    }
    setExporting(true);
    setExportOpen(false);
    setExportError(null);
    setPlaceholderNotice(null);

    try {
      const s = useEditorStore.getState();
      if (s.saveState === "dirty" || s.saveState === "saving") {
        const savedOk = await s.save();
        if (!savedOk) {
          throw new Error("Gagal menyinkronkan topologi sebelum ekspor ZIP.");
        }
      }

      const configurableTypes = new Set(["router", "switch", "server", "firewall"]);
      const dirtyConfigs = s.nodes
        .filter((n) => configurableTypes.has(n.data.type))
        .map((n) => {
          const draft = s.draftScriptsByNode[n.id];
          const savedScript = s.configsByNode[n.id]?.script ?? "";
          if (draft === undefined || draft === savedScript) return null;
          return {
            nodeId: n.id,
            script: draft,
            generatedBy: "user" as const,
          };
        })
        .filter(
          (c): c is { nodeId: string; script: string; generatedBy: "user" } =>
            c !== null
        );

      if (dirtyConfigs.length > 0) {
        const cfgRes = await fetch(`/api/projects/${project.id}/configs`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ configs: dirtyConfigs }),
        });
        const cfgData = (await cfgRes.json().catch(() => ({}))) as {
          error?: string;
          configs?: StoredNodeConfig[];
        };
        if (!cfgRes.ok) {
          throw new Error(
            cfgData.error ?? "Gagal menyinkronkan draf konfigurasi sebelum ekspor."
          );
        }
        if (Array.isArray(cfgData.configs)) {
          s.commitSavedConfigs(cfgData.configs);
        }
      }

      const qs = allowPlaceholders ? "?allowPlaceholders=1" : "";
      const res = await fetch(`/api/projects/${project.id}/export${qs}`);
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          code?: string;
        };
        if (res.status === 422 && data.code === "unresolved_placeholders") {
          setPlaceholderNotice(
            data.error ??
              "Masih ada placeholder kredensial wajib yang belum diganti di script config."
          );
          return;
        }
        throw new Error(data.error ?? "Gagal mengekspor arsip ZIP.");
      }

      const blob = await res.blob();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${project.name || "topologi"}.zip`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      console.error("Export ZIP gagal:", e);
      setExportError({ format: "zip", message: e instanceof Error ? e.message : "Gagal mengekspor arsip ZIP." });
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="h-dvh flex flex-col bg-bg text-primary overflow-hidden">
      {/* ---------- TopAppBar ---------- */}
      <header className={`shrink-0 bg-container border-b border-border-muted flex items-center justify-between px-3 sm:px-6 relative z-30 gap-2 ${sandbox ? "max-sm:flex-wrap max-sm:py-2 sm:h-16" : "h-16"}`}>
        <div className="flex items-center gap-3 sm:gap-5 min-w-0">
          <Link
            href={homeHref}
            onClick={(e) => {
              e.preventDefault();
              void navigateSafely(homeHref);
            }}
            className="flex items-center gap-2 no-underline shrink-0"
          >
            <NetSimLogo size="sm" showWordmark />
          </Link>
          <div className="w-px h-5 bg-border-muted hidden sm:block" />
          <div className="min-w-0">
            <div className="text-[13px] sm:text-[14px] font-semibold text-primary leading-tight truncate max-w-[140px] sm:max-w-[260px]">
              {project.name}
            </div>
            <div className="text-[11px] text-secondary flex items-center gap-1.5">
              {sandbox ? (
                <>
                  <span className="rounded-full border border-neon/20 bg-neon/5 px-1.5 text-neon">Mode Sandbox</span>
                  {!localDraftUnavailable && saveState === "saved" && <span className="whitespace-nowrap">Draf Browser Lokal</span>}
                </>
              ) : (
                <><span className="w-1.5 h-1.5 rounded-full bg-neon" /> Editor Topologi</>
              )}
            </div>
          </div>
        </div>

        <div className={`flex items-center gap-2 sm:gap-3 shrink-0 ${sandbox ? "max-sm:w-full max-sm:gap-1.5" : ""}`}>
          {sandbox && (
            <>
              <button type="button" onClick={onResetSandbox} title="Reset Demo" aria-label="Reset Demo" disabled={savingToCloud} className="btn-dark !px-2.5 !py-1.5 whitespace-nowrap">
                <Icon name="rotateCcw" size={15} /> <span className="hidden min-[430px]:inline">Reset Demo</span>
              </button>
              <button type="button" onClick={() => guest ? onRequireAuth?.("save") : void onPromoteToProject?.()} disabled={savingToCloud} className="btn-accent !px-2.5 !py-1.5 whitespace-nowrap">
                <Icon name="save" size={15} /> Simpan Proyek
              </button>
            </>
          )}
          {/* Save state pill */}
          {!sandbox && saveState === "dirty" && (
            <button
              type="button"
              onClick={() => void save()}
              className="text-[11px] text-amber-300 bg-amber-500/10 px-2.5 py-1 rounded-full border border-amber-500/25 cursor-pointer hover:border-amber-400"
              title="Klik untuk simpan sekarang"
            >
              Belum tersimpan
            </button>
          )}
          {saveState === "saving" && (
            <span className="text-[11px] text-amber-400 bg-amber-500/10 px-2.5 py-1 rounded-full border border-amber-500/20">
              Menyimpan...
            </span>
          )}
          {!sandbox && saveState === "saved" && (
            <span className="text-[11px] text-emerald-400 bg-emerald-500/10 px-2.5 py-1 rounded-full border border-emerald-500/20 hidden sm:flex items-center gap-1">
              <Icon name="check" size={12} /> Tersimpan
            </span>
          )}
          {saveState === "error" && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void save({ forceOverwrite: conflictDetected })}
                title={saveError ?? "Gagal menyimpan — klik untuk coba lagi"}
                className="text-[11px] text-red-300 bg-red-500/15 px-2.5 py-1 rounded-full border border-red-500/30 cursor-pointer hover:bg-red-500/25"
              >
                {conflictDetected ? "Konflik · Timpa Lokal" : "Gagal · Coba Lagi"}
              </button>
            </div>
          )}

          {/* Export dropdown (tersedia di semua lebar layar) */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setExportOpen((v) => !v)}
              disabled={exporting}
              aria-expanded={exportOpen}
              aria-label={exporting ? "Mengekspor proyek" : "Ekspor proyek"}
              title="Ekspor"
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 rounded-lg bg-surface-2 border border-border-muted text-[12px] text-primary hover:border-neon transition-colors cursor-pointer disabled:opacity-50"
            >
              <Icon name="download" size={15} />
              <span className="hidden sm:inline">{exporting ? "Mengekspor..." : "Ekspor"}</span>
              <Icon name="chevDown" size={14} className={`text-dim transition-transform ${exportOpen ? "rotate-180" : ""}`} />
            </button>
            {exportOpen && (
              <div className="absolute right-0 top-full mt-1.5 z-40 card-dark w-[210px] p-1.5 shadow-xl">
                <button
                  type="button"
                  onClick={() => void exportPng()}
                  className="w-full flex items-center gap-2.5 text-left text-[12.5px] px-3 py-2 rounded-lg hover:bg-high text-primary cursor-pointer"
                >
                  <Icon name="image" size={15} className="text-secondary" />
                  Ekspor PNG (utuh)
                </button>
                <button
                  type="button"
                  onClick={() => void exportZip(false)}
                  className="w-full flex items-center gap-2.5 text-left text-[12.5px] px-3 py-2 rounded-lg hover:bg-high text-primary cursor-pointer"
                >
                  <Icon name="folder" size={15} className="text-secondary" />
                  Ekspor ZIP (config)
                </button>
                <button
                  type="button"
                  onClick={exportJson}
                  className="w-full flex items-center gap-2.5 text-left text-[12.5px] px-3 py-2 rounded-lg hover:bg-high text-primary cursor-pointer"
                >
                  <Icon name="dns" size={15} className="text-secondary" />
                  Ekspor JSON (topologi)
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setMobilePanelOpen((v) => !v)}
            aria-label={mobilePanelOpen ? "Tutup Panel" : "Properti"}
            className="lg:hidden px-2 py-1.5 rounded-lg bg-surface-2 border border-border-muted text-[12px] text-primary hover:border-neon cursor-pointer"
          >
            <Icon name="sliders" size={16} className="sm:hidden" />
            <span className="hidden sm:inline">{mobilePanelOpen ? "Tutup Panel" : "Properti"}</span>
          </button>

          <button
            type="button"
            onClick={() => setHelpOpen(true)}
            title="Panduan & Pintasan"
            aria-label="Panduan dan pintasan keyboard"
            className="w-8 h-8 flex items-center justify-center rounded-full text-secondary hover:text-neon hover:bg-high transition-colors cursor-pointer"
          >
            <Icon name="help" size={19} />
          </button>
        </div>
      </header>

      {exportError && (
        <div
          role="alert"
          className="bg-red-500/10 border-b border-red-500/30 px-4 py-2 text-[12px] text-red-300 flex items-center justify-between gap-3"
        >
          <span>{exportError.message}</span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void (exportError.format === "png" ? exportPng() : exportZip(false))}
              className="underline hover:text-white cursor-pointer"
            >
              Coba Lagi
            </button>
            <button
              type="button"
              onClick={() => setExportError(null)}
              className="text-secondary hover:text-white cursor-pointer"
            >
              Tutup
            </button>
          </div>
        </div>
      )}

      {placeholderNotice && (
        <div
          role="alert"
          className="bg-amber-500/10 border-b border-amber-500/30 px-4 py-2 text-[12px] text-amber-300 flex flex-wrap items-center justify-between gap-2"
        >
          <span>{placeholderNotice}</span>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => {
                setRightTab("config");
                setMobilePanelOpen(true);
                setPlaceholderNotice(null);
              }}
              className="underline hover:text-white cursor-pointer"
            >
              Buka Config Editor
            </button>
            <button
              type="button"
              onClick={() => void exportZip(true)}
              className="underline hover:text-white cursor-pointer"
            >
              Ekspor Draf Saja
            </button>
            <button
              type="button"
              onClick={() => setPlaceholderNotice(null)}
              className="text-secondary hover:text-white cursor-pointer"
            >
              Tutup
            </button>
          </div>
        </div>
      )}

      <div className="flex-1 flex min-h-0 relative">
        {/* ---------- Mini rail (w-12 sm:w-16) ---------- */}
        <aside className="w-12 sm:w-16 bg-surface border-r border-border-muted flex flex-col items-center py-4 gap-5 z-10 shrink-0">
          <Link
            href={homeHref}
            onClick={(e) => {
              e.preventDefault();
              void navigateSafely(homeHref);
            }}
            title={guest ? "Beranda" : "Dashboard"}
            aria-label={guest ? "Beranda" : "Dashboard"}
            className="text-secondary hover:text-neon hover:bg-high p-2 rounded-lg transition-colors no-underline"
          >
            <Icon name="dashboard" size={20} />
          </Link>
          <Link
            href={guest ? "/sandbox" : "/dashboard/projects"}
            onClick={(e) => {
              e.preventDefault();
              void navigateSafely(guest ? "/sandbox" : "/dashboard/projects");
            }}
            title={guest ? "Sandbox Aktif" : "Proyek Saya"}
            aria-label={guest ? "Sandbox Aktif" : "Proyek Saya"}
            aria-current={guest ? "page" : undefined}
            className="text-secondary hover:text-neon hover:bg-high p-2 rounded-lg transition-colors no-underline"
          >
            <Icon name={guest ? "schema" : "folder"} size={20} className={guest ? "text-neon" : undefined} />
          </Link>
          {!guest && <span
            title="Editor Topologi (aktif)"
            className="bg-surface-2 text-neon border border-border-muted p-2 rounded-lg"
          >
            <Icon name="schema" size={20} />
          </span>}
          <button
            type="button"
            onClick={() => openAi("chat")}
            title="Asisten AI"
            aria-label="Buka Asisten AI"
            className="text-secondary hover:text-neon hover:bg-high p-2 rounded-lg transition-colors cursor-pointer"
          >
            <span className="relative inline-flex">
                <Icon name="smartToy" size={20} />
                {guest && <Icon name="lock" size={12} className="absolute -bottom-1 -right-1 rounded-sm bg-surface" />}
              </span>
          </button>
          <div className="mt-auto">
            <Link
              href={guest ? "/login?callbackUrl=%2Fsandbox" : "/dashboard/settings"}
              onClick={(e) => {
                e.preventDefault();
                void navigateSafely(guest ? "/login?callbackUrl=%2Fsandbox" : "/dashboard/settings");
              }}
              title={guest ? "Masuk" : "Pengaturan"}
              aria-label={guest ? "Masuk" : "Pengaturan"}
              className="text-secondary hover:text-neon hover:bg-high p-2 rounded-lg transition-colors no-underline"
            >
              <Icon name={guest ? "person" : "settings"} size={20} />
            </Link>
          </div>
        </aside>

        {/* ---------- Main workspace ---------- */}
        <main className="flex-1 flex flex-col min-w-0 relative">
          {/* Editor Toolbar */}
          <div className="h-12 bg-surface border-b border-border-muted flex items-center justify-between px-2 sm:px-3 z-10 shrink-0 shadow-sm gap-2 overflow-x-auto">
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                title="Mode Pilih"
                aria-pressed={interactionMode === "select"}
                onClick={() => setInteractionMode("select")}
                className={`p-1.5 rounded transition-colors cursor-pointer ${
                  interactionMode === "select"
                    ? "text-neon bg-surface-2"
                    : "text-secondary hover:text-neon hover:bg-surface-2"
                }`}
              >
                <Icon name="cursor" size={16} />
              </button>
              <button
                type="button"
                title="Mode Geser Kanvas"
                aria-pressed={interactionMode === "pan"}
                onClick={() => setInteractionMode("pan")}
                className={`p-1.5 rounded transition-colors cursor-pointer ${
                  interactionMode === "pan"
                    ? "text-neon bg-surface-2"
                    : "text-secondary hover:text-neon hover:bg-surface-2"
                }`}
              >
                <Icon name="pan" size={16} />
              </button>
              <div className="w-px h-4 bg-border-muted mx-1 sm:mx-2" />
              <button
                type="button"
                title="Perkecil"
                onClick={() => window.dispatchEvent(new CustomEvent("netsim:zoom", { detail: -10 }))}
                className="p-1.5 text-secondary hover:text-neon hover:bg-surface-2 rounded transition-colors cursor-pointer"
              >
                <Icon name="zoomOut" size={16} />
              </button>
              <span className="font-mono text-[12px] text-secondary w-11 text-center">
                {zoomPct}%
              </span>
              <button
                type="button"
                title="Perbesar"
                onClick={() => window.dispatchEvent(new CustomEvent("netsim:zoom", { detail: 10 }))}
                className="p-1.5 text-secondary hover:text-neon hover:bg-surface-2 rounded transition-colors cursor-pointer"
              >
                <Icon name="zoomIn" size={16} />
              </button>
              <div className="w-px h-4 bg-border-muted mx-1 sm:mx-2" />
              <button
                type="button"
                title="Urungkan (Ctrl+Z)"
                onClick={() => undo()}
                className="p-1.5 text-secondary hover:text-neon hover:bg-surface-2 rounded transition-colors cursor-pointer"
              >
                <Icon name="undo" size={16} />
              </button>
              <button
                type="button"
                title="Ulangi (Ctrl+Y)"
                onClick={() => redo()}
                className="p-1.5 text-secondary hover:text-neon hover:bg-surface-2 rounded transition-colors cursor-pointer"
              >
                <Icon name="redo" size={16} />
              </button>
            </div>

            <button
              type="button"
              onClick={() => openAi("config")}
              className="flex items-center gap-1.5 bg-surface-2 border border-neon text-neon px-2.5 sm:px-3.5 py-1.5 rounded-lg text-[12px] sm:text-[13px] font-semibold hover:bg-neon hover:text-on-neon transition-colors cursor-pointer shrink-0"
            >
              <Icon name="sparkle" size={15} />
              <span className="hidden sm:inline">Buat Config dengan AI</span>
              <span className="sm:hidden">AI Config</span>
              {guest && <Icon name="lock" size={12} />}
            </button>
          </div>

          {/* Canvas Area */}
          <div
            ref={canvasRef}
            className="flex-1 min-h-0 relative bg-surface-container-lowest"
          >
            <TopologyCanvas />
            <Toolbelt />
          </div>
        </main>

        {/* ---------- Properties/Config panel (kanan, responsif) ---------- */}
        <aside
          className={`${
            mobilePanelOpen ? "flex absolute inset-y-0 right-0 w-[calc(100%-3rem)] max-w-[340px]" : "hidden"
          } lg:flex lg:static lg:w-[340px] shrink-0 bg-surface border-l border-border-muted flex-col z-20 shadow-[-4px_0_15px_rgba(0,0,0,0.25)]`}
        >
          <div className="h-12 border-b border-border-muted flex items-center justify-between px-4 flex-shrink-0">
            <div className="flex items-center gap-1 bg-surface-2 border border-border-muted rounded-lg p-0.5">
              <button
                type="button"
                onClick={() => setRightTab("props")}
                className={`px-3 py-1 rounded-md text-[12.5px] font-semibold cursor-pointer transition-colors ${
                  rightTab === "props"
                    ? "bg-neon text-on-neon"
                    : "text-secondary hover:text-primary"
                }`}
              >
                Properti
              </button>
              <button
                type="button"
                onClick={() => setRightTab("config")}
                className={`px-3 py-1 rounded-md text-[12.5px] font-semibold cursor-pointer transition-colors flex items-center gap-1.5 ${
                  rightTab === "config"
                    ? "bg-neon text-on-neon"
                    : "text-secondary hover:text-primary"
                }`}
              >
                <Icon name="terminal" size={13} />
                Config
              </button>
            </div>
            <button
              type="button"
              onClick={() => openAi("chat")}
              title="Buka Asisten AI"
              className="text-secondary hover:text-neon transition-colors cursor-pointer"
            >
              <span className="relative inline-flex">
                <Icon name="smartToy" size={20} />
                {guest && <Icon name="lock" size={12} className="absolute -bottom-1 -right-1 rounded-sm bg-surface" />}
              </span>
            </button>
          </div>
          {rightTab === "props" ? (
            <PropertyPanel onOpenConfig={() => setRightTab("config")} />
          ) : (
            <ConfigEditor projectId={project.id} localOnly={sandbox} />
          )}
        </aside>
      </div>

      {/* ---------- AI Assistant overlay ---------- */}
      {!sandbox && aiOpen && (
        <AiPanel
          projectId={project.id}
          projectName={project.name}
          initialMode={aiMode}
          initialChatHistory={project.initialChatHistory}
          onClose={() => setAiOpen(false)}
        />
      )}

      {/* ---------- Help modal ---------- */}
      {helpOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          onClick={() => setHelpOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="help-dialog-title"
            className="card-dark w-full max-w-[440px] p-6 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 id="help-dialog-title" className="text-[17px] font-semibold text-primary">
                Panduan Editor NetSim
              </h2>
              <button
                type="button"
                onClick={() => setHelpOpen(false)}
                className="text-secondary hover:text-primary cursor-pointer"
                aria-label="Tutup bantuan"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <ul className="text-[13px] text-secondary space-y-2 leading-relaxed">
              <li>• Seret atau klik perangkat di panel <strong>Pustaka</strong> untuk menambah ke kanvas.</li>
              <li>• Tarik port kanan ke port kiri perangkat lain untuk menyambungkan kabel.</li>
              <li>• <code className="font-mono text-primary">Ctrl+Z</code> / <code className="font-mono text-primary">Ctrl+Y</code> untuk Undo &amp; Redo kanvas.</li>
              <li>• <code className="font-mono text-primary">Del</code> / <code className="font-mono text-primary">Backspace</code> untuk menghapus node/kabel terpilih.</li>
              <li>• <code className="font-mono text-primary">Ctrl+Enter</code> di Config Editor untuk menyimpan script CLI perangkat.</li>
            </ul>
            <button
              type="button"
              onClick={() => setHelpOpen(false)}
              className="btn-accent w-full"
            >
              Mengerti
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
