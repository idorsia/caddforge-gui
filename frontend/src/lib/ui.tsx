import React from "react";

export const Card: React.FC<{ title?: string; children: React.ReactNode }> = ({
  title,
  children,
}) => (
  <div className="card">
    {title && <h3>{title}</h3>}
    {children}
  </div>
);

export const SectionHeader: React.FC<{ title: string; subtitle?: string }> = ({
  title,
  subtitle,
}) => (
  <header className="page-header">
    <h1>{title}</h1>
    {subtitle && <p>{subtitle}</p>}
  </header>
);
