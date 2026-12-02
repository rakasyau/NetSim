/* ---------------------------------------------------------
 * Tipe & konversi topology: format penyimpanan (PRD) ↔
 * format React Flow (@xyflow/react).
 * ------------------------------------------------------- */
import type { CSSProperties } from "react";
import type { Edge, Node } from "@xyflow/react";
import { deviceInfo, type DeviceType, type DeviceVendor } from "@/lib/device-catalog";

export type LinkType = "ethernet" | "fiber" | "wireless";

/* ---------- Format penyimpanan (PRD §7.2) ---------- */
export type StoredInterface = {
  name: string;
  ip: string;
  vlan?: number | null;
  description?: string;
};

export type StoredNode = {
  id: string;
  type: DeviceType;
  vendor: DeviceVendor;
  position: { x: number; y: number };
  properties: {
    hostname: string;
    interfaces: StoredInterface[];
  };
};

export type StoredEdge = {
  id: string;
  source: string;
  target: string;
  sourceInterface?: string;
  targetInterface?: string;
  linkType?: LinkType;
};

export type StoredTopology = {
  nodes: StoredNode[];
  edges: StoredEdge[];
};

/* ---------- Format React Flow ---------- */
export type FlowNodeData = {
  type: DeviceType;
  vendor: DeviceVendor;
  hostname: string;
  model: string;
  interfaces: StoredInterface[];
};

export type FlowEdgeData = {
  linkType?: LinkType;
  sourceInterface?: string;
  targetInterface?: string;
};

export type FlowNode = Node<FlowNodeData>;
export type FlowEdge = Edge<FlowEdgeData>;

export function edgeStyleForLinkType(linkType: LinkType | undefined): CSSProperties {
  if (linkType === "wireless") {
    return { stroke: "#F5C542", strokeWidth: 2, strokeDasharray: "6 4" };
  }
  if (linkType === "fiber") {
    return { stroke: "#4AA8E8", strokeWidth: 2.2 };
  }
  return { stroke: "#4A5468", strokeWidth: 2 };
}

export function getEdgeSourceInterface(e: Pick<FlowEdge, "sourceHandle" | "data">): string | undefined {
  if (e.data?.sourceInterface) return e.data.sourceInterface;
  return e.sourceHandle ? e.sourceHandle.replace(/^source-/, "") : undefined;
}

export function getEdgeTargetInterface(e: Pick<FlowEdge, "targetHandle" | "data">): string | undefined {
  if (e.data?.targetInterface) return e.data.targetInterface;
  return e.targetHandle ? e.targetHandle.replace(/^target-/, "") : undefined;
}

export function inferLinkType(
  sourceIf?: string,
  targetIf?: string,
  explicit?: LinkType
): LinkType {
  if (explicit === "ethernet" || explicit === "fiber" || explicit === "wireless") {
    return explicit;
  }
  if (
    (sourceIf && /^wlan/i.test(sourceIf)) ||
    (targetIf && /^wlan/i.test(targetIf))
  ) {
    return "wireless";
  }
  if (
    (sourceIf && /^sfp/i.test(sourceIf)) ||
    (targetIf && /^sfp/i.test(targetIf))
  ) {
    return "fiber";
  }
  return "ethernet";
}

/** Konversi penyimpanan → React Flow */
export function toFlow(topology: StoredTopology | null | undefined): {
  nodes: FlowNode[];
  edges: FlowEdge[];
} {
  const nodes: FlowNode[] = (topology?.nodes ?? []).map((n) => ({
    id: n.id,
    type: "device",
    position: n.position,
    data: {
      type: n.type,
      vendor: n.vendor,
      hostname: n.properties?.hostname ?? "Tanpa-nama",
      model: deviceInfo(n.type)?.model ?? "",
      interfaces: (n.properties?.interfaces ?? []).map((i) => ({
        name: i.name,
        ip: i.ip ?? "",
        vlan: i.vlan ?? null,
        description: i.description ?? "",
      })),
    },
  }));

  const edges: FlowEdge[] = (topology?.edges ?? []).map((e) => {
    const linkType = inferLinkType(e.sourceInterface, e.targetInterface, e.linkType);
    return {
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: e.sourceInterface ? `source-${e.sourceInterface}` : undefined,
      targetHandle: e.targetInterface ? `target-${e.targetInterface}` : undefined,
      label: linkType === "wireless" ? "WLAN" : linkType === "fiber" ? "FIBER" : "",
      style: edgeStyleForLinkType(linkType),
      data: {
        linkType,
        sourceInterface: e.sourceInterface ?? undefined,
        targetInterface: e.targetInterface ?? undefined,
      },
    };
  });

  return { nodes, edges };
}

/** Konversi React Flow → penyimpanan */
export function toStored(nodes: FlowNode[], edges: FlowEdge[]): StoredTopology {
  return {
    nodes: nodes.map((n) => ({
      id: n.id,
      type: n.data.type,
      vendor: n.data.vendor,
      position: { x: Math.round(n.position.x), y: Math.round(n.position.y) },
      properties: {
        hostname: n.data.hostname,
        interfaces: n.data.interfaces.map((i) => ({
          name: i.name,
          ip: i.ip ?? "",
          vlan: i.vlan ?? null,
          description: i.description ?? "",
        })),
      },
    })),
    edges: edges.map((e) => {
      const sIf = getEdgeSourceInterface(e);
      const tIf = getEdgeTargetInterface(e);
      const linkType = inferLinkType(sIf, tIf, e.data?.linkType);
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        sourceInterface: sIf || undefined,
        targetInterface: tIf || undefined,
        linkType,
      };
    }),
  };
}
