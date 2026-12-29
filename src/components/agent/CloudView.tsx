"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import { Cloud, Copy, ExternalLink, Globe, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { EASE, HoverLift, LiveDot, scaleIn, StaggerList, staggerItem } from "@/lib/motion";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { authHeaders } from "@/lib/auth-token";

interface HostedSiteView {
  id: string;
  slug: string;
  url: string;
  entryPath: string;
  status: string;
  vercelUrl?: string | null;
  netlifyUrl?: string | null;
  createdAt: string;
}

/**
 * The Cloud section — every site K K Cloud has published, live at its own
 * /s/<slug> URL. Open, copy the link or take a site down.
 */
export function CloudView({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();

  const sitesQuery = useQuery({
    queryKey: ["hosted-sites"],
    queryFn: async (): Promise<HostedSiteView[]> => {
      const res = await fetch("/api/host", { cache: "no-store", headers: authHeaders() });
      if (!res.ok) throw new Error("Failed to load hosted sites");
      const data = (await res.json()) as { sites: HostedSiteView[] };
      return data.sites;
    },
    enabled: open,
  });

  const del = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/host/${id}`, { method: "DELETE", headers: authHeaders() });
      if (!res.ok) throw new Error("Delete failed");
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["hosted-sites"] });
      toast.success("Site taken down");
    },
    onError: () => toast.error("Could not take the site down"),
  });

  const sites = sitesQuery.data ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] overflow-hidden sm:max-w-2xl">
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: EASE }}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Cloud className="size-4.5 text-primary" aria-hidden />
              Cloud
            </DialogTitle>
            <DialogDescription>
              Everything K K Cloud has deployed for you — real, live URLs anyone can open.
              Ask the agent to &ldquo;publish the site&rdquo; and it lands here.
            </DialogDescription>
          </DialogHeader>
        </motion.div>

        <div className="max-h-[60dvh] space-y-2.5 overflow-y-auto pr-1">
          {sitesQuery.isLoading && (
            <div className="space-y-2 py-2">
              {Array.from({ length: 3 }).map((_, i) => (
                <motion.div
                  key={i}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: [0.35, 1, 0.35] }}
                  transition={{ duration: 1.4, repeat: Infinity, delay: i * 0.15, ease: "easeInOut" }}
                  className="h-16 rounded-xl bg-muted/50"
                />
              ))}
            </div>
          )}

          {sitesQuery.isError && (
            <motion.p
              variants={scaleIn}
              initial="hidden"
              animate="show"
              className="py-4 text-center text-sm text-destructive"
            >
              Could not load your sites.
            </motion.p>
          )}

          {!sitesQuery.isLoading && sites.length === 0 && (
            <motion.div variants={scaleIn} initial="hidden" animate="show" className="py-10 text-center">
              <Globe className="mx-auto size-8 text-muted-foreground/40" aria-hidden />
              <p className="mt-3 text-sm font-medium">Nothing in the cloud yet</p>
              <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted-foreground">
                Build a website in any chat, then ask K K Cloud to publish it — it gets a
                permanent link and shows up here.
              </p>
            </motion.div>
          )}

          {sites.length > 0 && (
            <StaggerList className="space-y-2.5" stagger={0.045}>
              <AnimatePresence initial={false}>
              {sites.map((site) => {
                const statusTone =
                  site.status === "error"
                    ? "red"
                    : site.status === "building" || site.status === "pending"
                      ? "amber"
                      : "green";
                return (
                  <motion.div
                    key={site.id}
                    variants={staggerItem}
                    initial="hidden"
                    exit={{ opacity: 0, scale: 0.94, transition: { duration: 0.2 } }}
                  >
                    <HoverLift className="hover-glow flex items-center gap-3 rounded-xl border bg-card p-3.5">
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                        <Globe className="size-4.5" aria-hidden />
                      </span>
                      <div className="min-w-0 flex-1">
                        <a
                          href={site.vercelUrl ?? site.netlifyUrl ?? site.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="block truncate text-sm font-medium hover:underline"
                        >
                          /s/{site.slug}
                        </a>
                        <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                          <LiveDot tone={statusTone} />
                          <span className="capitalize">
                            {site.status && site.status !== "live" ? site.status : "Live"} · since{" "}
                            {new Date(site.createdAt).toLocaleDateString()}
                          </span>
                          {(site.vercelUrl || site.netlifyUrl) && (
                            <a
                              href={site.vercelUrl ?? site.netlifyUrl ?? site.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="truncate font-medium text-emerald-500 hover:underline"
                            >
                              · {(site.vercelUrl ?? site.netlifyUrl ?? "").replace(/^https:\/\//, "")}
                            </a>
                          )}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8 text-muted-foreground hover:text-foreground"
                          onClick={() => {
                            void navigator.clipboard
                              .writeText(site.vercelUrl ?? site.netlifyUrl ?? `${window.location.origin}${site.url}`)
                              .then(() => toast.success("Link copied"))
                              .catch(() => toast.error("Could not copy the link"));
                          }}
                          aria-label={`Copy link for /s/${site.slug}`}
                        >
                          <Copy className="size-4" aria-hidden />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8 text-muted-foreground hover:text-foreground"
                          onClick={() => window.open(site.vercelUrl ?? site.netlifyUrl ?? site.url, "_blank", "noopener")}
                          aria-label={`Open /s/${site.slug}`}
                        >
                          <ExternalLink className="size-4" aria-hidden />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8 text-muted-foreground hover:text-destructive"
                          onClick={() => del.mutate(site.id)}
                          disabled={del.isPending}
                          aria-label={`Take down /s/${site.slug}`}
                        >
                          {del.isPending ? (
                            <Loader2 className="size-4 animate-spin" aria-hidden />
                          ) : (
                            <Trash2 className="size-4" aria-hidden />
                          )}
                        </Button>
                      </div>
                    </HoverLift>
                  </motion.div>
                );
              })}
              </AnimatePresence>
            </StaggerList>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default CloudView;
