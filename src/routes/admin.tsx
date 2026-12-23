import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { AdminConsole } from "@/components/admin-console";

export const Route = createFileRoute("/admin")({
  head: () => ({
    meta: [
      { title: "Oracle Admin — Customers & API Keys" },
      {
        name: "description",
        content:
          "Sign in with your admin token to manage oracle customers, API keys, plans and quotas.",
      },
      { name: "robots", content: "noindex" },
      { property: "og:title", content: "Oracle Admin — Customers & API Keys" },
      {
        property: "og:description",
        content: "Operator console for oracle customer API keys, plans and usage.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AdminPage,
});

function AdminPage() {
  return (
    <main className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-4 py-6 sm:px-5">
          <div className="flex items-center gap-3">
            <ShieldCheck className="size-7 text-primary" />
            <div>
              <h1 className="text-xl font-semibold">Oracle Admin</h1>
              <p className="mt-1 font-mono text-xs text-muted-foreground">
                Operator console · token protected
              </p>
            </div>
          </div>
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-secondary px-2.5 py-1.5 font-mono text-xs text-muted-foreground transition-colors hover:border-primary hover:text-primary"
          >
            <ArrowLeft className="size-3.5" /> Dashboard
          </Link>
        </div>
      </header>
      <AdminConsole />
    </main>
  );
}
