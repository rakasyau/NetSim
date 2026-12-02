/* ============================================================
 * linters.ts — linting sintaks per vendor & jenis artefak.
 * Dipakai di generate-config route, export ZIP, dan Config Editor.
 * ============================================================ */

export type LintResult = {
  isValid: boolean;
  issues: string[];
  placeholders: string[];
};

export type ArtifactMeta = {
  ext: string;
  subdir: string;
  label: string;
};

/** Node yang tidak butuh config CLI */
const NO_CONFIG_TYPES = new Set(["pc", "laptop", "ap", "cloud", "printer"]);

const PLACEHOLDER_REGEX = /<GANTI_[A-Z0-9_]+>/g;

export function hasUnresolvedPlaceholders(script: string): string[] {
  const matches = script.match(PLACEHOLDER_REGEX);
  return matches ? [...new Set(matches)] : [];
}

const ROUTEROS_TOP_MENUS = new Set([
  "/interface",
  "/ip",
  "/ipv6",
  "/routing",
  "/system",
  "/mpls",
  "/ppp",
  "/queue",
  "/tool",
  "/user",
  "/port",
  "/certificate",
  "/snmp",
  "/radius",
  "/disk",
  "/file",
]);

const CISCO_TOP_PREFIXES = [
  "hostname ",
  "ip ",
  "ipv6 ",
  "interface ",
  "vlan ",
  "router ",
  "line ",
  "crypto ",
  "username ",
  "enable ",
  "service ",
  "no ",
  "banner ",
  "spanning-tree ",
  "access-list ",
  "snmp-server ",
  "ntp ",
  "logging ",
  "aaa ",
  "exit",
  "end",
];

function hasBalancedQuotes(text: string): boolean {
  let inQuotes = false;
  let escaped = false;
  for (const ch of text) {
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inQuotes = !inQuotes;
    }
  }
  return !inQuotes;
}

export function detectLinuxArtifactKind(
  script: string
): "netplan" | "isc-dhcp" | "systemd-resolved" | "unknown" {
  const lines = script
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
  if (lines.some((l) => /^\[Resolve\]$/i.test(l))) {
    return "systemd-resolved";
  }
  if (lines.some((l) => /^subnet\s+\d+\.\d+\.\d+\.\d+\s+netmask\s+\d+\.\d+\.\d+\.\d+/i.test(l))) {
    return "isc-dhcp";
  }
  if (lines.some((l) => /^network:\s*$/.test(l) || l.startsWith("network:"))) {
    return "netplan";
  }
  return "unknown";
}

