"use client";

import { Suspense, useState, type FormEvent } from "react";
import { signIn } from "next-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { sanitizeCallbackUrl } from "@/lib/url-safety";

function RegisterForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const callbackUrl = sanitizeCallbackUrl(searchParams.get("callbackUrl"), "/dashboard");
  const loginHref = searchParams.get("callbackUrl")
    ? `/login?callbackUrl=${encodeURIComponent(callbackUrl)}`
    : "/login";

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [institution, setInstitution] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (new TextEncoder().encode(password).length > 72) {
      setError("Password maksimal 72 byte UTF-8.");
      return;
    }

    setLoading(true);

    try {
      const res = await fetch("/api/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, password, institution }),
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setError(data.error ?? "Gagal mendaftar. Coba lagi.");
        setLoading(false);
        return;
      }

      const signInRes = await signIn("credentials", {
        email,
        password,
        redirect: false,
      });

      if (signInRes?.error) {
        router.push(loginHref);
        return;
      }
      router.push(callbackUrl);
      router.refresh();
    } catch {
      setError("Terjadi kesalahan koneksi. Coba lagi.");
      setLoading(false);
    }
  }

  return (
    <div className="w-full max-w-[400px] glass-panel rounded-xl p-8">
      <h1 className="text-[22px] font-semibold text-primary mb-1.5">
        Buat akun NetSim
      </h1>
      <p className="text-[13px] text-secondary mb-6">
        {callbackUrl.startsWith("/sandbox")
          ? "Daftar untuk menyimpan topologi sandbox ke proyek cloud dan mengaktifkan NetSim AI."
          : "Simpan topologi dan konfigurasi jaringanmu dalam satu proyek cloud."}
      </p>

      {error && (
        <div
          role="alert"
          className="mb-4 text-[13px] bg-red-500/10 border border-red-500/30 text-red-400 rounded-lg px-3 py-2.5"
        >
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div>
          <label htmlFor="reg-name" className="block label-caps text-secondary mb-1.5">
            Nama Lengkap
          </label>
          <input
            id="reg-name"
            type="text"
            required
            autoComplete="name"
            className="input-dark"
            placeholder="Agus Gokil"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>

        <div>
          <label htmlFor="reg-email" className="block label-caps text-secondary mb-1.5">
            Email
          </label>
          <input
            id="reg-email"
            type="email"
            required
            autoComplete="email"
            className="input-dark"
            placeholder="nama@email.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>

        <div>
          <label htmlFor="reg-password" className="block label-caps text-secondary mb-1.5">
            Password
          </label>
          <input
            id="reg-password"
            type="password"
            required
            minLength={8}
            maxLength={72}
            autoComplete="new-password"
            className="input-dark"
            placeholder="8–72 karakter"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>

        <div>
          <label htmlFor="reg-institution" className="block label-caps text-secondary mb-1.5">
            Institusi <span className="normal-case text-dim font-normal">(opsional)</span>
          </label>
          <input
            id="reg-institution"
            type="text"
            className="input-dark"
            placeholder="Sekolah / Kampus / Perusahaan"
            value={institution}
            onChange={(e) => setInstitution(e.target.value)}
          />
        </div>

        <button type="submit" disabled={loading} className="btn-accent w-full mt-1">
          {loading ? "Membuat akun..." : "Daftar"}
        </button>
      </form>

      <p className="text-[13px] text-secondary text-center mt-6">
        Sudah punya akun?{" "}
        <Link href={loginHref} className="text-neon font-semibold no-underline">
          Masuk
        </Link>
      </p>
    </div>
  );
}

export default function RegisterPage() {
  return (
    <Suspense>
      <RegisterForm />
    </Suspense>
  );
}
