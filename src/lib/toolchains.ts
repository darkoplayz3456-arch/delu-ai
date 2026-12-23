/**
 * Toolchains — the organized registry of everything Physix can DO.
 *
 * Think Z.ai's feature cards (Writing / Data Insight / PPT / Sites) mapped
 * onto our REAL agent tools. Every entry references tool names that actually
 * exist in src/lib/agent.ts — this is a presentation + starter-prompt layer,
 * not a capability lie. The ToolchainsView renders these as cards; clicking a
 * card drops its starter prompt into the composer.
 */

export interface ToolchainInfo {
  id: string;
  name: string;
  tagline: string;
  /** Lucide icon name (mapped in ToolchainsView to keep this file client-safe). */
  icon:
    | "code"
    | "globe"
    | "search"
    | "image"
    | "terminal"
    | "brain"
    | "plug"
    | "users"
    | "laptop"
    | "wand";
  /** Real tool names from src/lib/agent.ts surfaced by this toolchain. */
  tools: string[];
  /** Starter prompt dropped into the composer when the card is clicked. */
  prompt: string;
  /** Minimum plan that can run every tool in the chain end-to-end. */
  plan: "FREE" | "PRO" | "MAX";
}

export const TOOLCHAINS: ToolchainInfo[] = [
  {
    id: "physix-code",
    name: "Physix Code",
    tagline: "Write, run and verify real code in the cloud VM — scripts, apps, full projects.",
    icon: "code",
    tools: ["write_file", "run_shell", "run_javascript", "run_python", "install_packages"],
    prompt:
      "Use Physix Code: plan the build, write the real project files in the workspace, run and verify them in the VM, then hand me the result.",
    plan: "FREE",
  },
  {
    id: "sites",
    name: "Sites & Hosting",
    tagline: "Build web pages and publish them live on an instant public URL — hosting built in.",
    icon: "globe",
    tools: ["publish_website", "dev_server", "write_file"],
    prompt:
      "Build a polished landing page, publish it with publish_website, and give me the live /s/ link.",
    plan: "FREE",
  },
  {
    id: "research",
    name: "Live Research",
    tagline: "Search the real internet, open pages, cross-check sources, deliver cited answers.",
    icon: "search",
    tools: ["web_search", "read_web_page"],
    prompt:
      "Research this topic on the live web: run several searches, read the best sources, and give me a sharp cited report.",
    plan: "FREE",
  },
  {
    id: "media",
    name: "Image & Video Studio",
    tagline: "Generate images, search the web for media, watch YouTube and edit video clips.",
    icon: "image",
    tools: ["generate_image", "search_images", "watch_youtube", "watch_video", "edit_video"],
    prompt:
      "Generate a set of images for my project, then describe how you would edit them into a short clip.",
    plan: "FREE",
  },
  {
    id: "terminal",
    name: "Cloud Terminal",
    tagline: "A persistent Linux VM: shell, package managers, builds, APK/EXE/JAR pipelines.",
    icon: "terminal",
    tools: ["run_shell", "vm_status", "install_packages"],
    prompt: "Show me the VM status, then install the tools needed to build a debug APK.",
    plan: "FREE",
  },
  {
    id: "memory",
    name: "Persistent Memory",
    tagline: "Remembers you between chats — preferences, projects, decisions.",
    icon: "brain",
    tools: ["save_memory", "recall_memories"],
    prompt: "Remember that I prefer TypeScript and Tailwind for everything we build.",
    plan: "FREE",
  },
  {
    id: "mcp",
    name: "MCP Connect",
    tagline: "Plug into external MCP servers — GitHub, filesystems, databases, browsers.",
    icon: "plug",
    tools: ["mcp_connect", "plugin_call"],
    prompt:
      "Connect to the MCP server at <paste-your-mcp-url> and list the tools it exposes.",
    plan: "PRO",
  },
  {
    id: "agents",
    name: "Agent Swarm",
    tagline: "Spawn sub-agents, keep plans on the panel, think before acting.",
    icon: "users",
    tools: ["spawn_agent", "update_plan", "think"],
    prompt:
      "Spawn sub-agents to research, build and test in parallel — keep the plan panel updated as work finishes.",
    plan: "FREE",
  },
  {
    id: "local-pc",
    name: "Local PC Bridge",
    tagline: "Control your own computer through the Physix desktop connector.",
    icon: "laptop",
    tools: ["local_pc"],
    prompt: "Connect to my local PC through the connector and list what you can control.",
    plan: "PRO",
  },
  {
    id: "skills",
    name: "Skill Library",
    tagline: "Reusable playbooks the agent can load and execute on demand.",
    icon: "wand",
    tools: ["use_skill"],
    prompt: "Open the skill library and run the skill that fits this task.",
    plan: "FREE",
  },
];

export const TOOLCHAIN_IDS = new Set(TOOLCHAINS.map((t) => t.id));
