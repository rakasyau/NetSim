"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { NetSimLogo } from "@/components/brand-logo";
import { Icon, type IconName } from "@/components/icons";
import { HeroTopologyPreview } from "./hero-topology-preview";
import { VideoShowcase } from "./video-showcase";
import { CliShowcase } from "./cli-showcase";

const sections = [
  { href: "#video", label: "Video Demo" },
  { href: "#cli", label: "CLI & Validasi" },
  { href: "#bandingkan", label: "Sandbox vs Akun" },
];

const capabilities: { icon: IconName; label: string; color: string }[] = [
  { icon: "router", label: "MikroTik RouterOS v7", color: "text-mikrotik" },
  { icon: "switch", label: "Cisco Catalyst IOS", color: "text-cisco" },
  { icon: "server", label: "Linux Netplan", color: "text-linux" },
  { icon: "download", label: "Ekspor PNG/JSON/ZIP", color: "text-secondary" },
  { icon: "sparkle", label: "Gemini AI Assistant", color: "text-emerald" },
];

type LandingProps = { isAuthenticated: boolean; userName: string | null };

function Header({ isAuthenticated, userName }: LandingProps) {
  const [open, setOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const primary = isAuthenticated ? { href: "/dashboard", label: "Buka Dashboard" } : { href: "/sandbox", label: "Coba Sandbox" };
  const secondary = isAuthenticated ? { href: "/sandbox", label: "Sandbox" } : { href: "/login", label: "Masuk" };
  return (
    <header
      className="sticky top-0 z-30 border-b border-border-soft bg-bg/95 backdrop-blur-md"
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          setOpen(false);
          menuButton.current?.focus();
        }
      }}
    >
      <nav aria-label="Navigasi utama" className="mx-auto flex min-h-16 max-w-[1220px] items-center justify-between gap-3 px-5 sm:min-h-[72px] sm:px-8">
        <Link href="/" aria-label="Beranda NetSim" onClick={() => setOpen(false)}><NetSimLogo size="md" showWordmark /></Link>
        <div className="hidden items-center gap-7 md:flex">
          {sections.map((item) => <a key={item.href} href={item.href} className="py-2 text-[13px] font-medium text-secondary hover:text-primary">{item.label}</a>)}
        </div>
        <div className="flex items-center gap-2 sm:gap-4">
          <Link href={secondary.href} className="hidden px-2 py-2 text-[13px] font-medium text-secondary hover:text-primary md:inline-flex">{secondary.label}</Link>
          <Link href={primary.href} title={isAuthenticated && userName ? "Dashboard " + userName : undefined} className="btn-accent">
            {primary.label}<Icon name="arrowRight" size={15} className="hidden sm:block" />
          </Link>
          <button type="button" ref={menuButton} aria-label={open ? "Tutup menu" : "Buka menu"} aria-expanded={open} aria-controls="mobile-menu" onClick={() => setOpen(!open)} className="grid size-10 cursor-pointer place-items-center rounded-lg border border-border-muted md:hidden">
            <Icon name={open ? "close" : "menu"} size={19} />
          </button>
        </div>
      </nav>
      {open && (
        <nav id="mobile-menu" aria-label="Menu seluler" className="absolute inset-x-0 top-full grid gap-1 border-y border-border-muted bg-surface px-5 py-3 shadow-xl md:hidden">
          {sections.map((item) => <a key={item.href} href={item.href} onClick={() => setOpen(false)} className="rounded-lg px-3 py-3 hover:bg-surface-2">{item.label}</a>)}
          <Link href={secondary.href} onClick={() => setOpen(false)} className="rounded-lg px-3 py-3 text-neon hover:bg-surface-2">{secondary.label}</Link>
        </nav>
      )}
    </header>
  );
}

const plans = [
  {
    name: "Mode Sandbox", access: "Tanpa akun", href: "/sandbox", cta: "Mulai Tanpa Akun",
    features: [
      "Susun topologi dengan drag & drop atau klik perangkat.",
      "Ubah hostname, IP, VLAN, dan sambungan kabel.",
      "Validasi topologi secara real-time.",
      "Tulis dan uji skrip CLI dari templat lokal.",
      "Ekspor diagram PNG dan data JSON langsung dari browser.",
    ],
  },
  {
    name: "Akun NetSim", access: "Gratis", href: "/register", cta: "Daftar Akun Gratis",
    features: [
      "Gunakan semua fitur Sandbox.",
      "Simpan proyek tanpa batas di MongoDB Cloud.",
      "Buat topologi dan konfigurasi per node dengan Gemini, lalu tanyakan detail proyek melalui chat.",
      "Kelola versi dan duplikat proyek.",
      "Ekspor konfigurasi multi-vendor dalam satu arsip ZIP.",
    ],
  },
];

