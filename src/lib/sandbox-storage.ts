/* ============================================================
 * sandbox-storage.ts — Penyimpanan draf lokal untuk Mode Sandbox
 * Memungkinkan pengunjung merancang topologi tanpa akun,
 * lalu menaikkan draf ke proyek cloud + AI setelah login/daftar.
 * ============================================================ */
import type { DeviceVendor } from "@/lib/device-catalog";
import type { StoredEdge, StoredNode } from "@/lib/topology-types";

export const SANDBOX_STORAGE_KEY = "netsim:sandbox:v1";
export const SANDBOX_PENDING_ACTION_KEY = "netsim:sandbox:pending-action";

export type SandboxConfigItem = {
  nodeId: string;
  vendor: DeviceVendor;
  script: string;
  generatedBy: "user" | "ai";
  isValid: boolean | null;
};

export type SandboxDraft = {
  name: string;
  topology: {
    nodes: StoredNode[];
    edges: StoredEdge[];
  };
  configs: SandboxConfigItem[];
  updatedAt: string;
};

export function createStarterSandboxDraft(): SandboxDraft {
  return {
    name: "Lab Topologi Sandbox",
    topology: {
      nodes: [
        {
          id: "sb-router-1",
          type: "router",
          vendor: "mikrotik",
          position: { x: 260, y: 60 },
          properties: {
            hostname: "RB-Gateway",
            interfaces: [
              { name: "ether1", ip: "192.168.10.1/24", vlan: 10, description: "Trunk VLAN 10" },
              { name: "ether2", ip: "103.10.10.2/30", vlan: null, description: "Uplink ISP" },
            ],
          },
        },
        {
          id: "sb-switch-1",
          type: "switch",
          vendor: "cisco",
          position: { x: 260, y: 230 },
          properties: {
            hostname: "SW-Core",
            interfaces: [
              { name: "Gi0/1", ip: "", vlan: 10, description: "Uplink ke RB-Gateway" },
              { name: "Gi0/2", ip: "", vlan: 10, description: "Access SRV-DHCP" },
              { name: "Gi0/3", ip: "", vlan: 10, description: "Access PC-Lab1" },
            ],
          },
        },
        {
          id: "sb-server-1",
          type: "server",
          vendor: "linux",
          position: { x: 80, y: 420 },
          properties: {
            hostname: "SRV-DHCP",
            interfaces: [
              { name: "eth0", ip: "192.168.10.2/24", vlan: 10, description: "DHCP & DNS" },
            ],
          },
        },
        {
          id: "sb-pc-1",
          type: "pc",
          vendor: "generic",
          position: { x: 430, y: 420 },
          properties: {
            hostname: "PC-Lab1",
            interfaces: [
              { name: "eth0", ip: "192.168.10.11/24", vlan: 10, description: "Client VLAN 10" },
            ],
          },
        },
      ],
      edges: [
        {
          id: "sb-edge-1",
          source: "sb-router-1",
          target: "sb-switch-1",
          sourceInterface: "ether1",
          targetInterface: "Gi0/1",
          linkType: "ethernet",
        },
        {
          id: "sb-edge-2",
          source: "sb-switch-1",
          target: "sb-server-1",
          sourceInterface: "Gi0/2",
          targetInterface: "eth0",
          linkType: "ethernet",
        },
        {
          id: "sb-edge-3",
          source: "sb-switch-1",
          target: "sb-pc-1",
          sourceInterface: "Gi0/3",
          targetInterface: "eth0",
          linkType: "ethernet",
        },
      ],
    },
    configs: [
      {
        nodeId: "sb-router-1",
        vendor: "mikrotik",
        generatedBy: "user",
        isValid: true,
        script: [
          "# Konfigurasi RouterOS v7 — RB-Gateway",
          "/system identity set name=\"RB-Gateway\"",
          "/interface vlan add name=vlan10 vlan-id=10 interface=ether1",
          "/ip address add address=192.168.10.1/24 interface=vlan10 comment=\"Gateway VLAN 10\"",
          "/ip firewall nat add chain=srcnat out-interface=ether2 action=masquerade",
        ].join("\n"),
      },
      {
        nodeId: "sb-switch-1",
        vendor: "cisco",
        generatedBy: "user",
        isValid: true,
        script: [
          "! Konfigurasi Catalyst IOS — SW-Core",
          "hostname SW-Core",
          "!",
          "vlan 10",
          " name LAB_DATA",
          "exit",
          "!",
          "interface GigabitEthernet0/1",
          " description Uplink ke RB-Gateway",
          " switchport trunk encapsulation dot1q",
          " switchport mode trunk",
          " switchport trunk allowed vlan 10",
          "exit",
        ].join("\n"),
      },
    ],
    updatedAt: new Date().toISOString(),
  };
}

export function loadSandboxDraft(): SandboxDraft {
  if (typeof window === "undefined") {
    return createStarterSandboxDraft();
  }
  try {
    const raw = window.localStorage.getItem(SANDBOX_STORAGE_KEY);
    if (!raw) return createStarterSandboxDraft();
    const parsed = JSON.parse(raw) as Partial<SandboxDraft> | null;
    if (
      !parsed ||
      !parsed.topology ||
      !Array.isArray(parsed.topology.nodes) ||
      !Array.isArray(parsed.topology.edges)
    ) {
      return createStarterSandboxDraft();
    }
    return {
      name:
        typeof parsed.name === "string" && parsed.name.trim().length > 0
          ? parsed.name.trim().slice(0, 120)
          : "Lab Topologi Sandbox",
      topology: {
        nodes: parsed.topology.nodes,
        edges: parsed.topology.edges,
      },
      configs: Array.isArray(parsed.configs) ? parsed.configs : [],
      updatedAt:
        typeof parsed.updatedAt === "string" ? parsed.updatedAt : new Date().toISOString(),
    };
  } catch {
    return createStarterSandboxDraft();
  }
}

export function saveSandboxDraft(draft: SandboxDraft): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SANDBOX_STORAGE_KEY, JSON.stringify(draft));
  } catch {
    /* abaikan jika storage penuh atau diblokir */
  }
}

export function resetSandboxDraft(): SandboxDraft {
  const starter = createStarterSandboxDraft();
  saveSandboxDraft(starter);
  return starter;
}

export function clearSandboxDraft(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(SANDBOX_STORAGE_KEY);
  } catch {
    /* abaikan */
  }
}

export function setPendingSandboxAction(action: "save" | "ai" | null): void {
  if (typeof window === "undefined") return;
  try {
    if (!action) {
      window.localStorage.removeItem(SANDBOX_PENDING_ACTION_KEY);
    } else {
      window.localStorage.setItem(SANDBOX_PENDING_ACTION_KEY, action);
    }
  } catch {
    /* abaikan */
  }
}

export function consumePendingSandboxAction(): "save" | "ai" | null {
  if (typeof window === "undefined") return null;
  try {
    const val = window.localStorage.getItem(SANDBOX_PENDING_ACTION_KEY);
    window.localStorage.removeItem(SANDBOX_PENDING_ACTION_KEY);
    return val === "save" || val === "ai" ? val : null;
  } catch {
    return null;
  }
}
