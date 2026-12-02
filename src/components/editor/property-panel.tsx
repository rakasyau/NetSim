"use client";

/* ---------------------------------------------------------
 * PropertyPanel — panel kanan editor:
 * Device info + Konfigurasi Dasar + Kartu Interfaces
 * dengan indeks koneksi dua arah, key slot stabil, rename/hapus
 * tersinkron ke kabel & dukungan tipe kabel.
 * ------------------------------------------------------- */
import { useMemo } from "react";
import { deviceInfo } from "@/lib/device-catalog";
import { useEditorStore } from "@/components/editor/editor-store";
import { Icon } from "@/components/icons";
import {
  getEdgeSourceInterface,
  getEdgeTargetInterface,
  type FlowEdge,
  type FlowNode,
  type LinkType,
  type StoredInterface,
} from "@/lib/topology-types";

const VENDOR_LABEL: Record<string, string> = {
  mikrotik: "Mikrotik",
  cisco: "Cisco",
  linux: "Linux",
  generic: "Generic",
};

type ConnectionMeta = {
  edgeId: string;
  peerName: string;
  linkType: LinkType;
};

function nextUniqueInterfaceName(interfaces: StoredInterface[]): string {
  const existing = new Set(interfaces.map((i) => i.name));
  const base = interfaces[0]?.name ?? "eth0";
  const prefix = base.replace(/\d+$/, "") || "eth";
  let num = base.endsWith("0") ? 0 : 1;
  while (existing.has(`${prefix}${num}`)) {
    num += 1;
  }
  return `${prefix}${num}`;
}

export function PropertyPanel({ onOpenConfig }: { onOpenConfig?: () => void }) {
  const nodes = useEditorStore((s) => s.nodes);
  const edges = useEditorStore((s) => s.edges);
  const selectedNodeId = useEditorStore((s) => s.selectedNodeId);
  const updateNodeData = useEditorStore((s) => s.updateNodeData);
  const renameNodeInterface = useEditorStore((s) => s.renameNodeInterface);
  const removeNodeInterface = useEditorStore((s) => s.removeNodeInterface);
  const setEdgeLinkType = useEditorStore((s) => s.setEdgeLinkType);
  const removeSelected = useEditorStore((s) => s.removeSelected);

  const node = nodes.find((n) => n.id === selectedNodeId) ?? null;

  if (!node) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
        <div className="w-10 h-10 rounded-xl border border-dashed border-border-muted flex items-center justify-center text-dim mb-3">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.5">
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <path d="M9 3v18M15 3v18" />
          </svg>
        </div>
        <p className="text-[13px] font-semibold text-secondary">Belum ada perangkat dipilih</p>
        <p className="text-[12px] text-dim mt-1 leading-relaxed">
          Klik perangkat di kanvas untuk
          <br />
          melihat &amp; mengedit propertinya.
        </p>
      </div>
    );
  }

  return (
    <NodeEditorForm
      node={node}
      nodes={nodes}
      edges={edges}
      onUpdate={(patch) => updateNodeData(node.id, patch)}
      onRenameInterface={(idx, newName) => renameNodeInterface(node.id, idx, newName)}
      onRemoveInterface={(idx) => removeNodeInterface(node.id, idx)}
      onChangeLinkType={setEdgeLinkType}
      onDelete={removeSelected}
      onOpenConfig={onOpenConfig}
    />
  );
}

