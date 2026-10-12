import { apiGet } from "./api";

export type NavItem = {
  path: string;
  label: string;
  module?: string;
  export?: string;
  icon?: string | null;
  order?: number;
  remote_entry?: string | null;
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
