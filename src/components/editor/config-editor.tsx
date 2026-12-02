"use client";

/* ============================================================
 * ConfigEditor — edit script config per node.
 * Memuat config tersimpan dari store, mempertahankan draf per node,
 * menyesuaikan template dengan interface/IP node, lint, dan simpan.
 * ============================================================ */
import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { useEditorStore, type StoredNodeConfig } from "@/components/editor/editor-store";
import { lintConfig } from "@/lib/linters";
import { templatesForNode } from "@/lib/templates";

const CONFIG_TYPES = new Set(["router", "switch", "server", "firewall"]);

export function ConfigEditor({ projectId, localOnly = false }: { projectId: string; localOnly?: boolean }) {
  const nodes = useEditorStore((s) => s.nodes);
  const selectedNodeId = useEditorStore((s) => s.selectedNodeId);
  const selectNode = useEditorStore((s) => s.selectNode);
  const configsByNode = useEditorStore((s) => s.configsByNode);
  const draftScriptsByNode = useEditorStore((s) => s.draftScriptsByNode);
  const setDraftScript = useEditorStore((s) => s.setDraftScript);
  const commitSavedConfigs = useEditorStore((s) => s.commitSavedConfigs);

  const configurable = useMemo(
    () => nodes.filter((n) => CONFIG_TYPES.has(n.data.type)),
    [nodes]
  );

  const [manualSelectedId, setManualSelectedId] = useState<string | null>(null);
  const activeId =
    selectedNodeId && configurable.some((n) => n.id === selectedNodeId)
      ? selectedNodeId
      : manualSelectedId && configurable.some((n) => n.id === manualSelectedId)
        ? manualSelectedId
        : configurable[0]?.id ?? null;

  const nodeIndex = configurable.findIndex((n) => n.id === activeId);
  const node = nodeIndex >= 0 ? configurable[nodeIndex] : null;
  const activeScript = node
    ? draftScriptsByNode[node.id] ?? configsByNode[node.id]?.script ?? ""
    : "";
  const persistedScript = node ? configsByNode[node.id]?.script ?? "" : "";
  const isDirtyConfig = node !== null && activeScript !== persistedScript;

  const [savedBannerFor, setSavedBannerFor] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    };
  }, []);

  const templates = node ? templatesForNode(node.data.vendor, node.data.type) : [];
  const nodeType = node?.data.type;
  const nodeVendor = node?.data.vendor;
  const lint = useMemo(
    () =>
      nodeType && nodeVendor
        ? lintConfig({ type: nodeType, vendor: nodeVendor }, activeScript)
        : { isValid: true, issues: [], placeholders: [] },
    [nodeType, nodeVendor, activeScript]
  );

  if (configurable.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
        <div className="w-10 h-10 rounded-xl border border-dashed border-border-muted flex items-center justify-center text-dim mb-3">
          <Icon name="terminal" size={20} />
        </div>
        <p className="text-[13px] font-semibold text-secondary">Belum ada perangkat configurable</p>
        <p className="text-[12px] text-dim mt-1 leading-relaxed">
          Tambahkan router, firewall, switch, atau server
          <br />
          untuk mulai menulis konfigurasi CLI.
        </p>
      </div>
    );
  }

  async function persistScript(targetId: string, scriptToSave: string) {
    if (saving) return;
    setSaving(true);
    setError(null);
    setSavedBannerFor(null);
    try {
      const target = nodes.find((n) => n.id === targetId);
      if (!target) return;
      const { type, vendor } = target.data;
      let configs: StoredNodeConfig[] = [{
        nodeId: targetId,
        vendor,
        script: scriptToSave,
        generatedBy: "user",
        isValid: lintConfig({ type, vendor }, scriptToSave).isValid,
      }];
      if (!localOnly) {
        const res = await fetch(`/api/projects/${projectId}/configs`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ nodeId: targetId, script: scriptToSave, generatedBy: "user" }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          configs?: StoredNodeConfig[];
        };
        if (!res.ok) throw new Error(data.error ?? "Gagal menyimpan konfigurasi.");
        if (Array.isArray(data.configs)) configs = data.configs;
      }
      commitSavedConfigs(configs);
      setSavedBannerFor(targetId);
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
      savedTimerRef.current = setTimeout(() => setSavedBannerFor(null), 2500);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function save() {
    if (!node || saving) return;
    const targetId = node.id;
    const scriptToSave = activeScript;

    // Cegah pengosongan config tersimpan secara tidak sengaja
    if (!scriptToSave.trim() && persistedScript.trim()) {
      const confirmed = confirm(
        `Script untuk ${node.data.hostname} kosong. Yakin ingin mengosongkan konfigurasi yang sudah tersimpan?`
      );
      if (!confirmed) return;
    }

    await persistScript(targetId, scriptToSave);
  }

  function clearScript() {
    if (!node) return;
    if (persistedScript.trim()) {
      const confirmed = confirm(
        `Kosongkan dan simpan script kosong untuk ${node.data.hostname}?`
      );
      if (!confirmed) return;
      setDraftScript(node.id, "");
      void persistScript(node.id, "");
    } else {
      setDraftScript(node.id, "");
    }
  }

  function applyTemplate(tplId: string) {
    if (!node) return;
    const tpl = templates.find((t) => t.id === tplId);
    if (!tpl) return;
    const generated = tpl.buildScript(
      {
        hostname: node.data.hostname,
        type: node.data.type,
        interfaces: node.data.interfaces,
      },
      nodeIndex
    );
    setDraftScript(node.id, generated);
    setSavedBannerFor(null);
    setError(null);
  }

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3">
        {/* Pilih node */}
        <div>
          <label htmlFor="config-node-select" className="block label-caps text-secondary mb-1.5">
            Perangkat
          </label>
          <select
            id="config-node-select"
            value={activeId ?? ""}
            onChange={(e) => {
              const nextId = e.target.value || null;
              setManualSelectedId(nextId);
              selectNode(nextId);
              setError(null);
              setSavedBannerFor(null);
            }}
            className="w-full bg-bg border border-border-muted rounded-lg px-3 py-2 text-[13px] text-primary focus:outline-none focus:border-neon cursor-pointer"
          >
            {configurable.map((n) => (
              <option key={n.id} value={n.id}>
                {n.data.hostname} — {n.data.vendor}/{n.data.type}
              </option>
            ))}
          </select>
        </div>

        {/* Template */}
        {templates.length > 0 && (
          <div>
            <span className="block label-caps text-secondary mb-1.5">Template Cepat</span>
            <div className="flex flex-wrap gap-1.5">
              {templates.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => applyTemplate(t.id)}
                  title={t.description}
                  className="px-2.5 py-1 rounded-full bg-surface-2 border border-border-muted text-[11.5px] text-secondary hover:border-neon hover:text-neon transition-colors cursor-pointer"
                >
                  {t.name}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Editor script */}
        <div className="rounded-lg border border-border-muted bg-bg">
          <div className="flex flex-wrap items-center gap-2 border-b border-border-muted px-3 py-2">
            <label htmlFor="config-script-textarea" className="block label-caps text-secondary">
              Script CLI {isDirtyConfig && <span title="Belum disimpan" aria-label="Belum disimpan">•</span>}
            </label>
            <span title={node?.data.hostname} className="max-w-full truncate rounded-full bg-surface-2 px-2 py-0.5 font-mono text-[11px] text-secondary">{node?.data.hostname}</span>
            <span
              className={`text-[10.5px] font-bold px-2 py-0.5 rounded-full border ${
                lint.isValid && lint.placeholders.length === 0
                  ? "text-emerald border-emerald/40 bg-emerald/10"
                  : "text-amber-400 border-amber-500/40 bg-amber-500/10"
              }`}
              title={[...lint.issues, ...lint.placeholders].join("\n")}
            >
              {!lint.isValid
                ? "Perlu Ditinjau"
                : lint.placeholders.length > 0
                  ? "Isi Placeholder"
                  : "Sintaks OK"}
            </span>
          </div>
          <textarea
            id="config-script-textarea"
            value={activeScript}
            onChange={(e) => node && setDraftScript(node.id, e.target.value)}
            onKeyDown={(e) => {
              if (e.ctrlKey && e.key === "Enter") {
                e.preventDefault();
                void save();
              }
            }}
            spellCheck={false}
            placeholder={`# Script ${node?.data.vendor === "mikrotik" ? "RouterOS" : node?.data.vendor === "cisco" ? "Cisco IOS" : "netplan/Linux"}\n# Ctrl+Enter untuk menyimpan`}
            rows={15}
            className="block w-full bg-transparent rounded-b-lg px-3 py-2.5 font-mono text-[12px] text-primary leading-relaxed focus:outline-none focus:border-neon focus:ring-1 focus:ring-neon/50 resize-y placeholder:text-dim"
          />
        </div>

        {lint.placeholders.length > 0 && (
          <div className="text-[11.5px] text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2">
            Ganti placeholder wajib sebelum ekspor: {lint.placeholders.join(", ")}
          </div>
        )}
        {lint.issues.length > 0 && (
          <div className="text-[11.5px] text-amber-400 bg-amber-500/10 border border-amber-500/20 rounded-lg px-3 py-2">
            {lint.issues.join(" · ")}
          </div>
        )}
        {error && (
          <div role="alert" className="text-[12px] text-danger bg-danger/5 border border-danger/20 rounded-lg px-3 py-2">
            {error}
          </div>
        )}
      </div>

      {/* Footer */}
      {savedBannerFor === node?.id && !isDirtyConfig && (
        <div role="status" className="px-4 py-2 text-[12px] text-emerald flex items-center gap-2">
          <Icon name="check" size={14} /> {localOnly ? "Tersimpan di draf lokal Sandbox" : "Tersimpan"}
        </div>
      )}
      <div className="p-4 border-t border-border-muted bg-container flex items-center gap-2">
        {activeScript.trim().length > 0 && (
          <button
            type="button"
            onClick={clearScript}
            disabled={saving}
            title="Kosongkan script perangkat ini"
            className="btn-dark !px-3 !py-2 text-[12px] text-secondary hover:text-danger"
          >
            Kosongkan
          </button>
        )}
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving || !node}
          className="btn-accent flex-1 !py-2 text-[12.5px] whitespace-nowrap"
        >
          <Icon name="save" size={15} />
          {saving ? "Menyimpan..." : "Simpan Config"}
        </button>
      </div>
    </div>
  );
}
