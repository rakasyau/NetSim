import type { DeviceType } from "@/lib/device-catalog";
import { parseIPv4Cidr } from "@/lib/topology-validation";

/* ============================================================
 * templates.ts — Template konfigurasi siap pakai per vendor & tipe.
 * Dipakai di Config Editor: pilih template → sesuaikan ke node.
 * ============================================================ */

export type TemplateNodeContext = {
  hostname?: string;
  type?: DeviceType;
  interfaces?: { name: string; ip: string; vlan?: number | null }[];
};

export type ConfigTemplate = {
  id: string;
  name: string;
  vendor: "mikrotik" | "cisco" | "linux";
  artifactKind: "routeros" | "cisco-ios" | "netplan" | "isc-dhcp" | "systemd-resolved";
  allowedTypes?: DeviceType[];
  description: string;
  script: string;
  buildScript: (node?: TemplateNodeContext, nodeIndex?: number) => string;
};

type SubnetMeta = {
  ip: string;
  prefix: number;
  mask: string;
  wildcard: string;
  network: string;
  gatewaySuggestion: string;
  poolStart: string;
  poolEnd: string;
};

function intToIp(num: number): string {
  return [
    (num >>> 24) & 255,
    (num >>> 16) & 255,
    (num >>> 8) & 255,
    num & 255,
  ].join(".");
}

function deriveSubnetMeta(rawIp: string | undefined): SubnetMeta | null {
  if (!rawIp) return null;
  const parsed = parseIPv4Cidr(rawIp);
  if (!parsed || parsed.kind !== "static" || !parsed.ip || parsed.ipInt === undefined) {
    return null;
  }
  const prefix = parsed.prefix ?? 24;
  const maskInt = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const wildcardInt = ~maskInt >>> 0;
  const networkInt = (parsed.ipInt & maskInt) >>> 0;
  const broadcastInt = (networkInt | wildcardInt) >>> 0;
  const firstHostInt = prefix <= 30 ? (networkInt + 1) >>> 0 : networkInt;
  const lastHostInt = prefix <= 30 ? (broadcastInt - 1) >>> 0 : broadcastInt;
  const poolStartInt = Math.min(lastHostInt, (firstHostInt + 99) >>> 0);
  const poolEndInt = Math.max(poolStartInt, Math.min(lastHostInt, (firstHostInt + 199) >>> 0));

  return {
    ip: parsed.ip,
    prefix,
    mask: intToIp(maskInt),
    wildcard: intToIp(wildcardInt),
    network: intToIp(networkInt),
    gatewaySuggestion: intToIp(firstHostInt),
    poolStart: intToIp(poolStartInt),
    poolEnd: intToIp(poolEndInt),
  };
}

function firstStaticInterface(node?: TemplateNodeContext) {
  return (node?.interfaces ?? []).find((i) => {
    const parsed = parseIPv4Cidr(i.ip);
    return parsed?.kind === "static";
  });
}

function buildMikrotikDhcp(node?: TemplateNodeContext): string {
  const ifaces = node?.interfaces ?? [];
  const lanIf = ifaces[1]?.name ?? ifaces[0]?.name ?? "ether2";
  const meta = deriveSubnetMeta(ifaces[1]?.ip || ifaces[0]?.ip) ?? {
    ip: "192.168.10.1",
    prefix: 24,
    mask: "255.255.255.0",
    wildcard: "0.0.0.255",
    network: "192.168.10.0",
    gatewaySuggestion: "192.168.10.1",
    poolStart: "192.168.10.100",
    poolEnd: "192.168.10.200",
  };

  return `# DHCP Server untuk LAN (${node?.hostname ?? "Router"})
/ip address
add address=${meta.ip}/${meta.prefix} interface=${lanIf}

/ip pool
add name=dhcp-pool ranges=${meta.poolStart}-${meta.poolEnd}

/ip dhcp-server
add address-pool=dhcp-pool interface=${lanIf} name=dhcp1

/ip dhcp-server network
add address=${meta.network}/${meta.prefix} gateway=${meta.ip} dns-server=${meta.ip}

# DNS forwarder
/ip dns
set allow-remote-requests=yes`;
}

function buildMikrotikNat(node?: TemplateNodeContext): string {
  const wanIf = node?.interfaces?.[0]?.name ?? "ether1";
  const lanIf = node?.interfaces?.[1]?.name ?? "ether2";
  return `# NAT Masquerade (internet sharing — ${node?.hostname ?? "Router"})
/ip firewall nat
add chain=srcnat out-interface=${wanIf} action=masquerade

# Rule dasar: izinkan established/related dari LAN (${lanIf}) & blokir input tak diizinkan dari WAN
/ip firewall filter
add chain=input connection-state=established,related action=accept
add chain=input in-interface=${lanIf} action=accept
add chain=input in-interface=${wanIf} action=drop`;
}

