"use client";

/* ============================================================
 * AiPanel — Asisten AI NetSim.
 * 3 mode: Chat AI (riwayat proyek), Buat Topologi (pratinjau → Terapkan),
 * Generate Config (sinkronisasi autosave → pratinjau → merge pilihan).
 * ============================================================ */
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { useEditorStore, type StoredNodeConfig } from "@/components/editor/editor-store";
import { deviceInfo, type DeviceType, type DeviceVendor } from "@/lib/device-catalog";
import {
  edgeStyleForLinkType,
  inferLinkType,
  type FlowEdge,
  type FlowNode,
  type LinkType,
} from "@/lib/topology-types";

type Mode = "chat" | "topology" | "config";

export type ChatMsg = { role: "user" | "assistant"; text: string };

type ConfigResult = {
  nodeId: string;
  vendor: DeviceVendor;
  script: string;
  isValid: boolean;
  issues: string[];
  placeholders?: string[];
  hasExistingConfig?: boolean;
  existingGeneratedBy?: "user" | "ai" | null;
};

const DEFAULT_GREETING: ChatMsg = {
  role: "assistant",
  text: "Halo! Aku asisten NetSim. Tanya apa saja tentang jaringan — VLAN, subnetting, OSPF, perintah Mikrotik/Cisco, atau minta penjelasan config. Aku juga paham konteks topologi proyek ini.",
};