function NodeEditorForm({
  node,
  nodes,
  edges,
  onUpdate,
  onRenameInterface,
  onRemoveInterface,
  onChangeLinkType,
  onDelete,
  onOpenConfig,
}: {
  node: FlowNode;
  nodes: FlowNode[];
  edges: FlowEdge[];
  onUpdate: (patch: Partial<FlowNode["data"]>) => void;
  onRenameInterface: (index: number, newName: string) => void;
  onRemoveInterface: (index: number) => void;
  onChangeLinkType: (edgeId: string, linkType: LinkType) => void;
  onDelete: () => void;
  onOpenConfig?: () => void;
}) {
  const info = deviceInfo(node.data.type);
  const mgmtIp = node.data.interfaces.find((i) => i.ip)?.ip ?? "";

  const connectionByIface = useMemo(() => {
    const nodeNames = new Map(nodes.map((n) => [n.id, n.data.hostname]));
    const map = new Map<string, ConnectionMeta>();
    for (const edge of edges) {
      if (edge.source === node.id) {
        const sIf = getEdgeSourceInterface(edge);
        if (sIf) {
          map.set(sIf, {
            edgeId: edge.id,
            peerName: nodeNames.get(edge.target) ?? edge.target,
            linkType: edge.data?.linkType ?? "ethernet",
          });
        }
      }
      if (edge.target === node.id) {
        const tIf = getEdgeTargetInterface(edge);
        if (tIf) {
          map.set(tIf, {
            edgeId: edge.id,
            peerName: nodeNames.get(edge.source) ?? edge.source,
            linkType: edge.data?.linkType ?? "ethernet",
          });
        }
      }
    }
    return map;
  }, [edges, nodes, node.id]);

  function setHostname(hostname: string) {
    onUpdate({ hostname });
  }

  function setInterface(index: number, patch: Partial<StoredInterface>) {
    const interfaces = node.data.interfaces.map((i, idx) =>
      idx === index ? { ...i, ...patch } : i
    );
    onUpdate({ interfaces });
  }

  function addInterface() {
    if (node.data.interfaces.length >= 24) return;
    const nextName = nextUniqueInterfaceName(node.data.interfaces);
    onUpdate({
      interfaces: [
        ...node.data.interfaces,
        { name: nextName, ip: "", vlan: null, description: "" },
      ],
    });
  }

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* Device Info Header */}
        <div className="flex items-center gap-3 pb-4 border-b border-border-muted">
          <div
            className="w-10 h-10 rounded bg-surface-2 flex items-center justify-center border border-neon"
            style={{ color: info.color }}
          >
            <span className="text-[13px] font-bold">{info.icon}</span>
          </div>
          <div className="min-w-0">
            <div className="font-bold text-primary truncate">{node.data.hostname}</div>
            <div className="text-[12px] text-secondary flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-neon" /> Aktif
            </div>
          </div>
          <div className="ml-auto bg-surface-2 px-2 py-1 rounded text-[11px] text-secondary border border-border-muted shrink-0">
            {VENDOR_LABEL[info.vendor] ?? info.vendor}
          </div>
        </div>

        {/* Basic Configuration */}
        <div className="space-y-3.5">
          <h3 className="label-caps text-secondary">Konfigurasi Dasar</h3>
          <div>
            <label htmlFor={`host-${node.id}`} className="block text-[12px] text-secondary mb-1">
              Hostname
            </label>
            <input
              id={`host-${node.id}`}
              className="input-dark font-mono text-[13px]"
              value={node.data.hostname}
              onChange={(e) => setHostname(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor={`mgmt-ip-${node.id}`} className="block text-[12px] text-secondary mb-1">
              IP Manajemen
            </label>
            <input
              id={`mgmt-ip-${node.id}`}
              className="input-dark font-mono text-[13px]"
              value={mgmtIp}
              onChange={(e) => {
                const idx = node.data.interfaces.findIndex((i) => i.ip);
                const target = idx >= 0 ? idx : 0;
                setInterface(target, { ip: e.target.value });
              }}
              placeholder="192.168.1.1/24"
            />
          </div>
        </div>

        {/* Interfaces */}
        <div className="space-y-2.5 pt-1 border-t border-border-muted">
          <div className="flex items-center justify-between">
            <h3 className="label-caps text-secondary">
              Interfaces ({node.data.interfaces.length})
            </h3>
            <button
              type="button"
              onClick={addInterface}
              disabled={node.data.interfaces.length >= 24}
              className="text-neon hover:text-neon-2 transition-colors cursor-pointer disabled:opacity-40"
              title="Tambah interface"
              aria-label="Tambah interface"
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
                <path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z" />
              </svg>
            </button>
          </div>

          <div className="space-y-2">
            {node.data.interfaces.map((iface, i) => (
              <InterfaceCard
                key={i}
                nodeId={node.id}
                index={i}
                iface={iface}
                connection={connectionByIface.get(iface.name) ?? null}
                onRename={(name) => onRenameInterface(i, name)}
                onChange={(patch) => setInterface(i, patch)}
                onChangeLinkType={(linkType) => {
                  const conn = connectionByIface.get(iface.name);
                  if (conn) onChangeLinkType(conn.edgeId, linkType);
                }}
                onRemove={() => onRemoveInterface(i)}
                canRemove={node.data.interfaces.length > 1}
              />
            ))}
          </div>
        </div>

        {/* Aksi */}
        <button
          type="button"
          onClick={onDelete}
          className="w-full text-[12px] px-3 py-2 rounded-lg border border-danger/25 text-danger hover:bg-danger/10 cursor-pointer transition-colors"
        >
          Hapus Perangkat
        </button>
      </div>

      {/* Footer */}
      {info.hasCli && (
        <div className="p-4 border-t border-border-muted bg-container">
          <button
            type="button"
            onClick={onOpenConfig}
            className="w-full bg-surface-2 border border-border-muted text-primary py-2 rounded hover:bg-high hover:border-neon transition-colors font-semibold text-[13px] cursor-pointer flex items-center justify-center gap-2"
          >
            <Icon name="terminal" size={15} />
            Buka Terminal CLI
          </button>
        </div>
      )}
    </div>
  );
}

