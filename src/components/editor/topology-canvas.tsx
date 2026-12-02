"use client";

/* ---------------------------------------------------------
 * TopologyCanvas — kanvas React Flow:
 * drag-drop node dari toolbelt, kabel antar interface,
 * zoom/pan akurat, snap grid, minimap, undo/redo (Ctrl+Z/Y)
 * aman dari input/dialog, auto-save debounce 2 detik + guard.
 * ------------------------------------------------------- */
import { useCallback, useEffect, useMemo, useRef } from "react";
import {
  ReactFlow,
  Controls,
  MiniMap,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";

import { NodeCard } from "@/components/editor/node-card";
import { useEditorStore } from "@/components/editor/editor-store";
import { createDefaultNode, deviceInfo } from "@/lib/device-catalog";
import {
  edgeStyleForLinkType,
  inferLinkType,
  toStored,
  type FlowEdge,
  type FlowNode,
} from "@/lib/topology-types";

const nodeTypes = { device: NodeCard };

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  if (target.closest('[role="dialog"], [aria-modal="true"]')) return true;
  return false;
}

function CanvasInner() {
  const projectId = useEditorStore((s) => s.projectId);
  const nodes = useEditorStore((s) => s.nodes);
  const edges = useEditorStore((s) => s.edges);
  const saveState = useEditorStore((s) => s.saveState);
  const localRevision = useEditorStore((s) => s.localRevision);
  const interactionMode = useEditorStore((s) => s.interactionMode);
  const onNodesChange = useEditorStore((s) => s.onNodesChange);
  const onEdgesChange = useEditorStore((s) => s.onEdgesChange);
  const addNode = useEditorStore((s) => s.addNode);
  const addEdge = useEditorStore((s) => s.addEdge);
  const selectNode = useEditorStore((s) => s.selectNode);
  const topologyApplyVersion = useEditorStore((s) => s.topologyApplyVersion);
  const save = useEditorStore((s) => s.save);
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);
  const { screenToFlowPosition, fitView, zoomIn, zoomOut } = useReactFlow();

  /* Zoom dari toolbar editor (event netsim:zoom) */
  useEffect(() => {
    const onZoom = (e: Event) => {
      const delta = (e as CustomEvent<number>).detail;
      if (typeof delta === "number") {
        if (delta > 0) void zoomIn({ duration: 120 });
        else void zoomOut({ duration: 120 });
      }
    };
    window.addEventListener("netsim:zoom", onZoom);
    return () => window.removeEventListener("netsim:zoom", onZoom);
  }, [zoomIn, zoomOut]);

  /* fitView sekali per projectId setelah node terinisialisasi */
  const fittedProjectIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!projectId || nodes.length === 0) return;
    if (fittedProjectIdRef.current === projectId) return;
    fittedProjectIdRef.current = projectId;
    const raf = requestAnimationFrame(() => {
      void fitView({ padding: 0.25, maxZoom: 1, duration: 0 });
    });
    return () => cancelAnimationFrame(raf);
  }, [projectId, nodes.length, fitView]);

  /* fitView otomatis setiap kali topologi AI baru diterapkan ke kanvas */
  useEffect(() => {
    if (topologyApplyVersion <= 0) return;
    const raf = requestAnimationFrame(() => {
      void fitView({ padding: 0.3, maxZoom: 0.95, duration: 220 });
    });
    return () => cancelAnimationFrame(raf);
  }, [topologyApplyVersion, fitView]);

  const hostnameKey = useMemo(
    () => nodes.map((n) => n.data.hostname).join("\0"),
    [nodes]
  );
  const existingNames = useRef(new Set<string>());
  useEffect(() => {
    existingNames.current = new Set(
      hostnameKey ? hostnameKey.split("\0") : []
    );
  }, [hostnameKey]);

  /* ---------- Drag & drop dari toolbelt ---------- */
  const onDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  }, []);

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      const deviceType = e.dataTransfer.getData("application/netsim-device");
      if (!deviceType) return;
      const position = screenToFlowPosition({ x: e.clientX, y: e.clientY });
      const node = createDefaultNode(
        deviceType as FlowNode["data"]["type"],
        { x: position.x - 80, y: position.y - 30 },
        existingNames.current
      );
      existingNames.current.add(node.properties.hostname);
      addNode({
        id: node.id,
        type: "device",
        position: node.position,
        data: {
          type: node.type,
          vendor: node.vendor,
          hostname: node.properties.hostname,
          model: deviceInfo(node.type)?.model ?? "",
          interfaces: node.properties.interfaces,
        },
      } as FlowNode);
    },
    [screenToFlowPosition, addNode]
  );

  /* ---------- Kabel baru ---------- */
  const onConnect = useCallback(
    (conn: Connection) => {
      const sIf = conn.sourceHandle?.replace(/^source-/, "");
      const tIf = conn.targetHandle?.replace(/^target-/, "");
      const linkType = inferLinkType(sIf, tIf);
      const edge: FlowEdge = {
        id: `edge-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        source: conn.source,
        target: conn.target,
        sourceHandle: conn.sourceHandle,
        targetHandle: conn.targetHandle,
        label: linkType === "wireless" ? "WLAN" : linkType === "fiber" ? "FIBER" : "",
        style: edgeStyleForLinkType(linkType),
        data: {
          linkType,
          sourceInterface: sIf,
          targetInterface: tIf,
        },
      };
      addEdge(edge);
    },
    [addEdge]
  );

  /* ---------- Cadangan draf & Auto-save (debounce 2s) ---------- */
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!projectId || saveState !== "dirty") return;

    try {
      sessionStorage.setItem(
        `netsim:draft:${projectId}`,
        JSON.stringify({
          savedAt: Date.now(),
          topology: toStored(nodes, edges),
        })
      );
    } catch {
      /* sessionStorage penuh/tidak tersedia */
    }

    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      void save();
    }, 2000);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [projectId, localRevision, saveState, nodes, edges, save]);

  useEffect(() => {
    if (projectId && saveState === "saved") {
      try {
        sessionStorage.removeItem(`netsim:draft:${projectId}`);
      } catch {
        /* abaikan */
      }
    }
  }, [projectId, saveState]);

  /* Peringatkan saat tab ditutup ketika masih ada perubahan belum tersimpan */
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      const s = useEditorStore.getState();
      if (s.saveState === "dirty" || s.saveState === "saving") {
        e.preventDefault();
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  /* ---------- Keyboard: undo/redo hanya saat fokus di luar input/dialog ---------- */
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.isComposing || isEditableTarget(e.target)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if (
        (e.ctrlKey || e.metaKey) &&
        (e.key.toLowerCase() === "y" || (e.key.toLowerCase() === "z" && e.shiftKey))
      ) {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [undo, redo]);

  return (
    <div className="relative flex-1 min-w-0 h-full">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onDrop={onDrop}
        onDragOver={onDragOver}
        onSelectionChange={({ nodes: sel }) => {
          if (sel.length === 1 && sel[0].id !== useEditorStore.getState().selectedNodeId) {
            selectNode(sel[0].id);
          }
        }}
        onPaneClick={() => selectNode(null)}
        onNodeDoubleClick={(_e, node) => selectNode(node.id)}
        nodeTypes={nodeTypes}
        deleteKeyCode={["Delete", "Backspace"]}
        panOnDrag={interactionMode === "pan" ? true : [1, 2]}
        selectionOnDrag={interactionMode === "select"}
        snapToGrid
        snapGrid={[16, 16]}
        defaultViewport={{ x: 0, y: 0, zoom: 0.9 }}
        minZoom={0.2}
        maxZoom={2.5}
        proOptions={{ hideAttribution: true }}
        colorMode="dark"
        onMoveEnd={(_e, viewport) => {
          const zoom = viewport?.zoom ?? 0.9;
          window.dispatchEvent(new CustomEvent("netsim:zoomchange", { detail: zoom }));
        }}
        className="grid-bg bg-bg"
      >
        <Controls position="bottom-left" showInteractive={false} />
        <MiniMap
          position="bottom-right"
          pannable
          zoomable
          nodeStrokeWidth={2}
          className="hidden md:block !w-[148px] !h-[102px] opacity-85 hover:opacity-100 transition-opacity"
          nodeColor={(n) => {
            const d = n.data as { vendor?: string };
            const colors: Record<string, string> = {
              mikrotik: "#E8734A",
              cisco: "#4AA8E8",
              linux: "#B08CFF",
              generic: "#F2F3F5",
            };
            return colors[d.vendor ?? "generic"] ?? "#F2F3F5";
          }}
        />
      </ReactFlow>

      {/* Hint */}
      <div className="hidden sm:block absolute bottom-3 left-1/2 -translate-x-1/2 z-10 text-[10px] text-dim bg-surface/85 backdrop-blur px-3 py-1 rounded-full border border-border-muted pointer-events-none">
        Ctrl+Z undo · Ctrl+Y redo · Del hapus · klik/seret dari Pustaka untuk tambah perangkat
      </div>
    </div>
  );
}

export function TopologyCanvas() {
  return (
    <ReactFlowProvider>
      <CanvasInner />
    </ReactFlowProvider>
  );
}