function Comparison() {
  return (
    <section id="bandingkan" aria-labelledby="compare-title" className="mx-auto max-w-[1220px] scroll-mt-24 px-5 pb-16 sm:px-8 lg:pb-24">
      <h2 id="compare-title" className="mb-7 text-balance text-3xl font-semibold tracking-[-0.03em] sm:text-4xl">Mode Sandbox vs Akun NetSim</h2>
      <div className="grid overflow-hidden rounded-xl border border-border-muted bg-border-muted md:grid-cols-2 gap-px">
        {plans.map((plan) => (
          <article key={plan.name} className="flex flex-col items-start bg-surface p-6 sm:p-8 lg:p-10">
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <h3 className="text-2xl font-semibold tracking-tight">{plan.name}</h3>
              <span className="text-sm font-medium text-secondary">{plan.access}</span>
            </div>
            <ul className="mb-8 mt-5 flex-1 space-y-3.5 border-t border-border-muted pt-5">
              {plan.features.map((feature) => <li key={feature} className="flex items-start gap-2.5 leading-6 text-secondary"><Icon name="check" className="mt-1 shrink-0 text-emerald" size={16} />{feature}</li>)}
            </ul>
            <Link href={plan.href} className={plan.href === "/sandbox" ? "btn-dark" : "btn-accent"}>{plan.cta}<Icon name="arrowRight" size={15} /></Link>
          </article>
        ))}
      </div>
    </section>
  );
}

export function LandingPage({ isAuthenticated, userName }: LandingProps) {
  return (
    <div className="min-h-screen bg-bg text-primary [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-2 [&_:focus-visible]:outline-neon">
      <Header isAuthenticated={isAuthenticated} userName={userName} />
      <main>
        <section className="mx-auto max-w-[1220px] px-5 pb-9 pt-11 sm:px-8 sm:pt-14 lg:pb-12 lg:pt-[78px]">
          <div className="grid min-w-0 items-center gap-9 lg:grid-cols-[0.96fr_1.04fr] lg:gap-12">
            <div className="min-w-0">
              <h1 className="max-w-[590px] text-balance text-4xl leading-[1.08] font-bold tracking-[-0.03em] sm:text-5xl lg:text-[52px]">
                Rancang Topologi Jaringan &amp; Konfigurasi CLI <span className="text-neon">Tanpa Rumit.</span>
              </h1>
              <p className="mt-5 max-w-lg text-base leading-7 text-secondary">
                Rancang topologi, uji IP dan VLAN, lalu tulis konfigurasi MikroTik, Cisco, atau Linux di Mode Sandbox tanpa akun. Masuk untuk menyimpan proyek di cloud dan memakai NetSim AI (Gemini).
              </p>
              <div className="mt-7 flex flex-wrap items-center gap-3">
                <Link href="/sandbox" className="btn-accent min-h-12 !px-5 !text-sm">Coba Buat Topologi Gratis <Icon name="arrowRight" size={17} /></Link>
                <a href="#video" className="btn-dark min-h-12 !px-4 !text-sm"><Icon name="play" size={15} /> Tonton Video NetSim</a>
              </div>
              <p className="mt-3 text-xs text-dim">Langsung di browser · tanpa registrasi</p>
            </div>
            <HeroTopologyPreview />
          </div>
          <ul aria-label="Dukungan vendor dan fitur" className="mt-9 flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-border-soft pt-5 sm:gap-x-8 lg:mt-14 lg:justify-between">
            {capabilities.map((item) => <li key={item.label} className="inline-flex items-center gap-2 text-xs font-medium text-secondary sm:text-[13px]"><Icon name={item.icon} className={item.color} size={18} />{item.label}</li>)}
          </ul>
        </section>
        <VideoShowcase />
        <CliShowcase />
        <Comparison />
        <section aria-labelledby="start-title" className="border-y border-border-muted bg-surface-2">
          <div className="mx-auto flex max-w-[1220px] flex-wrap items-center justify-between gap-6 px-5 py-10 sm:px-8 lg:py-14">
            <h2 id="start-title" className="text-balance text-3xl font-semibold tracking-[-0.03em] sm:text-4xl">Mulai dari topologi pertamamu.</h2>
            <div className="flex flex-wrap gap-3">
              <Link href="/sandbox" className="btn-accent">Buka Sandbox <Icon name="arrowRight" size={16} /></Link>
              <Link href="/register" className="btn-dark">Daftar Gratis</Link>
            </div>
          </div>
        </section>
      </main>
      <footer className="mx-auto flex max-w-[1220px] flex-wrap items-center justify-between gap-5 px-5 py-7 sm:px-8">
        <Link aria-label="Beranda NetSim" href="/"><NetSimLogo size="sm" /></Link>
        <nav aria-label="Navigasi footer" className="flex flex-wrap gap-x-5 gap-y-2 text-[13px] text-secondary">
          {[["/sandbox", "Sandbox"], ["/login", "Masuk"], ["/register", "Daftar"], ["/dashboard", "Dashboard"]].map(([href, label]) => <Link key={href} href={href} className="py-1 hover:text-primary">{label}</Link>)}
        </nav>
      </footer>
    </div>
  );
}
