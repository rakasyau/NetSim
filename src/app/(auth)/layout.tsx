import Link from "next/link";
import { NetSimLogo } from "@/components/brand-logo";

/* Layout auth — CyberNet: brand + card di tengah */
export default function AuthLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center px-4 py-12 bg-[radial-gradient(ellipse_at_top,rgba(30,35,41,0.6),transparent_60%)]">
      <Link href="/" className="mb-8" aria-label="Beranda NetSim">
        <NetSimLogo size="lg" showWordmark subtitle="Simulasi & Konfigurasi Jaringan" />
      </Link>
      {children}
      <nav aria-label="Navigasi autentikasi" className="mt-5 flex flex-wrap justify-center gap-x-5 text-sm text-secondary">
        <Link href="/" className="py-2 hover:text-primary">Kembali ke beranda</Link>
        <Link href="/sandbox" className="py-2 hover:text-neon">Coba Sandbox</Link>
      </nav>
    </div>
  );
}
