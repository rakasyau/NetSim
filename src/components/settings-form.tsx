"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Icon } from "@/components/icons";
import { useRouter } from "next/navigation";

type Profile = {
  id: string;
  name: string;
  email: string;
  institution: string;
  role: string;
  createdAt: string;
};

export function SettingsForm() {
  const router = useRouter();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [name, setName] = useState("");
  const [institution, setInstitution] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/me", { signal: ctrl.signal })
      .then(async (r) => {
        const data = (await r.json().catch(() => ({}))) as { error?: string; user?: Profile };
        if (!r.ok) throw new Error(data.error ?? "Gagal memuat profil.");
        if (data.user) {
          setProfile(data.user);
          setName(data.user.name);
          setInstitution(data.user.institution ?? "");
        }
      })
      .catch((e) => {
        if ((e as Error).name !== "AbortError") {
          setError(e instanceof Error ? e.message : "Gagal memuat profil.");
        }
      });
    return () => ctrl.abort();
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    setError(null);

    try {
      const res = await fetch("/api/me", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, institution }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        user?: Partial<Profile>;
      };

      if (!res.ok) {
        setError(data.error ?? "Gagal menyimpan.");
        return;
      }
      setMessage("Profil berhasil diperbarui.");
      router.refresh();
      if (data.user) {
        setProfile((prev) =>
          prev
            ? { ...prev, ...data.user }
            : {
                id: data.user?.id ?? "",
                name: data.user?.name ?? name,
                email: data.user?.email ?? "",
                institution: data.user?.institution ?? institution,
                role: data.user?.role ?? "user",
                createdAt: data.user?.createdAt ?? "",
              }
        );
      }
    } catch {
      setError("Gagal terhubung ke server. Periksa koneksi internetmu.");
    } finally {
      setSaving(false);
    }
  }

  const formattedDate =
    profile?.createdAt && !Number.isNaN(new Date(profile.createdAt).getTime())
      ? new Date(profile.createdAt).toLocaleDateString("id-ID", {
          day: "numeric",
          month: "long",
          year: "numeric",
        })
      : "-";

  return (
    <div className="max-w-[560px]">
      <h2 className="text-[20px] font-semibold text-primary mb-1">Pengaturan Profil</h2>
      <p className="text-[14px] text-secondary mb-6">Perbarui informasi akunmu.</p>

      {error && (
        <div
          role="alert"
          className="mb-4 text-[13px] bg-red-500/10 border border-red-500/30 text-red-400 rounded-lg px-3 py-2.5"
        >
          {error}
        </div>
      )}
      {message && (
        <div
          role="status"
          className="mb-4 text-[13px] bg-emerald/5 border border-emerald/25 text-emerald flex items-center gap-2 rounded-lg px-3 py-2.5"
        >
          <Icon name="checkCircle" size={16} /> {message}
        </div>
      )}

      <form onSubmit={handleSubmit} className="card-dark p-4 sm:p-6 flex flex-col gap-5">
        <div>
          <label htmlFor="settings-name" className="block label-caps text-secondary mb-1.5">
            Nama Lengkap
          </label>
          <input
            id="settings-name"
            type="text"
            required
            className="input-dark"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>

        <div>
          <label htmlFor="settings-email" className="block label-caps text-secondary mb-1.5">
            Email <span className="normal-case text-[10px]">(tidak bisa diubah)</span>
          </label>
          <input
            id="settings-email"
            type="email"
            disabled
            className="input-dark opacity-50 cursor-not-allowed"
            value={profile?.email ?? ""}
          />
        </div>

        <div>
          <label htmlFor="settings-institution" className="block label-caps text-secondary mb-1.5">
            Institusi
          </label>
          <input
            id="settings-institution"
            type="text"
            className="input-dark"
            placeholder="Sekolah / Kampus / Perusahaan"
            value={institution}
            onChange={(e) => setInstitution(e.target.value)}
          />
        </div>

        <button type="submit" disabled={saving} className="btn-accent self-start mt-1">
          <Icon name="save" size={15} />
          {saving ? "Menyimpan..." : "Simpan Perubahan"}
        </button>
      </form>

      {profile && (
        <p className="text-[12px] text-dim mt-4">
          Member sejak {formattedDate} · Role: {profile.role || "user"}
        </p>
      )}
    </div>
  );
}