export function AiPanel({
  projectId,
  projectName,
  onClose,
  initialMode = "chat",
  initialChatHistory = [],
}: {
  projectId: string;
  projectName: string;
  onClose: () => void;
  initialMode?: Mode;
  initialChatHistory?: ChatMsg[];
}) {
  const nodes = useEditorStore((s) => s.nodes);
  const [mode, setMode] = useState<Mode>(initialMode);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === "Tab" && dialogRef.current) {
        const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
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
      previousFocus?.focus();
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-panel-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[470px] h-full bg-surface/95 glass-panel border-l border-border-muted sm:rounded-l-xl flex flex-col shadow-2xl focus:outline-none"
      >
        {/* Header */}
        <div className="h-14 border-b border-border-muted flex items-center justify-between px-4 flex-shrink-0 bg-surface-2/50">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-neon shrink-0">
              <Icon name="smartToy" size={20} />
            </span>
            <h2 id="ai-panel-title" className="text-[18px] sm:text-[20px] font-semibold text-primary">
              NetSim AI
            </h2>
            <span className="text-[11px] text-secondary border border-border-muted rounded-full px-2 py-0.5 truncate max-w-[140px]">
              {projectName}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-secondary hover:text-primary transition-colors cursor-pointer p-1"
            title="Tutup (Esc)"
            aria-label="Tutup panel AI"
          >
            <Icon name="close" size={20} />
          </button>
        </div>

        {/* Mode chips */}
        <div className="px-4 py-2.5 border-b border-border-muted flex gap-1.5 flex-shrink-0 overflow-x-auto">
          {(
            [
              { m: "chat", label: "Chat AI", icon: "smartToy" },
              { m: "topology", label: "Buat Topologi", icon: "schema" },
              { m: "config", label: "Buat Config", icon: "terminal" },
            ] as { m: Mode; label: string; icon: string }[]
          ).map((t) => (
            <button
              key={t.m}
              type="button"
              onClick={() => setMode(t.m)}
              className={`px-3 py-1.5 rounded-full text-[12px] font-semibold flex items-center gap-1.5 cursor-pointer transition-colors border whitespace-nowrap ${
                mode === t.m
                  ? "bg-neon text-on-neon border-neon"
                  : "bg-surface-2 border-border-muted text-secondary hover:text-primary hover:border-neon/60"
              }`}
            >
              <Icon name={t.icon} size={14} />
              {t.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0">
          {mode === "chat" && (
            <ChatMode projectId={projectId} initialHistory={initialChatHistory} />
          )}
          {mode === "topology" && <TopologyMode projectId={projectId} onClose={onClose} />}
          {mode === "config" && <ConfigMode projectId={projectId} nodes={nodes} />}
        </div>
      </div>
    </div>
  );
}

/* ================= Chat AI (Mode 3) ================= */
function ChatMode({
  projectId,
  initialHistory,
}: {
  projectId: string;
  initialHistory: ChatMsg[];
}) {
  const [messages, setMessages] = useState<ChatMsg[]>(() =>
    initialHistory.length > 0 ? initialHistory : [DEFAULT_GREETING]
  );
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, loading]);

  async function send() {
    const text = input.trim();
    if (!text || loading) return;
    setInput("");
    setError(null);
    setMessages((m) => [...m, { role: "user", text }]);
    setLoading(true);
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    try {
      const res = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, prompt: text }),
        signal: ctrl.signal,
      });
      const data = (await res.json().catch(() => ({}))) as {
        reply?: string;
        remaining?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? "Gagal menghubungi AI.");
      if (typeof data.remaining === "number") setRemaining(data.remaining);
      setMessages((m) => [...m, { role: "assistant", text: data.reply ?? "" }]);
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      const msg = (e as Error).message;
      setError(msg);
      setMessages((m) => [...m, { role: "assistant", text: `Peringatan: ${msg}` }]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="h-full flex flex-col">
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 flex flex-col gap-4">
        {messages.map((m, i) => (
          <div key={i} className={`flex gap-3 ${m.role === "user" ? "flex-row-reverse" : ""}`}>
            <div
              className={`w-8 h-8 rounded flex items-center justify-center flex-shrink-0 mt-1 ${
                m.role === "user"
                  ? "bg-surface-2 border border-border-muted text-secondary"
                  : "bg-surface-2 border border-neon/30 text-neon"
              }`}
            >
              <Icon name={m.role === "user" ? "person" : "smartToy"} size={16} />
            </div>
            <div
              className={`max-w-[85%] p-3 rounded-lg border text-[13.5px] leading-relaxed ${
                m.role === "user"
                  ? "bg-neon text-on-neon border-neon rounded-tr-none"
                  : "bg-surface-2 border-border-muted border-l-neon/50 rounded-tl-none text-primary"
              }`}
            >
              <Markdown text={m.text} />
            </div>
          </div>
        ))}
        {loading && (
          <div className="flex gap-3">
            <div className="w-8 h-8 rounded bg-surface-2 border border-neon/30 flex items-center justify-center text-neon flex-shrink-0">
              <Icon name="smartToy" size={16} />
            </div>
            <div className="bg-surface-2 border border-border-muted rounded-lg rounded-tl-none p-3 text-[13px] text-secondary flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-neon animate-pulse" />
              NetSim AI sedang berpikir...
            </div>
          </div>
        )}
      </div>

      {error && (
        <div role="alert" className="px-4 pb-1 text-[11px] text-danger">
          {error}
        </div>
      )}

      <div className="p-4 border-t border-border-muted bg-surface/80 flex-shrink-0">
        {remaining !== null && (
          <p className="text-[11px] text-dim mb-2">
            Sisa kuota AI hari ini: {remaining} permintaan
          </p>
        )}
        <div className="relative">
          <label htmlFor="ai-chat-input" className="sr-only">
            Pertanyaan untuk Asisten AI
          </label>
          <textarea
            id="ai-chat-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
            placeholder="Tanya konsep jaringan... (Enter untuk kirim)"
            rows={2}
            className="w-full bg-bg border border-border-muted rounded-lg pl-3 pr-12 py-2 text-[14px] text-primary focus:outline-none focus:border-neon focus:ring-1 focus:ring-neon/50 resize-none placeholder:text-dim"
          />
          <button
            type="button"
            onClick={() => void send()}
            disabled={!input.trim() || loading}
            className="absolute right-2 bottom-2 w-8 h-8 rounded bg-neon text-on-neon flex items-center justify-center hover:bg-neon-2 transition-colors disabled:opacity-50 cursor-pointer"
            title="Kirim"
            aria-label="Kirim pesan"
          >
            <Icon name="send" size={18} />
          </button>
        </div>
      </div>
    </div>
  );
}

