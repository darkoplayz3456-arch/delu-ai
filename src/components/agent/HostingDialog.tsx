"use client";

import { useCallback, useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Check,
  CloudUpload,
  Copy,
  Download,
  ExternalLink,
  Globe,
  Loader2,
  Pencil,
  Plus,
  Rocket,
  Trash2,
  Unplug,
  X,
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
import { EASE, springPop } from "@/lib/motion";

export interface HostedSiteInfo {
  id: string;
  slug: string;
  url: string;
  entryPath: string;
  status: string;
  netlifyUrl?: string | null;
  netlifySiteId?: string | null;
  netlifyDeployedAt?: string | null;
  vercelUrl?: string | null;
  vercelDeployedAt?: string | null;
  createdAt: string;
}

interface HostListResponse {
  sites: HostedSiteInfo[];
  quota: number;
}

export function HostingDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [data, setData] = useState<HostListResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [slug, setSlug] = useState("");
  const [publishing, setPublishing] = useState(false);
  const [deployingId, setDeployingId] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [savingRename, setSavingRename] = useState(false);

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

  const startRename = (site: HostedSiteInfo) => {
    setRenamingId(site.id);
    setRenameValue(site.slug);
  };

  const saveRename = async (id: string) => {
    const slug = renameValue.trim();
    if (!slug) {
      setRenamingId(null);
      return;
    }
    setSavingRename(true);
    try {
      const res = await fetch(`/api/host/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ slug }),
      });
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !json?.ok) throw new Error(json?.error ?? "Rename failed");
      toast.success("Site renamed");
      setRenamingId(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Rename failed");
    } finally {
      setSavingRename(false);
    }
  };

  /** Deploys (or redeploys) the site to the real internet via the built-in cloud CDN. */
  const deployNetlify = async (site: HostedSiteInfo) => {
    setDeployingId(site.id);
    try {
      const res = await fetch("/api/netlify/deploy", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ siteId: site.id }),
      });
      const json = (await res.json().catch(() => null)) as { url?: string; error?: string } | null;
      if (!res.ok || !json?.url) throw new Error(json?.error ?? "Deploy failed");
      toast.success(`Live on the internet: ${json.url}`);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Deploy failed");
    } finally {
      setDeployingId(null);
    }
  };

  const copyUrl = async (site: HostedSiteInfo) => {
    try {
      const target = site.vercelUrl ?? site.netlifyUrl ?? `${window.location.origin}${site.url}`;
      await navigator.clipboard.writeText(target);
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
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: EASE }}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Globe className="size-5" aria-hidden />
              Sites — in-built hosting
            </DialogTitle>
            <DialogDescription>
              Publish your workspace on an instant public /s/ link, then push it to a real internet URL with one tap. Free: 1 site · Pro: 5 · Max: 20.
            </DialogDescription>
          </DialogHeader>
        </motion.div>

        {/* publish form */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.06, ease: EASE }}
          className="flex gap-2"
        >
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
          <motion.div whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.96 }} transition={springPop} className="inline-flex">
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
          </motion.div>
        </motion.div>
        <motion.p
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.4, delay: 0.18 }}
          className="text-[11px] text-muted-foreground"
        >
          Publishes the workspace with its index.html (or first HTML file). {used}/{quota} slots used. Hit Deploy to push the site to a real internet URL. Rename, export as ZIP, or unpublish any time.
        </motion.p>

        <ScrollArea className="max-h-56">
          <div className="space-y-2 pr-2">
            <AnimatePresence initial={false}>
              {loading && !data && (
                <motion.div
                  key="loading"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1, scale: [1, 1.12, 1] }}
                  exit={{ opacity: 0 }}
                  transition={{
                    opacity: { duration: 0.2 },
                    scale: { duration: 1.4, repeat: Infinity, ease: "easeInOut" },
                  }}
                  className="flex justify-center py-6"
                >
                  <Loader2 className="size-5 animate-spin text-primary" aria-hidden />
                </motion.div>
              )}
              {data?.sites.map((site) => (
                <motion.div
                  key={site.id}
                  layout
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.97 }}
                  whileHover={{ y: -2 }}
                  className="rounded-lg border bg-muted/40 p-2.5"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        "flex size-7 shrink-0 items-center justify-center rounded-md",
                        site.status === "ACTIVE" ? "bg-emerald-500/15 text-emerald-500" : "bg-muted text-muted-foreground",
                      )}
                    >
                      <AnimatePresence mode="wait" initial={false}>
                        {site.status === "ACTIVE" ? (
                          <motion.span
                            key="active"
                            initial={{ scale: 0.4, opacity: 0, rotate: -45 }}
                            animate={{ scale: 1, opacity: 1, rotate: 0 }}
                            exit={{ scale: 0.4, opacity: 0, rotate: 45 }}
                            transition={springPop}
                            className="flex"
                          >
                            <Globe className="size-3.5" aria-hidden />
                          </motion.span>
                        ) : (
                          <motion.span
                            key="inactive"
                            initial={{ scale: 0.4, opacity: 0, rotate: -45 }}
                            animate={{ scale: 1, opacity: 1, rotate: 0 }}
                            exit={{ scale: 0.4, opacity: 0, rotate: 45 }}
                            transition={springPop}
                            className="flex"
                          >
                            <Unplug className="size-3.5" aria-hidden />
                          </motion.span>
                        )}
                      </AnimatePresence>
                    </span>
                    <div className="min-w-0 flex-1">
                      {renamingId === site.id ? (
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[10px] text-muted-foreground">/s/</span>
                          <Input
                            value={renameValue}
                            onChange={(e) => setRenameValue(e.target.value.toLowerCase().replace(/[^a-z0-9-_]/g, "-"))}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") void saveRename(site.id);
                              if (e.key === "Escape") setRenamingId(null);
                            }}
                            className="h-6 w-36 font-mono text-[11px]"
                            maxLength={40}
                            autoFocus
                            aria-label="New site slug"
                          />
                          <Button
                            size="icon"
                            variant="ghost"
                            className="size-6"
                            disabled={savingRename}
                            onClick={() => void saveRename(site.id)}
                            aria-label="Save slug"
                          >
                            {savingRename ? <Loader2 className="size-3 animate-spin" aria-hidden /> : <Check className="size-3" aria-hidden />}
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="size-6"
                            onClick={() => setRenamingId(null)}
                            aria-label="Cancel rename"
                          >
                            <X className="size-3" aria-hidden />
                          </Button>
                        </div>
                      ) : (
                        <p className="truncate font-mono text-xs font-semibold">/s/{site.slug}</p>
                      )}
                      {site.vercelUrl ? (
                        <a
                          href={site.vercelUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex max-w-full items-center gap-1 truncate text-[10px] font-medium text-emerald-500 hover:underline"
                        >
                          <span className="truncate">{site.vercelUrl.replace(/^https:\/\//, "")}</span>
                          <Rocket className="size-2.5 shrink-0" aria-hidden />
                        </a>
                      ) : site.netlifyUrl ? (
                        <a
                          href={site.netlifyUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex max-w-full items-center gap-1 truncate text-[10px] font-medium text-emerald-500 hover:underline"
                        >
                          <span className="truncate">{site.netlifyUrl.replace(/^https:\/\//, "")}</span>
                          <Rocket className="size-2.5 shrink-0" aria-hidden />
                        </a>
                      ) : (
                        <p className="truncate text-[10px] text-muted-foreground">entry: {site.entryPath}</p>
                      )}
                    </div>
                    <motion.div whileHover={{ scale: 1.06 }} whileTap={{ scale: 0.94 }} transition={springPop} className="inline-flex">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 gap-1 px-2 text-[10px]"
                        onClick={() => void deployNetlify(site)}
                        disabled={deployingId === site.id}
                        aria-label={site.netlifyUrl ? "Redeploy to the internet" : "Deploy to the internet"}
                      >
                        {deployingId === site.id ? (
                          <Loader2 className="size-3 animate-spin" aria-hidden />
                        ) : (
                          <CloudUpload className="size-3" aria-hidden />
                        )}
                        {site.netlifyUrl ? "Redeploy" : "Deploy"}
                      </Button>
                    </motion.div>
                    <a
                      href={site.vercelUrl ?? site.netlifyUrl ?? site.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-primary"
                      aria-label={`Open ${site.vercelUrl ?? site.netlifyUrl ?? site.url}`}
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
                      <AnimatePresence mode="wait" initial={false}>
                        {copied === site.id ? (
                          <motion.span
                            key="copied"
                            initial={{ scale: 0.4, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            exit={{ scale: 0.4, opacity: 0 }}
                            transition={springPop}
                            className="flex"
                          >
                            <Check className="size-3.5 text-emerald-500" aria-hidden />
                          </motion.span>
                        ) : (
                          <motion.span
                            key="copy"
                            initial={{ scale: 0.4, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            exit={{ scale: 0.4, opacity: 0 }}
                            transition={springPop}
                            className="flex"
                          >
                            <Copy className="size-3.5" aria-hidden />
                          </motion.span>
                        )}
                      </AnimatePresence>
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-7"
                      onClick={() => startRename(site)}
                      aria-label={`Rename ${site.slug}`}
                    >
                      <Pencil className="size-3.5" aria-hidden />
                    </Button>
                    <a
                      href={`/api/host/${site.id}/export`}
                      download={`${site.slug}-site.zip`}
                      className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-primary"
                      aria-label={`Download ${site.slug} as a ZIP`}
                    >
                      <Download className="size-3.5" aria-hidden />
                    </a>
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
              <motion.p
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ duration: 0.35, delay: 0.15 }}
                className="py-4 text-center text-xs text-muted-foreground"
              >
                No sites hosted yet — build a web page with the agent, then hit Publish.
              </motion.p>
            )}
          </div>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