function InterfaceCard({
  nodeId,
  index,
  iface,
  connection,
  onRename,
  onChange,
  onChangeLinkType,
  onRemove,
  canRemove,
}: {
  nodeId: string;
  index: number;
  iface: StoredInterface;
  connection: ConnectionMeta | null;
  onRename: (name: string) => void;
  onChange: (patch: Partial<StoredInterface>) => void;
  onChangeLinkType: (linkType: LinkType) => void;
  onRemove: () => void;
  canRemove: boolean;
}) {
  const up = connection !== null;
  const idPrefix = `iface-${nodeId}-${index}`;
  return (
    <div className={`bg-surface-2 border border-border-muted rounded p-2.5 ${up ? "" : "opacity-80"}`}>
      <div className="flex items-center justify-between mb-2 gap-2">
        <input
          aria-label={`Nama interface ${index + 1}`}
          className="bg-transparent border-none text-[12px] font-mono font-bold text-primary focus:outline-none focus:ring-1 focus:ring-neon rounded px-1 w-[100px]"
          value={iface.name}
          onChange={(e) => onRename(e.target.value)}
          placeholder="eth0"
        />
        <div className="flex items-center gap-1">
          <span
            className={`w-2 h-2 rounded-full ${up ? "bg-neon" : "bg-border-muted"}`}
            title={up ? "Terhubung" : "Tidak terhubung"}
          />
          <button
            type="button"
            onClick={onRemove}
            disabled={!canRemove}
            className="w-5 h-5 rounded flex items-center justify-center text-dim hover:bg-danger/10 hover:text-danger disabled:opacity-30 cursor-pointer"
            title="Hapus interface"
            aria-label={`Hapus interface ${iface.name}`}
          >
            <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor">
              <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
            </svg>
          </button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 text-[12px]">
        <div>
          <label htmlFor={`${idPrefix}-ip`} className="text-secondary text-[11px] block">
            IP / CIDR
          </label>
          <input
            id={`${idPrefix}-ip`}
            className="bg-bg border border-border-muted rounded px-1.5 py-0.5 font-mono text-[12px] text-primary focus:outline-none focus:border-neon w-full"
            value={iface.ip}
            onChange={(e) => onChange({ ip: e.target.value })}
            placeholder="—"
          />
        </div>
        <div>
          <span className="text-secondary text-[11px] block">Terhubung</span>
          <div
            className={`truncate font-mono text-[12px] py-0.5 ${
              connection ? "text-neon" : "text-dim italic"
            }`}
            title={connection?.peerName}
          >
            {connection?.peerName ?? "—"}
          </div>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 mt-1.5">
        <div>
          <label htmlFor={`${idPrefix}-vlan`} className="text-secondary text-[11px] block">
            VLAN
          </label>
          <input
            id={`${idPrefix}-vlan`}
            type="number"
            min={1}
            max={4094}
            className="bg-bg border border-border-muted rounded px-1.5 py-0.5 font-mono text-[12px] text-primary focus:outline-none focus:border-neon w-full"
            value={iface.vlan ?? ""}
            onChange={(e) => {
              const raw = e.target.value.trim();
              if (!raw) {
                onChange({ vlan: null });
                return;
              }
              const parsed = Number(raw);
              if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 4094) {
                onChange({ vlan: parsed });
              }
            }}
            placeholder="—"
          />
        </div>
        <div>
          <label htmlFor={`${idPrefix}-link`} className="text-secondary text-[11px] block">
            Tipe Kabel
          </label>
          <select
            id={`${idPrefix}-link`}
            disabled={!connection}
            value={connection?.linkType ?? "ethernet"}
            onChange={(e) => onChangeLinkType(e.target.value as LinkType)}
            className="bg-bg border border-border-muted rounded px-1.5 py-0.5 text-[12px] text-primary focus:outline-none focus:border-neon w-full disabled:opacity-40 cursor-pointer"
          >
            <option value="ethernet">Ethernet</option>
            <option value="fiber">Fiber</option>
            <option value="wireless">Wireless</option>
          </select>
        </div>
      </div>
    </div>
  );
}
