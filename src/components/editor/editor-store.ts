"use client";

/* ---------------------------------------------------------
 * Editor store (zustand) — state nodes/edges/selected +
 * undo-redo stack + antrean auto-save berversi ke /api/projects/[id]
 * + penyimpanan state draf & config per node.
 * ------------------------------------------------------- */
import { create } from "zustand";
import { applyNodeChanges, applyEdgeChanges, type NodeChange, type EdgeChange } from "@xyflow/react";
import {
  edgeStyleForLinkType,
  getEdgeSourceInterface,
  getEdgeTargetInterface,
  toStored,
  type FlowEdge,
  type FlowNode,
  type LinkType,
} from "@/lib/topology-types";

export type SaveState = "idle" | "dirty" | "saving" | "saved" | "error";

export type StoredNodeConfig = {
  nodeId: string;
  vendor: "mikrotik" | "cisco" | "linux" | "generic";
  script: string;
  generatedBy: "user" | "ai";
  isValid: boolean | null;
};

type Snapshot = { nodes: FlowNode[]; edges: FlowEdge[] };

function cloneSnapshot(nodes: FlowNode[], edges: FlowEdge[]): Snapshot {
  return {
    nodes: nodes.map((n) => ({
      ...n,
      position: { ...n.position },
      data: {
        ...n.data,
        interfaces: n.data.interfaces.map((i) => ({ ...i })),
      },
    })),
    edges: edges.map((e) => ({
      ...e,
      data: e.data ? { ...e.data } : undefined,
      style: e.style ? { ...e.style } : undefined,
    })),
  };
}

function snapshotsEqual(a: Snapshot, b: Snapshot): boolean {
  return (
    JSON.stringify(toStored(a.nodes, a.edges)) ===
    JSON.stringify(toStored(b.nodes, b.edges))
  );
}

let activeSavePromise: Promise<boolean> | null = null;

type EditorStore = {
  projectId: string | null;
  localOnly: boolean;
  nodes: FlowNode[];
  edges: FlowEdge[];
  selectedNodeId: string | null;
  interactionMode: "select" | "pan";
  saveState: SaveState;
  localRevision: number;
  ackedRevision: number;
  serverRevision: number;
  topologyApplyVersion: number;
  conflictDetected: boolean;
  configsByNode: Record<string, StoredNodeConfig>;
  draftScriptsByNode: Record<string, string>;
  history: Snapshot[];
  future: Snapshot[];
  dragStartSnapshot: Snapshot | null;
  lastCoalesceKey: string | null;
  lastCoalesceAt: number;
  error: string | null;

  init: (
    projectId: string,
    nodes: FlowNode[],
    edges: FlowEdge[],
    opts?: { serverRevision?: number; configs?: StoredNodeConfig[]; localOnly?: boolean }
  ) => void;
  setInteractionMode: (mode: "select" | "pan") => void;
  onNodesChange: (changes: NodeChange<FlowNode>[]) => void;
  onEdgesChange: (changes: EdgeChange<FlowEdge>[]) => void;
  addNode: (node: FlowNode) => void;
  addEdge: (edge: FlowEdge) => void;
  applyTopology: (nodes: FlowNode[], edges: FlowEdge[]) => void;
  removeSelected: () => void;
  updateNodeData: (nodeId: string, patch: Partial<FlowNode["data"]>) => void;
  renameNodeInterface: (nodeId: string, index: number, newName: string) => void;
  removeNodeInterface: (nodeId: string, index: number) => void;
  setEdgeLinkType: (edgeId: string, linkType: LinkType) => void;
  selectNode: (nodeId: string | null) => void;
  setDraftScript: (nodeId: string, script: string) => void;
  commitSavedConfigs: (configs: StoredNodeConfig[]) => void;
  markDirty: () => void;
  setSaveState: (s: SaveState, error?: string) => void;
  pushHistory: (snapshot?: Snapshot) => void;
  undo: () => void;
  redo: () => void;
  save: (opts?: { forceOverwrite?: boolean }) => Promise<boolean>;
};

