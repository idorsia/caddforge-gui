import React from "react";

type NavItem = { path: string; label: string };

export const TopBar: React.FC<{
  navItems: NavItem[];
  onNavigate: (path: string) => void;
  theme: "light" | "dark";
  onToggleTheme: () => void;
}> = ({ navItems, onNavigate, theme, onToggleTheme }) => {
  return (
    <header className="top-bar">
      <div className="brand" onClick={() => onNavigate("/dashboard")}>
        <div className="brand-mark">CF</div>
        <div>
          <div className="brand-title">CADDForge</div>
          <div className="brand-sub">Workflow GUI</div>
        </div>
      </div>
      <div className="top-actions">
        <nav className="nav-links">
          {navItems.map((item) => (
            <button key={item.path} onClick={() => onNavigate(item.path)}>
              {item.label}
            </button>
          ))}
        </nav>
        <button className="theme-toggle" onClick={() => onToggleTheme()}>
          {theme === "dark" ? "Light Mode" : "Dark Mode"}
        </button>
      </div>
    </header>
  );
};
