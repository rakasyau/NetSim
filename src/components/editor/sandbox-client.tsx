"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { AuthGateModal, type AuthGateReason } from "./auth-gate-modal";
import { EditorClient } from "./editor-client";
import { useEditorStore } from "./editor-store";
import { toStored } from "@/lib/topology-types";
import {
  clearSandboxDraft, loadSandboxDraft, resetSandboxDraft, saveSandboxDraft,
  SANDBOX_STORAGE_KEY, type SandboxConfigItem, type SandboxDraft,
} from "@/lib/sandbox-storage";

type Action = "save" | "ai";
type PromotionTarget = { id: string; revision: number };
const PROMOTION_KEY = "netsim:sandbox:promotion";

function readTarget(): PromotionTarget | null {
  try {
    const target = JSON.parse(sessionStorage.getItem(PROMOTION_KEY) ?? "null");
    return typeof target?.id === "string" && /^[a-f\d]{24}$/i.test(target.id) && Number.isSafeInteger(target.revision) && target.revision >= 0
      ? { id: target.id, revision: target.revision } : null;
  } catch {
    return null;
  }
}

function rememberTarget(target: PromotionTarget | null) {
  try {
    if (target) sessionStorage.setItem(PROMOTION_KEY, JSON.stringify(target));
    else sessionStorage.removeItem(PROMOTION_KEY);
  } catch {
    // Referensi di memori tetap tersedia untuk mencoba lagi dalam halaman yang sama.
  }
}
type LocalConfig = SandboxConfigItem & { draftScript?: string };
type LocalDraft = Omit<SandboxDraft, "configs"> & { configs: LocalConfig[] };

function readEditorDraft(name: string): LocalDraft {
  const state = useEditorStore.getState();
  const configs: LocalConfig[] = [];
  for (const node of state.nodes) {
    const saved = state.configsByNode[node.id];
    const script = state.draftScriptsByNode[node.id];
    if (!saved && script === undefined) continue;
    const config = saved ?? {
      nodeId: node.id, script: "", vendor: node.data.vendor, generatedBy: "user", isValid: null,
    };
    configs.push(script !== undefined && script !== config.script ? { ...config, draftScript: script } : config);
  }
  return { name, topology: toStored(state.nodes, state.edges), configs, updatedAt: new Date().toISOString() };
}

function editorProject(draft: LocalDraft) {
  const draftScripts: Record<string, string> = {};
  const configs = draft.configs.map((config: LocalConfig) => {
    const { draftScript, ...saved } = config;
    if (typeof draftScript === "string") draftScripts[config.nodeId] = draftScript;
    return saved;
  });
  return { key: draft.updatedAt, id: "sandbox", name: draft.name, topology: draft.topology, configs, draftScripts };
}

