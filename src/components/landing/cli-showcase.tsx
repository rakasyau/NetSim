"use client";

import { useId, useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "@/components/icons";

const examples = [
  {
    vendor: "MikroTik RouterOS", file: "RB-Gateway.rsc", color: "text-mikrotik",
    code: [
      "# Gateway untuk jaringan lab",
      "/system identity",
      "set name=RB-Gateway",
      "",
      "/ip address",
      "add address=192.168.10.1/24 interface=ether2",
    ],
  },
  {
    vendor: "Cisco IOS", file: "SW-Core.cfg", color: "text-cisco",
    code: [
      "! Port akses untuk jaringan lab",
      "hostname SW-Core",
      "vlan 10",
      " name LAB",
      "exit",
      "interface GigabitEthernet0/2",
      " switchport mode access",
      " switchport access vlan 10",
    ],
  },
  {
    vendor: "Linux Netplan", file: "SRV-DHCP.yaml", color: "text-linux",
    code: [
      "# Alamat statis untuk server lab",
      "network:",
      "  version: 2",
      "  ethernets:",
      "    eth0:",
      "      addresses: [192.168.10.2/24]",
      "      routes:",
      "        - to: default",
      "          via: 192.168.10.1",
    ],
  },
];

export function CliShowcase() {
  const [selected, setSelected] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const id = useId();

  function navigateTabs(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const destinations: Record<string, number> = {
      ArrowRight: (index + 1) % examples.length,
      ArrowLeft: (index + examples.length - 1) % examples.length,
      Home: 0,
      End: examples.length - 1,
    };
    const next = destinations[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setSelected(next);
    tabs.current[next]?.focus();
  }

  return (
    <section id="cli" aria-labelledby="cli-title" className="mx-auto grid max-w-[1220px] scroll-mt-24 items-center gap-8 px-5 py-16 sm:px-8 lg:grid-cols-[0.8fr_1.2fr] lg:gap-20 lg:py-24">
      <div>
        <h2 id="cli-title" className="max-w-sm text-balance text-3xl font-semibold tracking-[-0.03em] sm:text-4xl">Uji konfigurasi sebelum ekspor.</h2>
        <p className="mt-4 leading-7 text-secondary">Validasi berjalan saat kamu menyusun jaringan. NetSim mendeteksi IP yang bertabrakan meski panjang prefix berbeda, serta memeriksa konfigurasi port switch Layer 2.</p>
        <p className="mt-3 leading-7 text-secondary">Linter memeriksa sintaks RouterOS, Cisco IOS, dan Netplan. Ekspor diblokir jika kredensial masih memakai placeholder seperti <code className="break-all text-xs text-primary">&lt;GANTI_PASSWORD_SSH_KUAT&gt;</code>.</p>
      </div>
      <div className="min-w-0 overflow-hidden rounded-xl border border-border-muted bg-surface">
        <div role="tablist" aria-label="Contoh konfigurasi per vendor" className="grid grid-cols-3 gap-1 bg-surface-2 p-1.5">
          {examples.map((item, i) => (
            <button
              key={item.vendor}
              ref={(button) => { tabs.current[i] = button; }}
              type="button"
              role="tab"
              id={id + "-tab-" + i}
              aria-selected={selected === i}
              aria-controls={id + "-panel-" + i}
              tabIndex={selected === i ? 0 : -1}
              onClick={() => setSelected(i)}
              onKeyDown={(e) => navigateTabs(e, i)}
              className={`cursor-pointer rounded-md px-1.5 py-2.5 text-xs font-semibold sm:text-sm ${selected === i ? "bg-bg text-primary" : "text-secondary hover:text-primary"}`}
            >{item.vendor}</button>
          ))}
        </div>
        {examples.map((item, i) => (
          <div key={item.file} role="tabpanel" id={id + "-panel-" + i} aria-labelledby={id + "-tab-" + i} hidden={selected !== i} tabIndex={0}>
            <div className="flex items-center justify-between gap-2 border-b border-border-soft px-4 py-3 sm:px-5">
              <span className="flex items-center gap-2 font-mono text-xs text-secondary"><Icon name="terminal" size={16} />{item.file}</span>
              <span className="flex items-center gap-1.5 rounded-md bg-emerald/10 px-2 py-1 text-[11px] font-semibold text-emerald"><Icon name="checkCircle" size={13} />Sintaks OK</span>
            </div>
            <pre className="min-h-64 overflow-x-auto bg-[#101417] px-4 py-5 font-mono text-xs leading-6 sm:px-5 sm:text-[13px]"><code>{item.code.map((line, n) => (
              <span className="block" key={n}><span aria-hidden="true" className="mr-4 inline-block w-3 select-none text-right text-dim">{n + 1}</span><span className={n === 0 ? "text-dim" : line.startsWith(" ") ? "text-primary" : item.color}>{line}</span></span>
            ))}</code></pre>
          </div>
        ))}
      </div>
    </section>
  );
}
