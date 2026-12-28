import { apiGet } from "./api";
import type { ToolCard } from "./types";

export type NavItem = {
  path: string;
  label: string;
  module?: string;
  export?: string;
  icon?: string | null;
  order?: number;
  remote_entry?: string | null;
  show_in_workspace?: boolean;
  catalog_groups?: Record<string, {summary?: string; featured?: string[]}>;
};

export type ExtensionManifest = {
  plugin_id: string;
  display_name: string;
  api_version: string;
  ui_compat_version: string;
  remote_entry?: string | null;
  remote_modules: Array<{ module: string; export: string }>;
  nav_items: NavItem[];
};

const UI_COMPAT_VERSION = "1";
const API_VERSION = "v1";

// Only the owner of an exposed section may opt into a native catalog tab.
const reserved = new Set(["overview", "dashboard", "jobs", "tools", "new", "settings", "api", "static"]);

export function catalogTabs(extensions: ExtensionManifest[], tools: ToolCard[]): NavItem[] {
  const sections = new Set(tools.map(tool => tool.tool_id.split("/")[0]));
  const tabs = new Map<string, NavItem>();
  for (const ext of extensions) {
    const id = ext.plugin_id;
    if (ext.remote_entry || !sections.has(id) || reserved.has(id) || !/^[a-z][a-z0-9_-]*$/.test(id)) continue;
    const item = ext.nav_items.find(nav => nav.module === "catalog" && nav.path === "/" + id && nav.label.trim());
    if (item) tabs.set(item.path, item);
  }
  return [...tabs.values()].sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || a.path.localeCompare(b.path));
}

/** Only the owning section can move a tool into its More tools list. */
export function secondaryTools(tools: ToolCard[], tabs: NavItem[]): Set<string> {
  const result = new Set<string>();
  for (const tab of tabs) {
    const prefix = tab.path.slice(1) + "/";
    for (const tool of tools) {
      const featured = tab.catalog_groups?.[tool.category]?.featured;
      if (featured && tool.tool_id.startsWith(prefix) && !featured.includes(tool.tool_id)) {
        result.add(tool.tool_id);
      }
    }
  }
  return result;
}

/** Keep new tools reachable even if the plugin omitted a category from its layout. */
export function catalogCategories(tools: ToolCard[], tab?: NavItem): string[] {
  if (!tab?.catalog_groups) return [];
  const categories = new Set(tools.filter(t => t.tool_id.startsWith(tab.path.slice(1) + "/")).map(t => t.category));
  const declared = Object.keys(tab.catalog_groups).filter(name => categories.has(name));
  return [...new Set([...declared, ...categories])];
}

/** Section catalogs get local shortcuts. Preserve other tools' Quick Start slots elsewhere. */
export function catalogShortcuts(tools: ToolCard[], tabs: NavItem[], active?: NavItem, category?: string): ToolCard[] {
  if (active) return tools.filter(tool => tool.tool_id.startsWith(active.path.slice(1) + "/")
    && (!category || tool.category === category));
  if (!tabs.length) return tools;
  const sections = new Set(tabs.map(tab => tab.path.slice(1)));
  const standard: ToolCard[] = [], dedicated: ToolCard[] = [];
  for (const tool of tools) {
    (sections.has(tool.tool_id.split("/")[0]) ? dedicated : standard).push(tool);
  }
  return [...standard, ...dedicated];
}

export async function fetchExtensions(): Promise<ExtensionManifest[]> {
  try {
    const data = await apiGet<{ items: ExtensionManifest[] }>("/api/v1/gui/extensions");
    return (data.items as ExtensionManifest[]).filter(
      (ext) => ext.ui_compat_version === UI_COMPAT_VERSION && ext.api_version === API_VERSION
    );
  } catch {
    return [];
  }
}

export async function loadRemoteModule(url: string, exportName: string) {
  const module = await import(/* @vite-ignore */ url);
  return module[exportName] ?? module.default;
}
