"use client";

import Link from "next/link";
import { useState } from "react";
import { Icon } from "@/components/icons";
import { DEVICE_CATALOG } from "@/lib/device-catalog";

const nodes = [
  { type: "router", name: "RB-Gateway", vendor: "MikroTik", detail: "192.168.10.1/24", port: "ether2", x: 21, y: 24 },
  { type: "switch", name: "SW-Core", vendor: "Cisco Catalyst", detail: "Catalyst 2960", port: "Gi0/1–Gi0/3", x: 66, y: 35 },
  { type: "server", name: "SRV-DHCP", vendor: "Ubuntu Linux", detail: "192.168.10.2/24", port: "eth0", x: 31, y: 77 },
  { type: "pc", name: "PC-Lab1", vendor: "Generik", detail: "192.168.10.11/24", port: "eth0", x: 79, y: 80 },
] as const;

export function HeroTopologyPreview() {
  const [selected, setSelected] = useState<(typeof nodes)[number]>(nodes[0]);

  return (
    <figure className="min-w-0 overflow-hidden rounded-xl border border-border-muted bg-surface shadow-[0_24px_60px_-24px_rgba(0,0,0,0.85)]">
      <figcaption className="flex flex-wrap items-center justify-between gap-2 border-b border-border-soft px-4 py-3.5 sm:px-5">
        <span className="inline-flex items-center gap-2.5 text-sm font-semibold">
          <Icon name="schema" size={17} className="text-neon" /> Lab jaringan lokal
        </span>
        <span className="inline-flex items-center gap-1.5 text-xs text-emerald">
          <Icon name="checkCircle" size={14} /> Topologi valid
        </span>
      </figcaption>

      <div role="group" aria-label="Pilih perangkat untuk melihat konfigurasinya" className="grid-bg relative isolate h-[280px] bg-[#10171b] sm:h-[300px] lg:h-[318px]">
        <svg aria-hidden="true" viewBox="0 0 1000 500" preserveAspectRatio="none" fill="none" className="pointer-events-none absolute inset-0 size-full">
          <g strokeWidth="2.5" strokeLinejoin="round">
            <path vectorEffect="non-scaling-stroke" d="M210 120 H420 Q430 120 430 130 V165 Q430 175 440 175 H660" stroke="#a3c839" />
            <path vectorEffect="non-scaling-stroke" d="M660 175 V270 Q660 280 650 280 H320 Q310 280 310 290 V385" stroke="#5491ad" />
            <path vectorEffect="non-scaling-stroke" d="M660 175 V270 Q660 280 670 280 H780 Q790 280 790 290 V400" stroke="#5491ad" />
          </g>
        </svg>

        {nodes.map((node) => {
          const info = DEVICE_CATALOG[node.type];
          const active = node === selected;
          return (
            <button
              type="button"
              key={node.name}
              aria-pressed={active}
              onClick={() => setSelected(node)}
              style={{ left: node.x + "%", top: node.y + "%" }}
              className={`absolute flex w-[36%] max-w-[146px] -translate-x-1/2 -translate-y-1/2 cursor-pointer flex-col items-start gap-2 rounded-lg border p-2.5 text-left shadow-lg transition-colors sm:p-3 ${active ? "border-neon bg-[#1c251b]" : "border-border-muted bg-surface hover:border-secondary"}`}
            >
              <span className="flex w-full items-center justify-between">
                <Icon name={info.iconName} size={23} style={{ color: info.color }} />
                <span aria-hidden="true" className={`size-1.5 rounded-full ${active ? "bg-neon" : "bg-border-muted"}`} />
              </span>
              <span>
                <strong className="block text-[13px] leading-5 sm:text-sm">{node.name}</strong>
                <span className="block font-mono text-[10px] text-secondary sm:text-[11px]">{node.detail}</span>
              </span>
            </button>
          );
        })}
      </div>

      <div className="border-t border-border-muted px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-2 text-xs font-medium text-secondary"><Icon name="sliders" size={15} /> Inspektor perangkat</span>
          <Link href="/sandbox" className="inline-flex items-center gap-1.5 py-1 text-xs font-semibold text-neon hover:underline">Edit di Sandbox <Icon name="arrowRight" size={14} /></Link>
        </div>
        <dl aria-live="polite" aria-atomic="true" className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-[1.1fr_1.1fr_1fr_0.5fr]">
          {[["Hostname", selected.name], ["Vendor", selected.vendor], ["Interface", selected.port], ["VLAN", "10"]].map(([label, value]) => (
            <div key={label}>
              <dt className="text-[11px] text-dim">{label}</dt>
              <dd className="mt-0.5 font-mono text-xs font-medium">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </figure>
  );
}
