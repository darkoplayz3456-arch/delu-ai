"use client";

import { useState } from "react";
import { ScrollText } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";

const UPDATED = "November 27, 2026";

export function TermsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ScrollText className="size-5 text-primary" aria-hidden />
            Terms &amp; Conditions
          </DialogTitle>
          <DialogDescription>Last updated {UPDATED}</DialogDescription>
        </DialogHeader>
        <ScrollArea className="max-h-[55dvh] pr-3">
          <div className="space-y-3 text-sm text-muted-foreground">
            <section className="space-y-1">
              <h3 className="font-semibold text-foreground">1. The service</h3>
              <p>
                Open Claude (&ldquo;the Service&rdquo;) is an autonomous AI agent web
                application made by Chauhan Muzammil. It plans tasks, researches
                the live internet, writes and executes code in a sandbox,
                packages files, and hosts user-published websites.
              </p>
            </section>
            <section className="space-y-1">
              <h3 className="font-semibold text-foreground">2. Accounts</h3>
              <p>
                Open Claude uses instant device accounts — no email or password is
                collected. Your workspace is tied to this browser; clearing
                site data creates a fresh workspace. One person may maintain
                one account; automating sign-ups or bypassing rate limits is
                prohibited and may result in removal without refund.
              </p>
            </section>
            <section className="space-y-1">
              <h3 className="font-semibold text-foreground">3. Usage &amp; plans</h3>
              <p>
                Open Claude tracks usage (runs, tool calls, tokens) transparently in
                your Usage dashboard — usage never gates your access. Optional
                paid plans (Pro, Max) unlock longer autonomous runs, larger
                sub-agent swarms and more hosting slots. Plan purchases are
                simulated in this preview and have no cash value,
                are non-transferable, and expire with the account. Purchases
                activated through the demo checkout are non-refundable in this
                preview environment.
              </p>
            </section>
            <section className="space-y-1">
              <h3 className="font-semibold text-foreground">4. Acceptable use</h3>
              <p>You agree not to use the Service to:</p>
              <ul className="list-disc pl-5">
                <li>build malware, phishing pages, or attack tools;</li>
                <li>host illegal content, hate speech, or harassment;</li>
                <li>mine cryptocurrency or run abusive workloads;</li>
                <li>scrape or overload third-party sites via the agent;</li>
                <li>impersonate the Service or resell its capacity.</li>
              </ul>
            </section>
            <section className="space-y-1">
              <h3 className="font-semibold text-foreground">5. User content &amp; hosting</h3>
              <p>
                You own what you build. You are responsible for everything you
                publish to Open Claude hosting (/s/ URLs) and must have the rights to
                distribute it. We may suspend any hosted site that violates
                these terms or applicable law.
              </p>
            </section>
            <section className="space-y-1">
              <h3 className="font-semibold text-foreground">6. Sandbox &amp; agent actions</h3>
              <p>
                The agent executes real code in an isolated sandbox on your
                behalf. You are responsible for the instructions you give it.
                Do not direct the agent to process data you are not authorized
                to use.
              </p>
            </section>
            <section className="space-y-1">
              <h3 className="font-semibold text-foreground">7. Privacy &amp; data</h3>
              <p>
                We store your email, hashed password, conversations, uploads
                and workspace files to operate the Service. Network
                fingerprints are used solely for abuse prevention. You can
                delete conversations at any time; account deletion requests can
                be sent to the maker.
              </p>
            </section>
            <section className="space-y-1">
              <h3 className="font-semibold text-foreground">8. Availability &amp; liability</h3>
              <p>
                The Service is provided &ldquo;as is&rdquo; without warranties.
                Agent output may contain errors — verify anything important. To
                the maximum extent permitted by law, the maker is not liable
                for indirect or consequential damages arising from use of the
                Service.
              </p>
            </section>
            <section className="space-y-1">
              <h3 className="font-semibold text-foreground">9. Changes</h3>
              <p>
                These terms may change; material updates will be announced in
                the app. Continuing to use the Service after changes means you
                accept the updated terms.
              </p>
            </section>
            <p className="pt-2 text-xs">
              Open Claude — a PhysiX company by Chauhan Muzammil. Questions? Reach out in-app.
            </p>
          </div>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