/* ================= Buat Topologi (Mode 1) ================= */
function TopologyMode({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const applyTopology = useEditorStore((s) => s.applyTopology);
  const currentNodeCount = useEditorStore((s) => s.nodes.length);
  const [prompt, setPrompt] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{
    nodes: FlowNode[];
    edges: FlowEdge[];
    sourceProjectId: string;
  } | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [applied, setApplied] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  async function generate() {
    const text = prompt.trim();
    if (!text || loading) return;
    setLoading(true);
    setError(null);
    setPreview(null);
    setApplied(false);
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    try {
      const res = await fetch("/api/ai/generate-topology", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: text }),
        signal: ctrl.signal,
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        remaining?: number;
        nodes?: Record<string, unknown>[];
        edges?: Record<string, unknown>[];
      };
      if (!res.ok) throw new Error(data.error ?? "Gagal generate topologi.");
      if (typeof data.remaining === "number") setRemaining(data.remaining);
      if (data.error || !Array.isArray(data.nodes) || data.nodes.length === 0) {
        setError(data.error ?? "AI tidak menghasilkan topologi. Coba deskripsi lebih jelas.");
        return;
      }

      const nodes: FlowNode[] = data.nodes.map((n) => {
        const type = String(n.type) as DeviceType;
        const vendor = String(n.vendor) as DeviceVendor;
        const props = n.properties as {
          hostname: string;
          interfaces: { name: string; ip: string; vlan?: number | null; description?: string }[];
        };
        return {
          id: String(n.id),
          type: "device",
          position: n.position as { x: number; y: number },
          data: {
            type,
            vendor,
            hostname: props.hostname,
            model: deviceInfo(type)?.model ?? "",
            interfaces: props.interfaces ?? [],
          },
        };
      });

      const edges: FlowEdge[] = (data.edges ?? []).map((e) => {
        const sIf = e.sourceInterface ? String(e.sourceInterface) : undefined;
        const tIf = e.targetInterface ? String(e.targetInterface) : undefined;
        const linkType = inferLinkType(
          sIf,
          tIf,
          e.linkType as LinkType | undefined
        );
        return {
          id: String(e.id),
          source: String(e.source),
          target: String(e.target),
          sourceHandle: sIf ? `source-${sIf}` : undefined,
          targetHandle: tIf ? `target-${tIf}` : undefined,
          label: linkType === "wireless" ? "WLAN" : linkType === "fiber" ? "FIBER" : "",
          style: edgeStyleForLinkType(linkType),
          data: { linkType, sourceInterface: sIf, targetInterface: tIf },
        };
      });

      setPreview({ nodes, edges, sourceProjectId: projectId });
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  function applyPreview() {
    if (!preview) return;
    if (useEditorStore.getState().projectId !== preview.sourceProjectId) {
      setError("Proyek aktif telah berubah. Rancangan ini tidak diterapkan ke proyek baru.");
      return;
    }
    applyTopology(preview.nodes, preview.edges);
    setApplied(true);
    onClose();
  }

  return (
    <div className="h-full flex flex-col">
      <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3">
        <div className="bg-surface-2 border border-border-muted rounded-lg p-3 text-[12.5px] text-secondary leading-relaxed">
          Jelaskan kebutuhan jaringanmu dalam bahasa alami. Contoh:{" "}
          <span className="text-primary font-mono text-[12px]">
            &ldquo;kantor kecil: 1 router Mikrotik gateway, 2 switch Cisco VLAN HR &amp; IT, masing-masing 2 PC, 1 server Linux DHCP&rdquo;
          </span>
        </div>

        <label htmlFor="ai-topo-prompt" className="sr-only">
          Deskripsi topologi jaringan
        </label>
        <textarea
          id="ai-topo-prompt"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Deskripsikan topologi yang kamu butuhkan..."
          rows={4}
          className="w-full bg-bg border border-border-muted rounded-lg px-3 py-2.5 text-[14px] text-primary focus:outline-none focus:border-neon focus:ring-1 focus:ring-neon/50 resize-none placeholder:text-dim"
        />
        <button
          type="button"
          onClick={() => void generate()}
          disabled={!prompt.trim() || loading}
          className="btn-accent w-full"
        >
          {loading ? "AI sedang mendesain..." : "Buat Pratinjau Topologi"}
          {loading && <span className="w-2 h-2 rounded-full bg-on-neon animate-pulse" />}
        </button>

        {remaining !== null && (
          <p className="text-[11px] text-dim text-center">
            Sisa kuota AI hari ini: {remaining} permintaan
          </p>
        )}

        {error && (
          <div role="alert" className="text-[12.5px] text-danger bg-danger/5 border border-danger/20 rounded-lg px-3 py-2.5">
            {error}
          </div>
        )}

        {preview && !applied && (
          <div className="card-dark p-4 space-y-3 border-neon/40">
            <div className="flex items-center justify-between">
              <h3 className="text-[14px] font-semibold text-primary">Pratinjau Topologi AI</h3>
              <span className="text-[11px] font-mono text-neon">
                {preview.nodes.length} node · {preview.edges.length} kabel
              </span>
            </div>

            {currentNodeCount > 0 && (
              <p className="text-[11.5px] text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded px-2.5 py-1.5">
                Menerapkan rancangan ini akan mengganti {currentNodeCount} perangkat di kanvas (bisa di-undo dengan Ctrl+Z).
              </p>
            )}

            <ul className="space-y-1.5 max-h-48 overflow-y-auto text-[12px]">
              {preview.nodes.map((n) => (
                <li
                  key={n.id}
                  className="flex items-center justify-between gap-2 bg-surface-2 px-2.5 py-1.5 rounded border border-border-muted"
                >
                  <span className="font-mono font-semibold text-primary truncate">
                    {n.data.hostname}
                  </span>
                  <span className="text-[11px] text-secondary shrink-0">
                    {n.data.vendor}/{n.data.type} ({n.data.interfaces.length} port)
                  </span>
                </li>
              ))}
            </ul>

            <div className="flex gap-2">
              <button type="button" onClick={applyPreview} className="btn-accent flex-1">
                Terapkan ke Kanvas
              </button>
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="btn-dark"
              >
                Buang
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* ================= Generate Config (Mode 2) ================= */
function ConfigMode({
  projectId,
  nodes,
}: {
  projectId: string;
  nodes: FlowNode[];
}) {
  const commitSavedConfigs = useEditorStore((s) => s.commitSavedConfigs);
  const [configs, setConfigs] = useState<ConfigResult[] | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [applySuccess, setApplySuccess] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const hostnameOf = (id: string) => nodes.find((n) => n.id === id)?.data.hostname ?? id;

  async function generate() {
    if (loading || applying) return;
    setLoading(true);
    setError(null);
    setApplySuccess(null);
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    try {
      // Pastikan edit topologi di kanvas sudah tersimpan sebelum server membaca proyek
      const store = useEditorStore.getState();
      if (store.projectId === projectId && (store.saveState === "dirty" || store.saveState === "saving")) {
        const savedOk = await store.save();
        if (!savedOk) {
          throw new Error("Simpan topologi terlebih dahulu sebelum membuat konfigurasi AI.");
        }
      }

      const res = await fetch("/api/ai/generate-config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, apply: false }),
        signal: ctrl.signal,
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        remaining?: number;
        configs?: ConfigResult[];
      };
      if (!res.ok) throw new Error(data.error ?? "Gagal generate config.");

      const list = data.configs ?? [];
      setConfigs(list);
      // Secara default pilih hanya perangkat yang valid dan belum punya config manual
      const defaultSelected = new Set(
        list
          .filter((c) => c.script.trim().length > 0 && c.existingGeneratedBy !== "user")
          .map((c) => c.nodeId)
      );
      setSelectedIds(defaultSelected.size > 0 ? defaultSelected : new Set(list.map((c) => c.nodeId)));
      setRemaining(data.remaining ?? null);
      if (list.length > 0) setExpanded(list[0].nodeId);
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function applySelected() {
    if (!configs || applying || selectedIds.size === 0) return;
    const toApply = configs.filter((c) => selectedIds.has(c.nodeId));
    if (toApply.length === 0) return;

    setApplying(true);
    setError(null);
    setApplySuccess(null);
    try {
      const res = await fetch(`/api/projects/${projectId}/configs`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          configs: toApply.map((c) => ({
            nodeId: c.nodeId,
            script: c.script,
            generatedBy: "ai" as const,
          })),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        configs?: StoredNodeConfig[];
      };
      if (!res.ok) throw new Error(data.error ?? "Gagal menerapkan konfigurasi.");
      if (Array.isArray(data.configs)) {
        commitSavedConfigs(data.configs);
      }
      setApplySuccess(`${toApply.length} konfigurasi berhasil disimpan ke proyek.`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setApplying(false);
    }
  }

  function toggleSelected(nodeId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  }

  async function copyScript(nodeId: string, script: string) {
    try {
      await navigator.clipboard.writeText(script);
      setCopied(nodeId);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(null), 1500);
    } catch {
      /* clipboard tidak tersedia */
    }
  }

  return (
    <div className="h-full flex flex-col">
      <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3">
        <div className="bg-surface-2 border border-border-muted rounded-lg p-3 text-[12.5px] text-secondary leading-relaxed">
          Buat pratinjau script CLI (RouterOS / Cisco IOS / Netplan) untuk{" "}
          <span className="text-primary font-semibold">{nodes.length} perangkat</span> di
          topologi ini, lalu pilih perangkat mana yang ingin diterapkan.
        </div>

        <button
          type="button"
          onClick={() => void generate()}
          disabled={loading || applying || nodes.length === 0}
          className="btn-accent w-full"
        >
          <Icon name="sparkle" size={15} />
          {loading ? "AI sedang menulis config..." : "Buat Pratinjau Config"}
        </button>

        {remaining !== null && (
          <p className="text-[11px] text-dim text-center">
            Sisa kuota AI hari ini: {remaining} permintaan
          </p>
        )}

        {error && (
          <div role="alert" className="text-[12.5px] text-danger bg-danger/5 border border-danger/20 rounded-lg px-3 py-2.5">
            {error}
          </div>
        )}

        {applySuccess && (
          <div className="text-[12.5px] text-emerald bg-emerald/10 border border-emerald/30 rounded-lg px-3 py-2.5">
            {applySuccess}
          </div>
        )}

        {configs && configs.length > 0 && (
          <button
            type="button"
            onClick={() => void applySelected()}
            disabled={applying || selectedIds.size === 0}
            className="btn-dark w-full border-neon/50 text-neon"
          >
            {applying
              ? "Menerapkan..."
              : `Terapkan Config Terpilih (${selectedIds.size}/${configs.length})`}
          </button>
        )}

        {configs && configs.length === 0 && !error && (
          <div className="text-[12.5px] text-secondary text-center py-4">
            Tidak ada config yang dihasilkan.
          </div>
        )}

        {configs?.map((c) => (
          <div
            key={c.nodeId}
            className={`border rounded-lg overflow-hidden ${
              c.isValid ? "border-border-muted" : "border-amber-500/40"
            }`}
          >
            <div className="w-full px-3 py-2.5 bg-surface-2 flex items-center gap-2.5">
              <input
                type="checkbox"
                checked={selectedIds.has(c.nodeId)}
                onChange={() => toggleSelected(c.nodeId)}
                aria-label={`Pilih config ${hostnameOf(c.nodeId)}`}
                className="w-4 h-4 accent-[#c3f400] cursor-pointer shrink-0"
              />
              <button
                type="button"
                onClick={() => setExpanded(expanded === c.nodeId ? null : c.nodeId)}
                className="flex-1 flex items-center gap-2 cursor-pointer text-left min-w-0"
              >
                <Icon name="terminal" size={15} className="text-neon flex-shrink-0" />
                <span className="font-mono text-[12.5px] font-bold text-primary flex-1 truncate">
                  {hostnameOf(c.nodeId)}
                </span>
                {c.existingGeneratedBy === "user" && (
                  <span className="text-[10px] text-amber-300 border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 rounded shrink-0">
                    Ada script manual
                  </span>
                )}
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full border flex-shrink-0 ${
                    c.isValid
                      ? "text-emerald border-emerald/40 bg-emerald/10"
                      : "text-amber-400 border-amber-500/40 bg-amber-500/10"
                  }`}
                >
                  {c.isValid ? "Lint OK" : "Perlu Ditinjau"}
                </span>
                <Icon
                  name={expanded === c.nodeId ? "expandL" : "chevR"}
                  size={15}
                  className="text-dim shrink-0"
                />
              </button>
            </div>
            {expanded === c.nodeId && (
              <div className="border-t border-border-muted bg-surface-2">
                {c.issues.length > 0 && (
                  <div className="px-3 py-2 bg-amber-500/10 border-b border-amber-500/20 text-[11px] text-amber-400">
                    {c.issues.join(" · ")}
                  </div>
                )}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => void copyScript(c.nodeId, c.script)}
                    className="absolute right-2 top-2 w-7 h-7 rounded bg-surface-2 border border-border-muted text-secondary hover:text-neon hover:border-neon transition-colors flex items-center justify-center cursor-pointer"
                    title="Salin script"
                    aria-label="Salin script"
                  >
                    <Icon name={copied === c.nodeId ? "check" : "copy"} size={14} />
                  </button>
                  <pre className="p-3 pr-10 overflow-x-auto font-mono text-[11.5px] leading-relaxed text-primary whitespace-pre">
                    {c.script || "(tidak ada script untuk perangkat ini)"}
                  </pre>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/* ================= Markdown mini renderer ================= */
function Markdown({ text }: { text: string }) {
  const blocks = text.split(/(```[\s\S]*?```)/g);
  return (
    <div className="space-y-1.5">
      {blocks.map((block, i) => {
        if (block.startsWith("```")) {
          const code = block.replace(/^```\w*\n?/, "").replace(/\n?```$/, "");
          return (
            <pre
              key={i}
              className="bg-bg border border-border-muted rounded-md p-2.5 overflow-x-auto font-mono text-[11.5px] text-primary leading-relaxed"
            >
              {code}
            </pre>
          );
        }
        return <InlineMd key={i} text={block} />;
      })}
    </div>
  );
}

function InlineMd({ text }: { text: string }) {
  const lines = text.split("\n");
  return (
    <>
      {lines.map((line, i) => {
        const t = line.trim();
        if (t.startsWith("### ")) {
          return (
            <p key={i} className="font-bold text-[14px] mt-1">
              <InlineSpans text={t.slice(4)} />
            </p>
          );
        }
        if (t.startsWith("## ")) {
          return (
            <p key={i} className="font-bold text-[14.5px] mt-1">
              <InlineSpans text={t.slice(3)} />
            </p>
          );
        }
        if (t.startsWith("# ")) {
          return (
            <p key={i} className="font-bold text-[15px] mt-1">
              <InlineSpans text={t.slice(2)} />
            </p>
          );
        }
        if (t.startsWith("- ") || t.startsWith("* ")) {
          return (
            <p key={i} className="flex gap-2">
              <span className="text-neon">•</span>
              <span>
                <InlineSpans text={t.slice(2)} />
              </span>
            </p>
          );
        }
        if (/^\d+\.\s/.test(t)) {
          return (
            <p key={i} className="flex gap-2">
              <span className="text-neon">{t.match(/^\d+/)?.[0]}.</span>
              <span>
                <InlineSpans text={t.replace(/^\d+\.\s/, "")} />
              </span>
            </p>
          );
        }
        return (
          <p key={i}>
            <InlineSpans text={line} />
          </p>
        );
      })}
    </>
  );
}

function InlineSpans({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g);
  return (
    <>
      {parts.map((p, i) => {
        if (p.startsWith("**") && p.endsWith("**")) {
          return (
            <strong key={i} className="font-semibold">
              {p.slice(2, -2)}
            </strong>
          );
        }
        if (p.startsWith("`") && p.endsWith("`")) {
          return (
            <code key={i} className="bg-bg border border-border-muted rounded px-1 py-px font-mono text-[11.5px]">
              {p.slice(1, -1)}
            </code>
          );
        }
        if (p.startsWith("*") && p.endsWith("*") && p.length > 2) {
          return (
            <em key={i} className="italic text-primary/95">
              {p.slice(1, -1)}
            </em>
          );
        }
        return <span key={i}>{p}</span>;
      })}
    </>
  );
}
