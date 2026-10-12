import React, { useEffect, useMemo, useRef, useState } from "react";
import { DashboardPage } from "./pages/DashboardPage";
import { JobsPage } from "./pages/JobsPage";
import { JobDetailPage } from "./pages/JobDetailPage";
import { apiGet, apiPost, subscribeToLogs, subscribeToJobStatus } from "./lib/api";
import { ExtensionManifest, fetchExtensions, NavItem } from "./lib/extensions";
import { TopBar } from "./components/TopBar";

const BASE_PATH = (window as any).__BASE_PATH__ ?? "";
const THEME_KEY = "caddforge-theme";

const stripBase = (path: string) =>
  BASE_PATH && path.startsWith(BASE_PATH) ? path.slice(BASE_PATH.length) || "/" : path;

const withBase = (path: string) => `${BASE_PATH}${path}`;

const loadTheme = (): "light" | "dark" => {
  try {
    const saved = window.localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark") {
      return saved;
    }
  } catch {
    return "light";
  }
  return "light";
};

const applyTheme = (theme: "light" | "dark") => {
  document.documentElement.setAttribute("data-theme", theme);
  try {
    window.localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Ignore storage failures in restricted browser contexts.
  }
};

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

const ExtensionHost: React.FC<{
  routePath: string;
  manifests: ExtensionManifest[];
}> = ({ routePath, manifests }) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const manifest = manifests.find((candidate) =>
      candidate.nav_items.some((item) => item.path === routePath)
    );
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
      } catch (loadError) {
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

  return (
    <div className="extension-route">
      <div className="extension-host" ref={hostRef} />
      {error && (
        <div className="empty-state">
          <h2>Extension</h2>
          <p>{error}</p>
        </div>
      )}
    </div>
  );
};

type Route =
  | { name: "dashboard" }
  | { name: "jobs" }
  | { name: "job"; jobId: string }
  | { name: "ext"; path: string };

const parseRoute = (): Route => {
  const path = stripBase(window.location.pathname);
  if (path.startsWith("/jobs/")) {
    return { name: "job", jobId: path.replace("/jobs/", "") };
  }
  if (path === "/jobs") {
    return { name: "jobs" };
  }
  if (path === "/dashboard" || path === "/") {
    return { name: "dashboard" };
  }
  return { name: "ext", path };
};

export const App: React.FC = () => {
  const [route, setRoute] = useState<Route>(() => parseRoute());
  const [manifests, setManifests] = useState<ExtensionManifest[]>([]);
  const [extensions, setExtensions] = useState<NavItem[]>([]);
  const [theme, setTheme] = useState<"light" | "dark">(() => loadTheme());

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    (window as any).CADDForge = {
      apiGet,
      apiPost,
      subscribeToJobs: subscribeToJobStatus,
      subscribeToLogs,
      ui: {
        createCard: createLegacyCard,
      },
    };
  }, []);

  useEffect(() => {
    const onPop = () => setRoute(parseRoute());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    fetchExtensions()
      .then((manifests) => {
        setManifests(manifests);
        const nav = manifests.flatMap((ext) =>
          ext.nav_items.map((item) => ({
            ...item,
            remote_entry: ext.remote_entry,
          }))
        );
        setExtensions(nav);
      })
      .catch(() => {
        setManifests([]);
        setExtensions([]);
      });
  }, []);

  const navItems = useMemo(
    () =>
      [
        ...extensions,
        { path: "/dashboard", label: "Dashboard", order: 100 },
        { path: "/jobs", label: "Jobs", order: 100 },
      ].sort(
        (left, right) =>
          (left.order ?? 100) - (right.order ?? 100) || left.label.localeCompare(right.label)
      ),
    [extensions]
  );

  const navigate = (path: string) => {
    window.history.pushState({}, "", withBase(path));
    setRoute(parseRoute());
  };

  return (
    <div className="app-shell">
      <TopBar
        navItems={navItems}
        onNavigate={navigate}
        theme={theme}
        onToggleTheme={() => setTheme((current) => (current === "dark" ? "light" : "dark"))}
      />
      <main className="app-main">
        {route.name === "dashboard" && (
          <DashboardPage
            onNavigate={navigate}
            launchpadItems={navItems.filter((item) => item.path !== "/dashboard" && item.path !== "/jobs")}
          />
        )}
        {route.name === "jobs" && <JobsPage onSelectJob={(id) => navigate(`/jobs/${id}`)} />}
        {route.name === "job" && <JobDetailPage jobId={route.jobId} onSelectJob={(id) => navigate(`/jobs/${id}`)} />}
        {route.name === "ext" && <ExtensionHost routePath={route.path} manifests={manifests} />}
      </main>
    </div>
  );
};
