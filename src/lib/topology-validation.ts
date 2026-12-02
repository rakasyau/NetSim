/* ---------------------------------------------------------
 * Validasi topologi — berjalan otomatis di editor & server.
 * Output: daftar warning ber-Bahasa Indonesia + parser IP/CIDR.
 * ------------------------------------------------------- */
import type { FlowEdge, FlowNode } from "@/lib/topology-types";

export type ValidationWarning = {
  level: "error" | "warning" | "info";
  message: string;
};

export type ParsedIPv4Cidr = {
  kind: "empty" | "dhcp" | "static";
  ip?: string;
  ipInt?: number;
  prefix?: number;
  networkInt?: number;
  broadcastInt?: number;
  cidr?: string;
};

/** Parse dan validasi IPv4/CIDR atau 'dhcp' */
export function parseIPv4Cidr(raw: string): ParsedIPv4Cidr | null {
  const trimmed = raw.trim();
  if (!trimmed) return { kind: "empty" };
  if (trimmed.toLowerCase() === "dhcp") return { kind: "dhcp" };

  const match = trimmed.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/(\d{1,2}))?$/);
  if (!match) return null;

  const octets = [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])];
  if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) {
    return null;
  }

  const prefix = match[5] !== undefined ? Number(match[5]) : 32;
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) {
    return null;
  }

  const ipInt =
    ((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const networkInt = (ipInt & mask) >>> 0;
  const broadcastInt = (networkInt | (~mask >>> 0)) >>> 0;

  // Untuk subnet normal (/1..30), alamat host tidak boleh jatuh tepat di network/broadcast
  if (prefix >= 1 && prefix <= 30) {
    if (ipInt === networkInt || ipInt === broadcastInt) {
      return null;
    }
  }

  const ip = octets.join(".");
  return {
    kind: "static",
    ip,
    ipInt,
    prefix,
    networkInt,
    broadcastInt,
    cidr: match[5] !== undefined ? `${ip}/${prefix}` : ip,
  };
}

/** Scan IP duplikat berdasarkan alamat IP host (tanpa tergantung panjang prefix) per segmen VLAN */
export function findDuplicateIPs(nodes: FlowNode[]) {
  const seen = new Map<string, string[]>();
  for (const node of nodes) {
    for (const iface of node.data.interfaces) {
      const raw = iface.ip.trim();
      if (!raw) continue;
      const parsed = parseIPv4Cidr(raw);
      if (!parsed || parsed.kind !== "static" || !parsed.ip) continue;
      const vlanKey = iface.vlan ?? "untagged";
      const conflictKey = `${parsed.ip}@${vlanKey}`;
      const hosts = seen.get(conflictKey) ?? [];
      hosts.push(`${node.data.hostname}:${iface.name}`);
      seen.set(conflictKey, hosts);
    }
  }
  return [...seen.entries()]
    .filter(([, hosts]) => hosts.length > 1)
    .map(([key, hosts]) => {
      const [ip, vlan] = key.split("@");
      const label = vlan === "untagged" ? ip : `${ip} (VLAN ${vlan})`;
      return [label, hosts] as const;
    });
}

const L3_CLI_TYPES = new Set(["router", "firewall", "server"]);

export function validateTopology(nodes: FlowNode[], edges: FlowEdge[]): ValidationWarning[] {
  const warnings: ValidationWarning[] = [];
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));

  // 1. Validasi format IP/CIDR per interface
  for (const node of nodes) {
    for (const iface of node.data.interfaces) {
      const raw = iface.ip.trim();
      if (!raw) continue;
      const parsed = parseIPv4Cidr(raw);
      if (!parsed) {
        warnings.push({
          level: "error",
          message: `${node.data.hostname}:${iface.name} memakai format IP/CIDR tidak valid (${raw})`,
        });
      }
    }
  }

  // 2. IP konflik (normalisasi IP host + segmen VLAN)
  for (const [ipLabel, hosts] of findDuplicateIPs(nodes)) {
    warnings.push({
      level: "error",
      message: `IP konflik: ${ipLabel} dipakai ${hosts.join(" & ")}`,
    });
  }

  // 3. Perangkat L3 ber-CLI (router/firewall/server) tanpa interface atau tanpa satu pun IP
  //    Switch L2, AP, dan endpoint tidak diberi peringatan port akses kosong.
  for (const node of nodes) {
    if (!L3_CLI_TYPES.has(node.data.type)) continue;
    if (node.data.interfaces.length === 0) {
      warnings.push({
        level: "warning",
        message: `${node.data.hostname} tidak memiliki interface sama sekali`,
      });
      continue;
    }
    const hasConfiguredIp = node.data.interfaces.some((i) => i.ip.trim().length > 0);
    if (!hasConfiguredIp) {
      warnings.push({
        level: "warning",
        message: `${node.data.hostname} belum memiliki alamat IP pada interface mana pun`,
      });
    }
  }

  // 4. Edge yang menunjuk node hilang + kecocokan subnet L3 langsung
  for (const edge of edges) {
    const src = nodeMap.get(edge.source);
    const dst = nodeMap.get(edge.target);
    if (!src || !dst) {
      warnings.push({
        level: "error",
        message: `Kabel ${edge.id} terhubung ke perangkat yang sudah dihapus`,
      });
      continue;
    }

    const srcIfName =
      edge.data?.sourceInterface ?? edge.sourceHandle?.replace(/^source-/, "");
    const dstIfName =
      edge.data?.targetInterface ?? edge.targetHandle?.replace(/^target-/, "");
    const srcIf = src.data.interfaces.find((i) => i.name === srcIfName);
    const dstIf = dst.data.interfaces.find((i) => i.name === dstIfName);
    if (srcIf && dstIf) {
      const pSrc = parseIPv4Cidr(srcIf.ip);
      const pDst = parseIPv4Cidr(dstIf.ip);
      if (
        pSrc?.kind === "static" &&
        pDst?.kind === "static" &&
        pSrc.networkInt !== undefined &&
        pDst.networkInt !== undefined &&
        pSrc.prefix !== undefined &&
        pDst.prefix !== undefined &&
        (srcIf.vlan ?? null) === (dstIf.vlan ?? null)
      ) {
        const sameSubnet =
          pSrc.prefix === pDst.prefix && pSrc.networkInt === pDst.networkInt;
        if (!sameSubnet) {
          warnings.push({
            level: "warning",
            message: `Subnet tidak cocok antara ${src.data.hostname}:${srcIf.name} (${pSrc.cidr}) dan ${dst.data.hostname}:${dstIf.name} (${pDst.cidr})`,
          });
        }
      }
    }
  }

  // 5. Node terisolasi (tanpa kabel) — hanya info untuk node ber-CLI
  const connected = new Set<string>();
  for (const edge of edges) {
    connected.add(edge.source);
    connected.add(edge.target);
  }
  for (const node of nodes) {
    if (!connected.has(node.id) && ["router", "switch", "server", "firewall"].includes(node.data.type)) {
      warnings.push({
        level: "info",
        message: `${node.data.hostname} belum terhubung kabel apa pun`,
      });
    }
  }

  return warnings;
}