function buildMikrotikOspf(node?: TemplateNodeContext, nodeIndex = 0): string {
  const staticIface = firstStaticInterface(node);
  const firstMeta = deriveSubnetMeta(staticIface?.ip);
  const routerId = firstMeta?.ip ?? `10.255.255.${Math.max(1, (nodeIndex % 250) + 1)}`;
  const networks = (node?.interfaces ?? [])
    .map((i) => deriveSubnetMeta(i.ip))
    .filter((m): m is SubnetMeta => m !== null)
    .map((m) => `add networks=${m.network}/${m.prefix} area=backbone`);

  const templateLines =
    networks.length > 0
      ? [...new Set(networks)].join("\n")
      : `add networks=10.0.0.0/30 area=backbone\nadd networks=192.168.10.0/24 area=backbone`;

  return `# OSPF Single Area v7 (backbone — ${node?.hostname ?? "Router"})
/routing ospf instance
add name=ospf1 router-id=${routerId}

/routing ospf area
add instance=ospf1 name=backbone area-id=0.0.0.0

/routing ospf interface-template
${templateLines}`;
}

function buildMikrotikStaticRoute(node?: TemplateNodeContext): string {
  const wanIf = node?.interfaces?.[0]?.name ?? "ether1";
  const wanMeta = deriveSubnetMeta(node?.interfaces?.[0]?.ip);
  const nextHop = wanMeta ? wanMeta.gatewaySuggestion : wanIf;
  return `# Static route (${node?.hostname ?? "Router"})
/ip route
add dst-address=10.10.20.0/24 gateway=${nextHop}
add dst-address=0.0.0.0/0 gateway=${wanIf}`;
}

function buildMikrotikVlan(node?: TemplateNodeContext): string {
  const ifaces = node?.interfaces ?? [];
  const trunkIf = ifaces[0]?.name ?? "ether1";
  const access10 = ifaces[1]?.name ?? "ether2";
  const access20 = ifaces[2]?.name ?? "ether3";

  return `# RouterOS v7 Bridge VLAN Filtering (${node?.hostname ?? "Router"})
# 1. Buat bridge dengan vlan-filtering=no terlebih dahulu agar akses tidak terputus
/interface bridge
add name=bridge-local vlan-filtering=no

# 2. Daftarkan HANYA port fisik ke bridge (JANGAN masukkan interface VLAN ke bridge port)
/interface bridge port
add bridge=bridge-local interface=${trunkIf} frame-types=admit-only-vlan-tagged
add bridge=bridge-local interface=${access10} pvid=10 frame-types=admit-only-untagged-and-priority-tagged
add bridge=bridge-local interface=${access20} pvid=20 frame-types=admit-only-untagged-and-priority-tagged

# 3. Petakan port tagged & untagged per VLAN
/interface bridge vlan
add bridge=bridge-local tagged=bridge-local,${trunkIf} untagged=${access10} vlan-ids=10
add bridge=bridge-local tagged=bridge-local,${trunkIf} untagged=${access20} vlan-ids=20

# 4. Interface SVI VLAN di atas bridge-local + alamat gateway
/interface vlan
add name=vlan10 vlan-id=10 interface=bridge-local
add name=vlan20 vlan-id=20 interface=bridge-local

/ip address
add address=10.10.10.1/24 interface=vlan10
add address=10.10.20.1/24 interface=vlan20

# 5. Aktifkan VLAN filtering di langkah paling akhir
/interface bridge
set bridge-local vlan-filtering=yes`;
}

