"use client";

import { useCallback, useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Check,
  Copy,
  ExternalLink,
  Globe,
  Loader2,
  Plus,
  Trash2,
  Unplug,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { authHeaders } from "@/lib/auth-token";

export interface HostedSiteInfo {
  id: string;
  slug: string;
  url: string;
  entryPath: string;
  status: string;
  createdAt: string;
}

interface HostListResponse {
  sites: HostedSiteInfo[];
  quota: number;
  plan: string;
}

export function HostingDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [data, setData] = useState<HostListResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [slug, setSlug] = useState("");
  const [publishing, setPublishing] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/host", { cache: "no-store", headers: authHeaders() });
      if (!res.ok) throw new Error("Could not load hosted sites");
      setData((await res.json()) as HostListResponse);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Hosting error");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const publish = async () => {
    setPublishing(true);
    try {
      const res = await fetch("/api/host", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ slug: slug.trim() || undefined }),
      });
      const json = (await res.json().catch(() => null)) as { site?: HostedSiteInfo; error?: string } | null;
      if (!res.ok || !json?.site) throw new Error(json?.error ?? "Publish failed");
      toast.success(`Site is live at ${json.site.url}`);
      setSlug("");
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Publish failed");
    } finally {
      setPublishing(false);
    }
  };

  const unpublish = async (id: string) => {
    try {
      const res = await fetch(`/api/host/${id}`, { method: "DELETE", headers: authHeaders() });
      if (!res.ok) throw new Error("Unpublish failed");
      toast.success("Site unpublished");
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unpublish failed");
    }
  };

  const copyUrl = async (site: HostedSiteInfo) => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${site.url}`);
      setCopied(site.id);
      setTimeout(() => setCopied(null), 1500);
      toast.success("Live URL copied");
    } catch {
      toast.error("Could not copy");
    }
  };

  const used = data?.sites.length ?? 0;
  const quota = data?.quota ?? 1;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Globe className="size-5 text-primary" aria-hidden />
            Website hosting
          </DialogTitle>
          <DialogDescription>
            Publish your workspace as a live site anyone can open. Free: 1 site · Pro: 5 · Max: 20.
          </DialogDescription>
        </DialogHeader>

        {/* publish form */}
        <div className="flex gap-2">
          <div className="relative flex-1">
            <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 font-mono text-xs text-muted-foreground">
              /s/
            </span>
            <Input
              value={slug}
              onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-_]/g, "-"))}
              placeholder="my-site (optional)"
              className="pl-10 font-mono text-xs"
              aria-label="Site slug"
              maxLength={40}
            />
          </div>
          <Button
            size="sm"
            className="h-9 gap-1.5"
            onClick={() => void publish()}
            disabled={publishing || used >= quota}
          >
            {publishing ? (
              <Loader2 className="size-3.5 animate-spin" aria-hidden />
            ) : (
              <Plus className="size-3.5" aria-hidden />
            )}
            Publish
          </Button>
        </div>
        <p className="text-[11px] text-muted-foreground">
          Publishes the workspace with its index.html (or first HTML file). {used}/{quota} slots used on the {data?.plan ?? "FREE"} plan.
        </p>

        <ScrollArea className="max-h-56">
          <div className="space-y-2 pr-2">
            <AnimatePresence initial={false}>
              {loading && !data && (
                <div className="flex justify-center py-6">
                  <Loader2 className="size-5 animate-spin text-primary" aria-hidden />
                </div>
              )}
              {data?.sites.map((site) => (
                <motion.div
                  key={site.id}
                  layout
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.97 }}
                  className="rounded-lg border bg-muted/40 p-2.5"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        "flex size-7 shrink-0 items-center justify-center rounded-md",
                        site.status === "ACTIVE" ? "bg-emerald-500/15 text-emerald-500" : "bg-muted text-muted-foreground",
                      )}
                    >
                      {site.status === "ACTIVE" ? (
                        <Globe className="size-3.5" aria-hidden />
                      ) : (
                        <Unplug className="size-3.5" aria-hidden />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-mono text-xs font-semibold">/s/{site.slug}</p>
                      <p className="truncate text-[10px] text-muted-foreground">
                        entry: {site.entryPath}
                      </p>
                    </div>
                    <a
                      href={site.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-primary"
                      aria-label={`Open ${site.url}`}
                    >
                      <ExternalLink className="size-3.5" aria-hidden />
                    </a>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-7"
                      onClick={() => void copyUrl(site)}
                      aria-label="Copy live URL"
                    >
                      {copied === site.id ? (
                        <Check className="size-3.5 text-emerald-500" aria-hidden />
                      ) : (
                        <Copy className="size-3.5" aria-hidden />
                      )}
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-7 hover:text-destructive"
                      onClick={() => void unpublish(site.id)}
                      aria-label={`Unpublish ${site.slug}`}
                    >
                      <Trash2 className="size-3.5" aria-hidden />
                    </Button>
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
            {data && data.sites.length === 0 && (
              <p className="py-4 text-center text-xs text-muted-foreground">
                No sites hosted yet — build a web page with the agent, then hit Publish.
              </p>
            )}
          </div>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
