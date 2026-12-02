"use client";

/* ---------------------------------------------------------
 * Toolbelt — floating "Pustaka" perangkat.
 * Mendukung drag-and-drop ke kanvas MAUPUN klik/keyboard untuk
 * aksesibilitas & layar sempit, plus memoized validation.
 * ------------------------------------------------------- */
import { useEffect, useMemo, useState } from "react";
import { createDefaultNode, DEVICE_CATALOG, TOOLBELT_ORDER, type DeviceType } from "@/lib/device-catalog";
import { useEditorStore } from "@/components/editor/editor-store";
import { validateTopology } from "@/lib/topology-validation";
import { getEdgeSourceInterface, getEdgeTargetInterface, type FlowNode } from "@/lib/topology-types";
import { Icon } from "@/components/icons";

export function Toolbelt() {
  const nodes = useEditorStore((s) => s.nodes);
  const edges = useEditorStore((s) => s.edges);
  const addNode = useEditorStore((s) => s.addNode);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    if (!window.matchMedia("(max-width: 767px)").matches) return;
    const frame = requestAnimationFrame(() => setCollapsed(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  // Abaikan perubahan posisi x/y agar validasi tidak dipindai ulang setiap langkah drag
  const semanticKey = useMemo(
    () =>
      JSON.stringify({
        nodes: nodes.map((n) => ({
          id: n.id,
          type: n.data.type,
          hostname: n.data.hostname,
          interfaces: n.data.interfaces,
        })),
        edges: edges.map((e) => ({
          id: e.id,
          source: e.source,
          target: e.target,
          sIf: getEdgeSourceInterface(e),
          tIf: getEdgeTargetInterface(e),
        })),
      }),
    [nodes, edges]
  );

  const warnings = useMemo(
    () => validateTopology(nodes, edges),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [semanticKey]
  );
  const errors = warnings.filter((w) => w.level === "error").length;

  function onDragStart(e: React.DragEvent, deviceType: string) {
    e.dataTransfer.setData("application/netsim-device", deviceType);
    e.dataTransfer.effectAllowed = "move";
  }

  function addDeviceByClick(deviceType: DeviceType) {
    const state = useEditorStore.getState();
    const existing = new Set(state.nodes.map((n) => n.data.hostname));
    const idx = state.nodes.length;
    const pos = {
      x: 120 + (idx % 4) * 210,
      y: 100 + Math.floor(idx / 4) * 160,
    };
    const created = createDefaultNode(deviceType, pos, existing);
    addNode({
      id: created.id,
      type: "device",
      position: created.position,
      data: {
        type: created.type,
        vendor: created.vendor,
        hostname: created.properties.hostname,
        model: DEVICE_CATALOG[deviceType].model,
        interfaces: created.properties.interfaces,
      },
    } as FlowNode);
  }

  return (
    <div className={`absolute left-3 top-3 sm:left-4 sm:top-4 z-20 bg-surface/95 backdrop-blur-md border border-border-muted rounded-lg shadow-lg ${collapsed ? "w-32" : "w-44 sm:w-52"} flex flex-col max-h-[calc(100%-1.5rem)] overflow-y-auto`}>
      {/* Header */}
      <div className="px-3 py-2 border-b border-border-muted flex items-center justify-between gap-2">
        <span className="label-caps text-secondary">Pustaka</span>
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Buka pustaka perangkat" : "Ciutkan pustaka perangkat"}
          className="text-[11px] text-secondary hover:text-neon px-1.5 py-0.5 rounded bg-surface-2 border border-border-muted cursor-pointer"
        >
          {collapsed ? "Buka" : "Lipat"}
        </button>
      </div>

      {!collapsed && (
        <>
          {/* Devices */}
          <div className="p-2 flex flex-col gap-0.5 max-h-[360px] overflow-y-auto">
            {TOOLBELT_ORDER.map((t) => {
              const info = DEVICE_CATALOG[t];
              return (
                <button
                  key={t}
                  type="button"
                  draggable
                  onDragStart={(e) => onDragStart(e, t)}
                  onClick={() => addDeviceByClick(t)}
                  className="w-full text-left flex items-center gap-2.5 p-2 hover:bg-surface-2 rounded cursor-pointer text-secondary hover:text-neon transition-colors select-none"
                  title={`${info.label} (${info.model}) — klik atau seret ke kanvas`}
                >
                  <span
                    className="w-7 h-7 rounded-[6px] flex items-center justify-center text-[13px] font-bold shrink-0"
                    style={{ background: `${info.color}22`, color: info.color }}
                  >
                    <Icon name={info.iconName} size={16} />
                  </span>
                  <span className="text-[12.5px] font-medium truncate">{info.label}</span>
                </button>
              );
            })}
          </div>

          {/* Validasi summary */}
          <div className="border-t border-border-muted px-3 py-2">
            <div className="flex items-center justify-between">
              <span className="label-caps text-dim text-[10px]">Validasi</span>
              {errors > 0 && (
                <span className="text-[10px] font-bold bg-red-500/15 text-red-400 px-1.5 py-0.5 rounded">
                  {errors} error
                </span>
              )}
              {errors === 0 && warnings.length > 0 && (
                <span className="text-[10px] font-bold bg-amber-500/15 text-amber-400 px-1.5 py-0.5 rounded">
                  {warnings.length} catatan
                </span>
              )}
              {warnings.length === 0 && (
                <span className="text-[10px] font-bold bg-emerald-500/15 text-emerald-400 px-1.5 py-0.5 rounded">
                  OK
                </span>
              )}
            </div>
            {warnings.length > 0 && (
              <ul className="mt-1.5 space-y-1">
                {warnings.slice(0, 4).map((w, i) => (
                  <li
                    key={i}
                    className={`text-[10px] leading-snug ${
                      w.level === "error"
                        ? "text-red-400"
                        : w.level === "warning"
                          ? "text-amber-400"
                          : "text-dim"
                    }`}
                  >
                    {w.level === "error" ? "●" : w.level === "warning" ? "▲" : "○"} {w.message}
                  </li>
                ))}
                {warnings.length > 4 && (
                  <li className="text-[10px] text-dim">+{warnings.length - 4} lainnya...</li>
                )}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}