function buildCiscoVlan(node?: TemplateNodeContext): string {
  const ifaces = node?.interfaces ?? [];
  const p1 = ifaces[0]?.name ?? "Gi0/1";
  const p2 = ifaces[1]?.name ?? "Gi0/2";
  const trunk = ifaces[2]?.name ?? "Gi0/3";
  const mgmtMeta = deriveSubnetMeta(ifaces[0]?.ip) ?? {
    ip: "10.10.10.2",
    mask: "255.255.255.0",
    gatewaySuggestion: "10.10.10.1",
    prefix: 24,
    wildcard: "0.0.0.255",
    network: "10.10.10.0",
    poolStart: "",
    poolEnd: "",
  };

  return `! VLAN Layer-2 untuk Switch Cisco 2960 (${node?.hostname ?? "SW-1"})
hostname ${node?.hostname ?? "SW-1"}
vlan 10
 name HR
!
vlan 20
 name IT
!
! Access ports
interface ${p1}
 switchport mode access
 switchport access vlan 10
 spanning-tree portfast
 no shutdown
!
interface ${p2}
 switchport mode access
 switchport access vlan 20
 spanning-tree portfast
 no shutdown
!
! Trunk ke Router / Core Switch
interface ${trunk}
 switchport mode trunk
 switchport trunk allowed vlan 10,20
 no shutdown
!
! Satu SVI manajemen (Catalyst 2960 L2)
interface Vlan10
 ip address ${mgmtMeta.ip} ${mgmtMeta.mask}
 no shutdown
!
ip default-gateway ${mgmtMeta.gatewaySuggestion}`;
}

function buildCiscoOspf(node?: TemplateNodeContext, nodeIndex = 0): string {
  const staticIf = firstStaticInterface(node);
  const ifName = staticIf?.name ?? node?.interfaces?.[0]?.name ?? "Gi0/0";
  const meta = deriveSubnetMeta(staticIf?.ip) ?? {
    ip: `10.0.0.${(nodeIndex % 250) + 1}`,
    prefix: 30,
    mask: "255.255.255.252",
    wildcard: "0.0.0.3",
    network: "10.0.0.0",
    gatewaySuggestion: "10.0.0.1",
    poolStart: "",
    poolEnd: "",
  };

  return `! OSPF Area 0 (Router Cisco IOS — ${node?.hostname ?? "R1"})
hostname ${node?.hostname ?? "R1"}
interface ${ifName}
 ip address ${meta.ip} ${meta.mask}
 no shutdown
!
router ospf 1
 router-id ${meta.ip}
 network ${meta.network} ${meta.wildcard} area 0`;
}

function buildCiscoSsh(node?: TemplateNodeContext): string {
  const host = (node?.hostname ?? "SW-1").replace(/\s+/g, "-");
  return `! SSH v2 & AAA Dasar (${host})
! PERINGATAN: Ganti placeholder <GANTI_PASSWORD_SSH_KUAT> sebelum menerapkan atau mengekspor.
hostname ${host}
ip domain-name netsim.local
crypto key generate rsa modulus 2048
username netadmin privilege 1 secret <GANTI_PASSWORD_SSH_KUAT>
enable secret <GANTI_ENABLE_SECRET_KUAT>
!
line vty 0 4
 login local
 transport input ssh
!
ip ssh version 2`;
}

function buildLinuxNetplan(node?: TemplateNodeContext): string {
  const targetIf = firstStaticInterface(node) ?? node?.interfaces?.[0];
  const ifName = targetIf?.name ?? "eth0";
  const meta = deriveSubnetMeta(targetIf?.ip);
  const address = meta ? `${meta.ip}/${meta.prefix}` : "192.168.1.10/24";
  const via = meta ? meta.gatewaySuggestion : "192.168.1.1";

  return `# /etc/netplan/01-netcfg.yaml (${node?.hostname ?? "SRV-1"})
network:
  version: 2
  ethernets:
    ${ifName}:
      addresses:
        - ${address}
      routes:
        - to: default
          via: ${via}
      nameservers:
        addresses:
          - 8.8.8.8
          - 1.1.1.1`;
}

function buildLinuxDhcp(node?: TemplateNodeContext): string {
  const targetIf = firstStaticInterface(node);
  const meta = deriveSubnetMeta(targetIf?.ip) ?? {
    ip: "192.168.1.1",
    prefix: 24,
    mask: "255.255.255.0",
    wildcard: "0.0.0.255",
    network: "192.168.1.0",
    gatewaySuggestion: "192.168.1.1",
    poolStart: "192.168.1.100",
    poolEnd: "192.168.1.200",
  };
  return `# /etc/dhcp/dhcpd.conf (${node?.hostname ?? "SRV-DHCP"})
subnet ${meta.network} netmask ${meta.mask} {
  range ${meta.poolStart} ${meta.poolEnd};
  option routers ${meta.gatewaySuggestion};
  option domain-name-servers 8.8.8.8, 1.1.1.1;
  default-lease-time 600;
  max-lease-time 7200;
}

# Aktifkan interface di /etc/default/isc-dhcp-server:
# INTERFACESv4="${targetIf?.name ?? "eth0"}"
# systemctl enable --now isc-dhcp-server`;
}

