import Link from "next/link";
import { redirect } from "next/navigation";
import { auth, signOut } from "@/lib/auth";
import { connectDB, isValidObjectId, User } from "@/lib/db";
import { Icon } from "@/components/icons";

/* ============================================================
 * AppShell — shell dashboard CyberNet Modern
 * Sidebar desktop + menu navigasi mobile lengkap (termasuk Keluar)
 * ============================================================ */

type NavKey = "dashboard" | "projects" | "template" | "settings";

const NAV: { key: NavKey; label: string; icon: string; href: string }[] = [
  { key: "dashboard", label: "Dashboard", icon: "dashboard", href: "/dashboard" },
  { key: "projects", label: "Proyek Saya", icon: "folder", href: "/dashboard/projects" },
  { key: "template", label: "Buat Proyek", icon: "schema", href: "/dashboard/new" },
  { key: "settings", label: "Pengaturan", icon: "settings", href: "/dashboard/settings" },
];

export default async function AppShell({
  children,
  active,
  title,
}: Readonly<{ children: React.ReactNode; active: NavKey; title?: string }>) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  let name = session.user.name ?? "Pengguna";
  if (session.user.id && isValidObjectId(session.user.id)) {
    try {
      await connectDB();
      const dbUser = await User.findById(session.user.id)
        .select("name")
        .lean<{ name?: string } | null>();
      if (dbUser?.name) name = dbUser.name;
    } catch {
      /* fallback ke nama di sesi jika DB sementara gagal */
    }
  }
  const initial = name.trim().charAt(0).toUpperCase() || "N";

  async function handleSignOut() {
    "use server";
    await signOut({ redirectTo: "/login" });
  }

  return (
    <div className="h-screen flex overflow-hidden bg-bg">
      {/* ============ Sidebar Desktop ============ */}
      <aside className="w-[280px] lg:w-[320px] bg-surface border-r border-border-muted flex-col p-4 flex-shrink-0 hidden md:flex">
        {/* Brand */}
        <div className="mb-8 mt-2 flex items-center px-3 gap-3">
          <span className="w-10 h-10 rounded-full bg-surface-2 border border-border-muted flex items-center justify-center text-neon">
            <Icon name="lan" size={22} />
          </span>
          <div>
            <h1 className="text-[20px] font-bold text-neon leading-tight tracking-tight">
              NetSim Pro
            </h1>
            <p className="text-[13px] text-secondary">Network Engineer</p>
          </div>
        </div>

        {/* Navigasi */}
        <nav className="flex-1 space-y-1.5" aria-label="Navigasi utama">
          {NAV.map((item) => {
            const isActive = item.key === active;
            return (
              <Link
                key={item.key}
                href={item.href}
                className={`flex items-center gap-3 px-4 py-2.5 rounded-full text-[14px] no-underline transition-colors ${
                  isActive
                    ? "bg-neon text-on-neon font-semibold shadow-[0_4px_12px_rgba(195,244,0,0.3)]"
                    : "text-secondary hover:text-primary hover:bg-high"
                }`}
              >
                <Icon
                  name={item.icon}
                  size={19}
                  className={isActive ? "text-on-neon" : ""}
                />
                <span className="flex-1">{item.label}</span>
              </Link>
            );
          })}
        </nav>

        {/* CTA + Logout */}
        <div className="mt-auto space-y-3">
          <Link
            href="/dashboard/new"
            className="w-full flex items-center justify-center gap-2 py-3 rounded-full bg-neon text-on-neon text-[14px] font-bold no-underline hover:bg-neon-2 transition-colors shadow-[0_8px_16px_rgba(195,244,0,0.2)]"
          >
            <Icon name="add" size={18} />
            Simulasi Baru
          </Link>
          <form action={handleSignOut}>
            <button
              type="submit"
              className="w-full flex items-center gap-3 px-4 py-2.5 rounded-full text-[14px] text-dim hover:text-danger hover:bg-high cursor-pointer transition-colors"
            >
              <Icon name="logout" size={19} />
              Keluar
            </button>
          </form>
        </div>
      </aside>

      {/* ============ Konten utama ============ */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* TopAppBar */}
        <header className="h-16 bg-container border-b border-border-muted flex items-center justify-between px-4 sm:px-6 flex-shrink-0 relative z-20 gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <span className="md:hidden text-neon shrink-0">
              <Icon name="lan" size={22} />
            </span>
            <h2 className="text-[16px] font-semibold text-primary truncate">
              {title ?? "NetSim"}
            </h2>
            <span className="text-[12px] text-dim truncate hidden sm:inline">/ {name}</span>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <Link
              href="/dashboard/new"
              className="inline-flex items-center gap-1.5 px-3 sm:px-4 py-1.5 sm:py-2 rounded-full bg-surface-2 border border-border-muted text-[12.5px] sm:text-[13px] text-primary hover:border-neon transition-colors no-underline"
            >
              <Icon name="add" size={16} />
              <span className="hidden sm:inline">Buat Proyek</span>
            </Link>

            {/* Menu mobile (< md) termasuk Keluar */}
            <details className="relative md:hidden">
              <summary className="list-none cursor-pointer px-3 py-1.5 rounded-full bg-surface-2 border border-border-muted text-[12.5px] text-primary hover:border-neon">
                Menu
              </summary>
              <div className="absolute right-0 mt-2 w-52 card-dark p-2 shadow-xl z-40 space-y-1">
                {NAV.map((item) => {
                  const isActive = item.key === active;
                  return (
                    <Link
                      key={item.key}
                      href={item.href}
                      className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] no-underline ${
                        isActive
                          ? "bg-neon text-on-neon font-semibold"
                          : "text-secondary hover:text-primary hover:bg-high"
                      }`}
                    >
                      <Icon name={item.icon} size={16} />
                      {item.label}
                    </Link>
                  );
                })}
                <div className="h-px bg-border-soft my-1" />
                <form action={handleSignOut}>
                  <button
                    type="submit"
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] text-danger hover:bg-high cursor-pointer"
                  >
                    <Icon name="logout" size={16} />
                    Keluar
                  </button>
                </form>
              </div>
            </details>

            <Link
              href="/dashboard/settings"
              title={session.user.email ?? name}
              aria-label="Pengaturan Profil"
              className="w-8 h-8 rounded-full bg-surface-2 border border-border-muted flex items-center justify-center text-[13px] font-bold text-neon no-underline hover:border-neon"
            >
              {initial}
            </Link>
          </div>
        </header>

        {/* Konten */}
        <main className="flex-1 overflow-y-auto">{children}</main>
      </div>
    </div>
  );
}
