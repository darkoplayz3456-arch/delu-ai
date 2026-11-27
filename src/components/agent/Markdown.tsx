"use client";

import { isValidElement, memo, type ReactNode, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import { Check, Copy, Loader2, Play } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { runCodeAndLog } from "@/lib/store";

const RUN_LANGS = new Set(["javascript", "js", "python", "py"]);

function normalizeLang(lang: string): string {
  const l = lang.toLowerCase();
  if (l === "js") return "javascript";
  if (l === "py") return "python";
  return l;
}

/** Recursively extracts plain text from a React node tree. */
function nodeText(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join("");
  if (isValidElement(node)) {
    return nodeText((node.props as { children?: ReactNode }).children);
  }
  return "";
}

interface PreChildProps {
  className?: string;
  children?: ReactNode;
}

function extractCode(child: ReactNode): { language: string; rawCode: string } | null {
  if (!isValidElement(child)) return null;
  const props = child.props as PreChildProps;
  const className = props?.className ?? "";
  const match = /language-([\w+-]+)/.exec(className);
  return {
    language: match ? match[1] : "",
    rawCode: nodeText(props?.children).replace(/\n$/, ""),
  };
}

function CodeBlock({
  language,
  rawCode,
  children,
}: {
  language: string;
  rawCode: string;
  children: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const [running, setRunning] = useState(false);
  const normalized = normalizeLang(language);
  const canRun = RUN_LANGS.has(normalized);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(rawCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Could not copy to clipboard");
    }
  };

  const run = async () => {
    if (running) return;
    setRunning(true);
    try {
      const result = await runCodeAndLog(
        normalized === "python" ? "python" : "javascript",
        rawCode,
      );
      if (result && !result.ok) {
        toast.error("Code execution failed — see Console for details");
      }
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-[#2e2c29] bg-[#161514]">
      <div className="flex h-9 items-center justify-between border-b border-[#2e2c29] bg-[#1c1b19] pl-3 pr-1.5">
        <span className="font-mono text-xs text-[#a8a49c]">
          {normalized || "code"}
        </span>
        <div className="flex items-center gap-1">
          {canRun && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 gap-1.5 px-2 text-xs text-[#c9c5bc] hover:bg-[#2e2c29] hover:text-[#f5f4ee]"
              onClick={run}
              disabled={running}
              aria-label={`Run ${normalized} code in sandbox`}
            >
              {running ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
              ) : (
                <Play className="size-3.5" aria-hidden />
              )}
              Run
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            className="h-7 gap-1.5 px-2 text-xs text-[#c9c5bc] hover:bg-[#2e2c29] hover:text-[#f5f4ee]"
            onClick={copy}
            aria-label="Copy code"
          >
            {copied ? (
              <Check className="size-3.5" aria-hidden />
            ) : (
              <Copy className="size-3.5" aria-hidden />
            )}
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
      </div>
      <pre className="!m-0 !rounded-none !border-0">{children}</pre>
    </div>
  );
}

const Markdown = memo(function Markdown({ content }: { content: string }) {
  return (
    <div className="md-body">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeHighlight]}
        components={{
          pre: ({ children }) => {
            const extracted = extractCode(children);
            if (extracted) {
              return (
                <CodeBlock
                  language={extracted.language}
                  rawCode={extracted.rawCode}
                >
                  {children}
                </CodeBlock>
              );
            }
            return <pre>{children}</pre>;
          },
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
});

export default Markdown;