function buildLinuxDnsStub(node?: TemplateNodeContext): string {
  return `# /etc/systemd/resolved.conf (${node?.hostname ?? "SRV-DNS"})
[Resolve]
DNS=8.8.8.8 1.1.1.1
FallbackDNS=1.1.1.1
Domains=~.
DNSSEC=allow-downgrade

# systemctl restart systemd-resolved`;
}

export const CONFIG_TEMPLATES: ConfigTemplate[] = [
  /* ---------------- Mikrotik (RouterOS v7) ---------------- */
  {
    id: "mikrotik-dhcp-server",
    name: "DHCP Server",
    vendor: "mikrotik",
    artifactKind: "routeros",
    description: "IP interface LAN + DHCP pool + gateway + DNS forwarder",
    script: buildMikrotikDhcp(),
    buildScript: buildMikrotikDhcp,
  },
  {
    id: "mikrotik-nat",
    name: "NAT Masquerade",
    vendor: "mikrotik",
    artifactKind: "routeros",
    description: "NAT masquerade internet & filter dasar untuk LAN/WAN",
    script: buildMikrotikNat(),
    buildScript: buildMikrotikNat,
  },
  {
    id: "mikrotik-ospf",
    name: "OSPF Single Area",
    vendor: "mikrotik",
    artifactKind: "routeros",
    description: "OSPF v7 area 0 dengan router-id & subnet dari interface node",
    script: buildMikrotikOspf(),
    buildScript: buildMikrotikOspf,
  },
  {
    id: "mikrotik-static-route",
    name: "Static Route",
    vendor: "mikrotik",
    artifactKind: "routeros",
    description: "Route statis & default gateway dari interface WAN",
    script: buildMikrotikStaticRoute(),
    buildScript: buildMikrotikStaticRoute,
  },
  {
    id: "mikrotik-vlan",
    name: "VLAN di Bridge",
    vendor: "mikrotik",
    artifactKind: "routeros",
    description: "RouterOS v7 Bridge VLAN Filtering aman (access port terpisah & trunk)",
    script: buildMikrotikVlan(),
    buildScript: buildMikrotikVlan,
  },

  /* ---------------- Cisco (IOS) ---------------- */
  {
    id: "cisco-vlan",
    name: "VLAN + Access/Trunk",
    vendor: "cisco",
    artifactKind: "cisco-ios",
    allowedTypes: ["switch", "router"],
    description: "VLAN 10 & 20, port access/trunk, dan SVI manajemen Catalyst 2960",
    script: buildCiscoVlan(),
    buildScript: buildCiscoVlan,
  },
  {
    id: "cisco-ospf",
    name: "OSPF Area 0",
    vendor: "cisco",
    artifactKind: "cisco-ios",
    allowedTypes: ["router", "firewall"],
    description: "OSPF Area 0 khusus perangkat routing L3 (bukan switch L2)",
    script: buildCiscoOspf(),
    buildScript: buildCiscoOspf,
  },
  {
    id: "cisco-ssh",
    name: "SSH + AAA Dasar",
    vendor: "cisco",
    artifactKind: "cisco-ios",
    description: "Aktifkan SSH v2 dengan placeholder kredensial aman",
    script: buildCiscoSsh(),
    buildScript: buildCiscoSsh,
  },

  /* ---------------- Linux (netplan/systemd) ---------------- */
  {
    id: "linux-static-netplan",
    name: "Netplan Static IP",
    vendor: "linux",
    artifactKind: "netplan",
    description: "Konfigurasi IP statis Netplan YAML sesuai interface node",
    script: buildLinuxNetplan(),
    buildScript: buildLinuxNetplan,
  },
  {
    id: "linux-dhcp-server",
    name: "ISC DHCP Server",
    vendor: "linux",
    artifactKind: "isc-dhcp",
    description: "DHCP server (/etc/dhcp/dhcpd.conf)",
    script: buildLinuxDhcp(),
    buildScript: buildLinuxDhcp,
  },
  {
    id: "linux-dns-stub",
    name: "systemd-resolved Stub",
    vendor: "linux",
    artifactKind: "systemd-resolved",
    description: "DNS stub + forwarder (/etc/systemd/resolved.conf)",
    script: buildLinuxDnsStub(),
    buildScript: buildLinuxDnsStub,
  },
];

export function templatesForNode(vendor: string, type?: DeviceType): ConfigTemplate[] {
  return CONFIG_TEMPLATES.filter((t) => {
    if (t.vendor !== vendor) return false;
    if (type && t.allowedTypes && !t.allowedTypes.includes(type)) return false;
    return true;
  });
}

export function templatesForVendor(vendor: string): ConfigTemplate[] {
  return templatesForNode(vendor);
}
