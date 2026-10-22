import "../legacy.css";
import React, { useEffect, useRef, useState } from "react";
import type { ExtensionManifest } from "../lib/extensions";
const createLegacyCard = (title?: string, children: HTMLElement[] = []) => {
    const card = document.createElement("div");
    card.className = "card";
    if (title) {
        const heading = document.createElement("h3");
        heading.textContent = title;
        card.appendChild(heading);
    }
    children.forEach((child) => card.appendChild(child));
    return card;
};
export const ExtensionHost: React.FC<{
    routePath: string;
    manifests: ExtensionManifest[];
}> = ({ routePath, manifests }) => {
    const hostRef = useRef<HTMLDivElement | null>(null);
    const [error, setError] = useState<string | null>(null);
    useEffect(() => {
        const manifest = manifests.find((candidate) => candidate.nav_items.some((item) => item.path === routePath));
        const navItem = manifest?.nav_items.find((item) => item.path === routePath);
        const host = hostRef.current;
        if (!host || !manifest || !navItem || !manifest.remote_entry || !navItem.module) {
            setError("No built-in page matches this route.");
            return;
        }
        let disposed = false;
        let cleanup: (() => void) | undefined;
        host.replaceChildren(document.createTextNode("Loading extension..."));
        setError(null);
        const load = async () => {
            try {
                const loadedModule = await import(/* @vite-ignore */ manifest.remote_entry!);
                if (disposed) {
                    return;
                }
                const exported = loadedModule[navItem.module || navItem.export || "default"] ?? loadedModule.default;
                if (typeof exported === "function") {
                    const content = exported((window as any).CADDForge);
                    const resolved = content && typeof content.then === "function" ? await content : content;
                    if (disposed) {
                        return;
                    }
                    if (resolved instanceof HTMLElement) {
                        host.replaceChildren(resolved);
                        return;
                    }
                    if (React.isValidElement(resolved)) {
                        setError("This extension returned a React element, which is not supported by the legacy loader.");
                        host.replaceChildren();
                        return;
                    }
                    host.replaceChildren(document.createTextNode("Extension loaded."));
                    return;
                }
                if (exported && typeof exported.mount === "function") {
                    const maybeCleanup = await exported.mount(host, (window as any).CADDForge);
                    if (typeof maybeCleanup === "function") {
                        cleanup = maybeCleanup;
                    }
                    return;
                }
                host.replaceChildren(document.createTextNode("Extension loaded."));
            }
            catch (loadError) {
                const message = loadError instanceof Error ? loadError.message : String(loadError);
                host.replaceChildren();
                setError(`Failed to load extension: ${message}`);
            }
        };
        void load();
        return () => {
            disposed = true;
            if (typeof cleanup === "function") {
                cleanup();
            }
        };
    }, [manifests, routePath]);
    return (<div className="extension-route">
      <div className="extension-host" ref={hostRef}/>
      {error && (<div className="empty-state">
          <h2>Extension</h2>
          <p>{error}</p>
        </div>)}
    </div>);
};
export { createLegacyCard };
