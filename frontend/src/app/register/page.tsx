"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { UserPlus } from "lucide-react";
import { toast } from "react-toastify";

import { Button } from "@/components/ui/button";
import { fetchJson } from "@/lib/api";
import { saveAuthSession } from "@/lib/auth";

type AuthResponse = {
  access_token: string;
  token_type: string;
  user: { id: string; email: string };
};

export default function RegisterPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== confirmPassword) {
      toast.error("Passwords do not match.");
      return;
    }
    setLoading(true);
    try {
      const result = await fetchJson<AuthResponse>("/auth/register", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      saveAuthSession({ accessToken: result.access_token, user: result.user });
      const next = searchParams.get("next");
      const target =
        next && next.startsWith("/") && !next.startsWith("//")
          ? next
          : "/dashboard";
      window.location.assign(target);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Registration failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="rm-page">
      <div className="rm-hero-gradient" aria-hidden="true" />
      <section className="rm-intro rm-auth-wrap">
        <div className="rm-auth-center">
          <div className="rm-hero">
            <p className="rm-mono-label">GET STARTED</p>
            <h1>Create Account</h1>
            <p className="rm-subtitle">
              Register once, then keep your research history in one place.
            </p>
          </div>
          <form className="rm-panel rm-form rm-auth-form" onSubmit={onSubmit}>
            <label className="rm-field">
              <span>Email</span>
              <input
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                type="email"
                required
                placeholder="you@company.com"
              />
            </label>
            <label className="rm-field">
              <span>Password</span>
              <input
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                type="password"
                required
                minLength={8}
                placeholder="At least 8 characters"
              />
            </label>
            <label className="rm-field">
              <span>Confirm Password</span>
              <input
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                type="password"
                required
                minLength={8}
              />
            </label>
            <div className="rm-actions">
              <Button
                className="rm-btn rm-btn-dark"
                type="submit"
                disabled={loading}
              >
                <UserPlus className="size-4" />
                {loading ? "Creating..." : "Register"}
              </Button>
              <Button
                className="rm-btn rm-btn-ghost"
                variant="ghost"
                type="button"
                onClick={() => router.push("/")}
              >
                Back Home
              </Button>
            </div>
            <p className="rm-auth-switch">
              <span>Already have an account?</span>
              <Link className="rm-auth-link" href="/login">
                Login
              </Link>
            </p>
          </form>
        </div>
      </section>
    </main>
  );
}