export const useEditorStore = create<EditorStore>((set, get) => ({
  projectId: null,
  localOnly: false,
  nodes: [],
  edges: [],
  selectedNodeId: null,
  interactionMode: "select",
  saveState: "idle",
  localRevision: 0,
  ackedRevision: 0,
  serverRevision: 0,
  topologyApplyVersion: 0,
  conflictDetected: false,
  configsByNode: {},
  draftScriptsByNode: {},
  history: [],
  future: [],
  dragStartSnapshot: null,
  lastCoalesceKey: null,
  lastCoalesceAt: 0,
  error: null,

  init: (projectId, nodes, edges, opts) => {
    const configsByNode: Record<string, StoredNodeConfig> = {};
    const draftScriptsByNode: Record<string, string> = {};
    for (const cfg of opts?.configs ?? []) {
      configsByNode[cfg.nodeId] = cfg;
      draftScriptsByNode[cfg.nodeId] = cfg.script;
    }
    set({
      projectId,
      localOnly: opts?.localOnly ?? false,
      nodes,
      edges,
      selectedNodeId: null,
      saveState: "idle",
      localRevision: 0,
      ackedRevision: 0,
      serverRevision: opts?.serverRevision ?? 0,
      topologyApplyVersion: 0,
      conflictDetected: false,
      configsByNode,
      draftScriptsByNode,
      history: [],
      future: [],
      dragStartSnapshot: null,
      lastCoalesceKey: null,
      lastCoalesceAt: 0,
      error: null,
    });
  },

  setInteractionMode: (interactionMode) => set({ interactionMode }),

  onNodesChange: (changes) => {
    const prevState = get();
    const hasDragStart = changes.some((c) => c.type === "position" && c.dragging === true);
    const hasDragEnd = changes.some((c) => c.type === "position" && c.dragging === false);
    const removeChanges = changes.filter((c) => c.type === "remove");

    let dragStart = prevState.dragStartSnapshot;
    if (hasDragStart && !dragStart) {
      dragStart = cloneSnapshot(prevState.nodes, prevState.edges);
    }

    const beforeRemove =
      removeChanges.length > 0 ? cloneSnapshot(prevState.nodes, prevState.edges) : null;

    const nextNodes = applyNodeChanges(changes, prevState.nodes);
    let nextEdges = prevState.edges;
    let nextSelected = prevState.selectedNodeId;

    const selectTrue = changes.find((c) => c.type === "select" && c.selected === true);
    if (selectTrue && "id" in selectTrue) {
      nextSelected = selectTrue.id;
    }

    if (removeChanges.length > 0 && beforeRemove) {
      const removedIds = new Set(removeChanges.map((c) => c.id));
      nextEdges = prevState.edges.filter(
        (e) => !removedIds.has(e.source) && !removedIds.has(e.target)
      );
      if (nextSelected && removedIds.has(nextSelected)) {
        nextSelected = null;
      }
      set({
        nodes: nextNodes,
        edges: nextEdges,
        selectedNodeId: nextSelected,
        history: [...prevState.history.slice(-49), beforeRemove],
        future: [],
        dragStartSnapshot: null,
        lastCoalesceKey: null,
        localRevision: prevState.localRevision + 1,
        saveState: "dirty",
      });
      return;
    }

    if (hasDragEnd) {
      if (dragStart && !snapshotsEqual(dragStart, { nodes: nextNodes, edges: nextEdges })) {
        set({
          nodes: nextNodes,
          selectedNodeId: nextSelected,
          history: [...prevState.history.slice(-49), dragStart],
          future: [],
          dragStartSnapshot: null,
          lastCoalesceKey: null,
          localRevision: prevState.localRevision + 1,
          saveState: "dirty",
        });
      } else {
        set({
          nodes: nextNodes,
          selectedNodeId: nextSelected,
          dragStartSnapshot: null,
        });
      }
      return;
    }

    set({
      nodes: nextNodes,
      selectedNodeId: nextSelected,
      dragStartSnapshot: dragStart,
    });
  },

  onEdgesChange: (changes) => {
    const prevState = get();
    const hasRemove = changes.some((c) => c.type === "remove");
    const before = hasRemove ? cloneSnapshot(prevState.nodes, prevState.edges) : null;
    const nextEdges = applyEdgeChanges(changes, prevState.edges);

    if (hasRemove && before) {
      set({
        edges: nextEdges,
        history: [...prevState.history.slice(-49), before],
        future: [],
        lastCoalesceKey: null,
        localRevision: prevState.localRevision + 1,
        saveState: "dirty",
      });
      return;
    }

    set({ edges: nextEdges });
  },

  addNode: (node) => {
    const s = get();
    const before = cloneSnapshot(s.nodes, s.edges);
    set({
      history: [...s.history.slice(-49), before],
      future: [],
      lastCoalesceKey: null,
      nodes: [...s.nodes, node],
      selectedNodeId: node.id,
      localRevision: s.localRevision + 1,
      saveState: "dirty",
    });
  },

  addEdge: (edge) => {
    const s = get();
    const before = cloneSnapshot(s.nodes, s.edges);
    set({
      history: [...s.history.slice(-49), before],
      future: [],
      lastCoalesceKey: null,
      edges: [...s.edges, edge],
      localRevision: s.localRevision + 1,
      saveState: "dirty",
    });
  },

  /* Terapkan hasil AI (topologi) — satu langkah undo, replace seluruh nodes/edges */
  applyTopology: (nodes, edges) => {
    const s = get();
    const before = cloneSnapshot(s.nodes, s.edges);
    set({
      history: [...s.history.slice(-49), before],
      future: [],
      lastCoalesceKey: null,
      nodes,
      edges,
      selectedNodeId: null,
      localRevision: s.localRevision + 1,
      topologyApplyVersion: s.topologyApplyVersion + 1,
      saveState: "dirty",
    });
  },

  removeSelected: () => {
    const s = get();
    if (!s.selectedNodeId) return;
    const before = cloneSnapshot(s.nodes, s.edges);
    const id = s.selectedNodeId;
    set({
      history: [...s.history.slice(-49), before],
      future: [],
      lastCoalesceKey: null,
      nodes: s.nodes.filter((n) => n.id !== id),
      edges: s.edges.filter((e) => e.source !== id && e.target !== id),
      selectedNodeId: null,
      localRevision: s.localRevision + 1,
      saveState: "dirty",
    });
  },

  updateNodeData: (nodeId, patch) => {
    const s = get();
    const now = Date.now();
    const coalesceKey = `node:${nodeId}`;
    const shouldPush = s.lastCoalesceKey !== coalesceKey || now - s.lastCoalesceAt > 800;
    const nextHistory = shouldPush
      ? [...s.history.slice(-49), cloneSnapshot(s.nodes, s.edges)]
      : s.history;

    set({
      history: nextHistory,
      future: [],
      lastCoalesceKey: coalesceKey,
      lastCoalesceAt: now,
      nodes: s.nodes.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, ...patch } } : n)),
      localRevision: s.localRevision + 1,
      saveState: "dirty",
    });
  },

  renameNodeInterface: (nodeId, index, newName) => {
    const s = get();
    const targetNode = s.nodes.find((n) => n.id === nodeId);
    const oldName = targetNode?.data.interfaces[index]?.name;
    if (!targetNode || oldName === undefined) return;

    const now = Date.now();
    const coalesceKey = `iface-name:${nodeId}:${index}`;
    const shouldPush = s.lastCoalesceKey !== coalesceKey || now - s.lastCoalesceAt > 800;
    const nextHistory = shouldPush
      ? [...s.history.slice(-49), cloneSnapshot(s.nodes, s.edges)]
      : s.history;

    const nextNodes = s.nodes.map((n) => {
      if (n.id !== nodeId) return n;
      const interfaces = n.data.interfaces.map((iface, idx) =>
        idx === index ? { ...iface, name: newName } : iface
      );
      return { ...n, data: { ...n.data, interfaces } };
    });

    const nextEdges = s.edges.map((e) => {
      let updated = e;
      if (e.source === nodeId && getEdgeSourceInterface(e) === oldName) {
        updated = {
          ...updated,
          sourceHandle: newName ? `source-${newName}` : undefined,
          data: { ...updated.data, sourceInterface: newName },
        };
      }
      if (updated.target === nodeId && getEdgeTargetInterface(updated) === oldName) {
        updated = {
          ...updated,
          targetHandle: newName ? `target-${newName}` : undefined,
          data: { ...updated.data, targetInterface: newName },
        };
      }
      return updated;
    });

    set({
      history: nextHistory,
      future: [],
      lastCoalesceKey: coalesceKey,
      lastCoalesceAt: now,
      nodes: nextNodes,
      edges: nextEdges,
      localRevision: s.localRevision + 1,
      saveState: "dirty",
    });
  },

  removeNodeInterface: (nodeId, index) => {
    const s = get();
    const targetNode = s.nodes.find((n) => n.id === nodeId);
    if (!targetNode || targetNode.data.interfaces.length <= 1) return;
    const removedName = targetNode.data.interfaces[index]?.name;
    if (removedName === undefined) return;

    const before = cloneSnapshot(s.nodes, s.edges);
    const nextNodes = s.nodes.map((n) => {
      if (n.id !== nodeId) return n;
      return {
        ...n,
        data: {
          ...n.data,
          interfaces: n.data.interfaces.filter((_, idx) => idx !== index),
        },
      };
    });

    const nextEdges = s.edges.filter((e) => {
      if (e.source === nodeId && getEdgeSourceInterface(e) === removedName) return false;
      if (e.target === nodeId && getEdgeTargetInterface(e) === removedName) return false;
      return true;
    });

    set({
      history: [...s.history.slice(-49), before],
      future: [],
      lastCoalesceKey: null,
      nodes: nextNodes,
      edges: nextEdges,
      localRevision: s.localRevision + 1,
      saveState: "dirty",
    });
  },

  setEdgeLinkType: (edgeId, linkType) => {
    const s = get();
    const before = cloneSnapshot(s.nodes, s.edges);
    set({
      history: [...s.history.slice(-49), before],
      future: [],
      lastCoalesceKey: null,
      edges: s.edges.map((e) =>
        e.id === edgeId
          ? {
              ...e,
              label: linkType === "wireless" ? "WLAN" : linkType === "fiber" ? "FIBER" : "",
              style: edgeStyleForLinkType(linkType),
              data: { ...e.data, linkType },
            }
          : e
      ),
      localRevision: s.localRevision + 1,
      saveState: "dirty",
    });
  },

  selectNode: (nodeId) => set({ selectedNodeId: nodeId }),

  setDraftScript: (nodeId, script) =>
    set((s) => ({
      draftScriptsByNode: { ...s.draftScriptsByNode, [nodeId]: script },
    })),

  commitSavedConfigs: (configs) =>
    set((s) => {
      const nextConfigs = { ...s.configsByNode };
      const nextDrafts = { ...s.draftScriptsByNode };
      for (const cfg of configs) {
        nextConfigs[cfg.nodeId] = cfg;
        nextDrafts[cfg.nodeId] = cfg.script;
      }
      return { configsByNode: nextConfigs, draftScriptsByNode: nextDrafts };
    }),

  markDirty: () =>
    set((s) => ({
      saveState: "dirty",
      localRevision: s.localRevision + 1,
    })),

  setSaveState: (saveState, error) => set({ saveState, error: error ?? null }),

  pushHistory: (snapshot) => {
    const s = get();
    const candidate = snapshot ?? cloneSnapshot(s.nodes, s.edges);
    const last = s.history[s.history.length - 1];
    if (last && snapshotsEqual(last, candidate)) return;
    set({ history: [...s.history.slice(-49), candidate], future: [] });
  },

  undo: () => {
    const s = get();
    if (s.history.length === 0) return;
    const prev = s.history[s.history.length - 1];
    const current = cloneSnapshot(s.nodes, s.edges);
    set({
      history: s.history.slice(0, -1),
      future: [...s.future.slice(-49), current],
      nodes: prev.nodes,
      edges: prev.edges,
      selectedNodeId: null,
      lastCoalesceKey: null,
      localRevision: s.localRevision + 1,
      saveState: "dirty",
    });
  },

  redo: () => {
    const s = get();
    if (s.future.length === 0) return;
    const next = s.future[s.future.length - 1];
    const current = cloneSnapshot(s.nodes, s.edges);
    set({
      future: s.future.slice(0, -1),
      history: [...s.history.slice(-49), current],
      nodes: next.nodes,
      edges: next.edges,
      selectedNodeId: null,
      lastCoalesceKey: null,
      localRevision: s.localRevision + 1,
      saveState: "dirty",
    });
  },

  save: async (opts) => {
    const state = get();
    if (state.localOnly) {
      set({ saveState: "saved", ackedRevision: state.localRevision, conflictDetected: false, error: null });
      return true;
    }
    const initialProjectId = state.projectId;
    if (!initialProjectId) return false;

    if (activeSavePromise) {
      await activeSavePromise;
      const latest = get();
      if (
        latest.projectId === initialProjectId &&
        latest.localRevision > latest.ackedRevision &&
        !latest.conflictDetected
      ) {
        return get().save(opts);
      }
      return latest.saveState === "saved";
    }

    const runner = (async (): Promise<boolean> => {
      let force = Boolean(opts?.forceOverwrite);
      while (true) {
        const s = get();
        if (!s.projectId || s.projectId !== initialProjectId) return false;
        if (s.localRevision <= s.ackedRevision && !force) {
          return s.saveState !== "error";
        }
        if (s.conflictDetected && !force) {
          return false;
        }

        const targetLocalRev = s.localRevision;
        const payload: Record<string, unknown> = {
          topology: toStored(s.nodes, s.edges),
        };
        if (!force) {
          payload.expectedRevision = s.serverRevision;
        }
        force = false;

        set({ saveState: "saving", error: null });

        try {
          const res = await fetch(`/api/projects/${initialProjectId}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          const data = (await res.json().catch(() => ({}))) as {
            error?: string;
            code?: string;
            topologyRevision?: number;
            project?: { topologyRevision?: number };
          };

          if (get().projectId !== initialProjectId) return false;

          if (res.status === 409) {
            set({
              saveState: "error",
              conflictDetected: true,
              error:
                data.error ??
                "Konflik versi: proyek telah diubah di tab lain. Muat ulang atau pilih simpan paksa.",
            });
            return false;
          }

          if (!res.ok) {
            set({
              saveState: "error",
              error: data.error ?? `Gagal menyimpan (HTTP ${res.status})`,
            });
            return false;
          }

          const nextServerRev =
            typeof data.project?.topologyRevision === "number"
              ? data.project.topologyRevision
              : s.serverRevision + 1;

          const currentRevAfterFetch = get().localRevision;
          const nextAcked = Math.max(get().ackedRevision, targetLocalRev);

          if (currentRevAfterFetch === targetLocalRev) {
            set({
              serverRevision: nextServerRev,
              ackedRevision: nextAcked,
              conflictDetected: false,
              saveState: "saved",
              error: null,
            });
            return true;
          }

          // Ada edit baru selama PUT berlangsung: simpan revisi berikutnya tanpa menandai 'saved'
          set({
            serverRevision: nextServerRev,
            ackedRevision: nextAcked,
            conflictDetected: false,
            saveState: "dirty",
            error: null,
          });
        } catch (e) {
          if (get().projectId !== initialProjectId) return false;
          set({
            saveState: "error",
            error: e instanceof Error ? e.message : "Gagal menyimpan perubahan",
          });
          return false;
        }
      }
    })();

    activeSavePromise = runner;
    try {
      return await runner;
    } finally {
      if (activeSavePromise === runner) {
        activeSavePromise = null;
      }
    }
  },
}));

/* === END editor-store === */
