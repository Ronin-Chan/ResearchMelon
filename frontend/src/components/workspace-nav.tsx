"use client";

import { History, Home, LogOut, Microscope, Settings2 } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";
import { logoutAndRedirect } from "@/lib/use-auth";

type Props = {
  userEmail?: string;
};

export function WorkspaceNav({ userEmail }: Props) {
  const router = useRouter();
  const pathname = usePathname();

  const navItems = [
    { href: "/dashboard", label: "Dashboard", icon: Home },
    { href: "/research", label: "Research", icon: Microscope },
    { href: "/history", label: "History", icon: History },
    { href: "/settings", label: "Settings", icon: Settings2 },
  ];

  return (
    <div className="rm-topbar rm-topbar-sticky">
      <button
        type="button"
        className="rm-brand rm-brand-button"
        onClick={() => router.push("/dashboard")}
      >
        ResearchMelon
      </button>
      <div className="rm-chip-row rm-chip-row-scroll">
        {navItems.map((item) => (
          <Button
            key={item.href}
            className={`rm-btn rm-btn-ghost ${pathname === item.href ? "rm-btn-active" : ""}`}
            variant="ghost"
            onClick={() => router.push(item.href)}
            aria-current={pathname === item.href ? "page" : undefined}
          >
            <item.icon className="size-4" />
            {item.label}
          </Button>
        ))}
        <Button
          className="rm-btn rm-btn-dark"
          onClick={() => logoutAndRedirect(router)}
        >
          <LogOut className="size-4" />
          Logout
        </Button>
      </div>
      <div className="flex items-center gap-2">
        <ThemeToggle />
        {userEmail ? <p className="rm-auth-user">{userEmail}</p> : null}
      </div>
    </div>
  );
}