export function lintConfig(
  node: { type: string; vendor: string } | undefined,
  script: string
): LintResult {
  const issues: string[] = [];
  if (!node) {
    return { isValid: false, issues: ["Node tidak ditemukan."], placeholders: [] };
  }
  if (NO_CONFIG_TYPES.has(node.type)) {
    return { isValid: true, issues: [], placeholders: [] };
  }
  if (!script || script.trim().length === 0) {
    return { isValid: false, issues: ["Script kosong."], placeholders: [] };
  }

  const placeholders = hasUnresolvedPlaceholders(script);
  const rawLines = script.split(/\r?\n/);
  const lines = rawLines
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#") && !l.startsWith("!"));

  if (lines.length === 0) {
    return {
      isValid: false,
      issues: ["Script hanya berisi komentar tanpa perintah aktif."],
      placeholders,
    };
  }

  switch (node.vendor) {
    case "mikrotik": {
      const menuLines = lines.filter((l) => l.startsWith("/"));
      if (menuLines.length === 0) {
        issues.push("Tidak ada baris menu RouterOS yang diawali '/'.");
      } else {
        const hasValidMenu = menuLines.some((l) => {
          const root = `/${l.slice(1).split(/[\s/]+/)[0]?.toLowerCase() ?? ""}`;
          return ROUTEROS_TOP_MENUS.has(root);
        });
        if (!hasValidMenu) {
          issues.push("Menu RouterOS tidak dikenali (mis. /ip, /interface, /routing).");
        }
      }
      if (!hasBalancedQuotes(script)) {
        issues.push("Tanda kutip ganda pada script RouterOS tidak seimbang.");
      }
      break;
    }
    case "cisco": {
      const invalidLine = rawLines.find((raw) => {
        const t = raw.trim();
        if (!t || t.startsWith("!")) return false;
        const isIndented = /^\s+/.test(raw);
        if (isIndented) return false;
        const lower = t.toLowerCase();
        return !CISCO_TOP_PREFIXES.some((prefix) =>
          prefix.endsWith(" ") ? lower.startsWith(prefix) : lower === prefix
        );
      });
      if (invalidLine) {
        issues.push(`Baris IOS tidak dikenali di level global: "${invalidLine.trim().slice(0, 40)}"`);
      }
      break;
    }
    case "linux": {
      const kind = detectLinuxArtifactKind(script);
      if (kind === "netplan") {
        if (rawLines.some((l) => /^\t+/.test(l))) {
          issues.push("Netplan YAML tidak boleh memakai karakter tab untuk indentasi.");
        }
        if (!lines.some((l) => /^version:\s*2\b/.test(l))) {
          issues.push("Netplan YAML memerlukan deklarasi 'version: 2'.");
        }
        const badYaml = lines.find(
          (l) => !/^[a-zA-Z0-9_-]+:\s*(.*)?$/.test(l) && !/^-\s+.+$/.test(l)
        );
        if (badYaml) {
          issues.push(`Baris YAML netplan tidak valid: "${badYaml.slice(0, 40)}"`);
        }
      } else if (kind === "isc-dhcp") {
        let depth = 0;
        for (const ch of script) {
          if (ch === "{") depth += 1;
          else if (ch === "}") depth -= 1;
          if (depth < 0) break;
        }
        if (depth !== 0) {
          issues.push("Blok kurung kurawal '{ ... }' pada konfigurasi ISC DHCP tidak seimbang.");
        }
      } else if (kind === "systemd-resolved") {
        const hasKeyVal = lines.some((l) => /^[A-Za-z0-9_]+=.*$/.test(l));
        if (!hasKeyVal) {
          issues.push("Konfigurasi systemd-resolved harus berisi pasangan Key=Value.");
        }
      } else {
        issues.push(
          "Format Linux tidak dikenali (gunakan Netplan YAML, ISC DHCP dhcpd.conf, atau systemd-resolved)."
        );
      }
      break;
    }
    default:
      break;
  }

  return { isValid: issues.length === 0, issues, placeholders };
}

/** Metadata artefak ekspor akurat berdasarkan vendor & isi script */
export function scriptArtifactMeta(vendor: string, script: string): ArtifactMeta {
  switch (vendor) {
    case "mikrotik":
      return { ext: "rsc", subdir: "configs/mikrotik", label: "RouterOS (.rsc)" };
    case "cisco":
      return { ext: "cfg", subdir: "configs/cisco", label: "Cisco IOS (.cfg)" };
    case "linux": {
      const kind = detectLinuxArtifactKind(script);
      if (kind === "isc-dhcp") {
        return { ext: "conf", subdir: "configs/linux", label: "ISC DHCP (.conf)" };
      }
      if (kind === "systemd-resolved") {
        return { ext: "conf", subdir: "configs/linux", label: "systemd-resolved (.conf)" };
      }
      return { ext: "yaml", subdir: "configs/linux", label: "Netplan YAML (.yaml)" };
    }
    default:
      return { ext: "txt", subdir: "configs/other", label: "Text (.txt)" };
  }
}

/** Ekstensi file export per vendor (kompatibel mundur) */
export function scriptExtension(vendor: string, script = ""): string {
  return scriptArtifactMeta(vendor, script).ext;
}