async function writeProject(url: string, method: "POST" | "PUT", body: unknown) {
  const response = await fetch(url, {
    method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({})) as {
    error?: string; project?: { id?: string; topologyRevision?: number };
  };
  if (!response.ok) {
    throw Object.assign(new Error(data.error ?? `Penyimpanan gagal (HTTP ${response.status}).`), {
      unavailableTarget: !url.endsWith("/configs") && (response.status === 404 || response.status === 409),
    });
  }
  return data.project;
}

const subscribeToHydration = () => () => {};
export function SandboxClient({ isAuthenticated }: { isAuthenticated: boolean }) {
  const hydrated = useSyncExternalStore(subscribeToHydration, () => true, () => false);
  if (!hydrated) return <main role="status" className="grid h-dvh place-items-center text-secondary">Memuat Sandbox...</main>;
  return <SandboxWorkspace isAuthenticated={isAuthenticated} />;
}

function SandboxWorkspace({ isAuthenticated }: { isAuthenticated: boolean }) {
  const router = useRouter();
  const [project, setProject] = useState(() => editorProject(loadSandboxDraft()));
  const [reason, setReason] = useState<AuthGateReason | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [storageFailed, setStorageFailed] = useState(false);
  const localWriteOk = useRef(false);
  const target = useRef<PromotionTarget | null>(null);
  const action = useRef<Action>("save");
  const started = useRef(false);
  const promoted = useRef(false);
  const mounted = useRef(false);
  const autoHandled = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    const state = useEditorStore.getState();
    if (!state.localOnly || promoted.current) return;
    const draft = readEditorDraft(project.name);
    saveSandboxDraft(draft);
    // Helper penyimpanan mengabaikan error kuota dan privasi browser.
    try {
      const stored = JSON.parse(localStorage.getItem(SANDBOX_STORAGE_KEY) ?? "null");
      if (stored?.updatedAt !== draft.updatedAt) throw new Error();
      localWriteOk.current = true;
      if (mounted.current) setStorageFailed(false);
      void state.save();
    } catch {
      localWriteOk.current = false;
      if (mounted.current) setStorageFailed(true);
    }
    return draft;
  }, [project]);

  useEffect(() => {
    timer.current = setTimeout(flush, 250);
    const unsub = useEditorStore.subscribe((s, prev) => {
      if (!s.localOnly || promoted.current) return;
      if (s.nodes === prev.nodes && s.edges === prev.edges &&
          s.configsByNode === prev.configsByNode && s.draftScriptsByNode === prev.draftScriptsByNode) return;
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, 250);
    });
    function flushPending() { if (timer.current !== undefined) flush(); }
    window.addEventListener("pagehide", flushPending);
    function onHidden() { if (document.visibilityState === "hidden") flushPending(); }
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      unsub();
      window.removeEventListener("pagehide", flushPending);
      document.removeEventListener("visibilitychange", onHidden);
      flushPending();
    };
  }, [project, flush]);

  const promote = useCallback(async (nextAction: Action) => {
    if (!isAuthenticated || started.current) return;
    const draft = flush();
    if (!draft) return;
    started.current = true;
    action.current = nextAction;
    setSaving(true);
    setError(null);
    try {
      target.current ??= readTarget();
      if (!target.current) {
        const created = await writeProject("/api/projects", "POST", {
          name: draft.name || "Topologi Sandbox", description: "Dibuat dari Mode Sandbox NetSim",
        });
        if (!created?.id) throw new Error("Server belum mengembalikan ID proyek.");
        target.current = { id: created.id, revision: 0 };
        rememberTarget(target.current);
      }
      const cloud = target.current;
      const path = `/api/projects/${encodeURIComponent(cloud.id)}`;
      const updated = await writeProject(path, "PUT", {
        topology: draft.topology, expectedRevision: cloud.revision,
      });
      cloud.revision = updated?.topologyRevision ?? cloud.revision + 1;
      rememberTarget(cloud);
      if (draft.configs.length) {
        const configs = draft.configs.map(({ nodeId, script, generatedBy, draftScript }: LocalConfig) =>
          ({ nodeId, script: draftScript ?? script, generatedBy: draftScript === undefined ? generatedBy : "user" }));
        await writeProject(`${path}/configs`, "PUT", { configs });
      }
      if (!mounted.current) return;
      promoted.current = true;
      clearTimeout(timer.current);
      clearSandboxDraft();
      rememberTarget(null);
      router.replace(`/editor/${cloud.id}${nextAction === "ai" ? "?openAi=1" : ""}`);
    } catch (cause) {
      if (cause instanceof Error && "unavailableTarget" in cause && cause.unavailableTarget) {
        target.current = null;
        rememberTarget(null);
      }
      started.current = false;
      if (!mounted.current) return;
      setSaving(false);
      setError(cause instanceof Error ? cause.message : "Proyek belum berhasil disimpan.");
    }
  }, [flush, isAuthenticated, router]);

  useEffect(() => {
    if (!isAuthenticated || autoHandled.current) return;
    const requested = new URLSearchParams(window.location.search).get("action");
    if (requested !== "save" && requested !== "ai") return;
    const timerId = setTimeout(() => {
      autoHandled.current = true;
      void promote(requested);
    }, 0);
    return () => clearTimeout(timerId);
  }, [project, isAuthenticated, promote]);

  function reset() {
    if (!window.confirm("Reset demo dan ganti draf lokal dengan topologi awal?")) return;
    clearTimeout(timer.current);
    timer.current = undefined;
    target.current = null;
    rememberTarget(null);
    setError(null);
    setProject(editorProject(resetSandboxDraft()));
  }

  return (
    <div onClickCapture={(event) => {
      if (!(event.target instanceof Element) || !event.target.closest('a[href^="/login"], a[href^="/register"]')) return;
      flush();
      if (!localWriteOk.current && !window.confirm("Draf gagal disimpan di browser ini. Tetap lanjut ke halaman akun?")) {
        event.preventDefault();
        event.stopPropagation();
        setReason(null);
      }
    }}>
      <div inert={saving}>
        {storageFailed && <div role="alert" className="bg-surface px-4 py-2 text-amber">Browser gagal menyimpan draf lokal. Aktifkan penyimpanan browser agar draf dapat dibawa saat masuk, atau ekspor topologi sebagai JSON.</div>}
        {error && (
          <div role="alert" className="flex flex-wrap items-center gap-3 bg-surface px-4 py-2 text-amber">
            <span>{error} Draf tetap dapat diedit.</span>
            <button type="button" className="underline" onClick={() => void promote(action.current)}>Coba lagi</button>
            <button type="button" className="text-secondary" onClick={() => setError(null)}>Tutup</button>
          </div>
        )}
        <EditorClient key={project.key} project={project} mode="sandbox" isAuthenticated={isAuthenticated}
          savingToCloud={saving} localDraftUnavailable={storageFailed} onPromoteToProject={() => promote("save")} onResetSandbox={reset}
          onRequireAuth={(why) => {
            if (isAuthenticated) void promote(why === "ai" ? "ai" : "save");
            else { flush(); setReason(why); }
          }}
        />
      </div>
      <AuthGateModal open={reason !== null} reason={reason ?? "save"} onClose={() => setReason(null)} />
      {saving && <div role="status" className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4">
        <p className="card-dark px-6 py-4 text-sm">Menyimpan topologi Sandbox ke akunmu...</p>
      </div>}
    </div>
  );
}
