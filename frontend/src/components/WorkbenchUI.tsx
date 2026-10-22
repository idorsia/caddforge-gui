import React, { useEffect, useRef } from 'react';
import { Icon } from './Icon';
export function Button({ children, icon, kind = '', className = '', ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & {
    icon?: string;
    kind?: string;
}) { return <button type="button" className={`btn ${kind} ${className}`} {...props}>{icon && <Icon name={icon}/>} {children}</button>; }
export function IconButton({ icon, label, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & {
    icon: string;
    label: string;
}) { return <button type="button" className="icon-btn" title={label} aria-label={label} {...props}><Icon name={icon}/></button>; }
export function Badge({ status }: {
    status: string;
}) { return <span className={`badge ${status.toLowerCase()}`}>{status[0] + status.slice(1).toLowerCase()}</span>; }
export function Notice({ children, tone = '' }: {
    children: React.ReactNode;
    tone?: string;
}) { return <div className={`notice ${tone}`} role={tone === 'error' ? 'alert' : 'status'}><Icon name={tone === 'error' ? 'error' : 'info'}/><span>{children}</span></div>; }
export function Heading({ title, subtitle, children }: {
    title: string;
    subtitle?: string;
    children?: React.ReactNode;
}) { return <div className="page-heading"><div><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div><div className="heading-tools">{children}</div></div>; }
export function ToolMark({ icon, color = '' }: {
    icon: string;
    color?: string;
}) { return <span className={`tool-mark ${color}`}><Icon name={icon}/></span>; }
export function Empty({ title, children }: {
    title: string;
    children: React.ReactNode;
}) { return <div className="panel empty-state"><Icon name="layers"/><h2>{title}</h2><div className="muted">{children}</div></div>; }
export function Modal({ title, children, onClose, actions, className = '' }: {
    className?: string;
    title: string;
    children: React.ReactNode;
    onClose: () => void;
    actions?: React.ReactNode;
}) {
    const ref = useRef<HTMLDivElement>(null), closeRef = useRef(onClose);
    closeRef.current = onClose;
    useEffect(() => { const previous = document.activeElement as HTMLElement | null; const old = document.body.style.overflow; document.body.style.overflow = 'hidden'; ref.current?.querySelector<HTMLElement>('button,input,select,a')?.focus(); const key = (e: KeyboardEvent) => { if (e.key === 'Escape') {
        e.preventDefault();
        closeRef.current();
    } if (e.key === 'Tab') {
        const nodes = ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input,select,a,[tabindex="0"]');
        if (!nodes?.length)
            return;
        const first = nodes[0], last = nodes[nodes.length - 1];
        if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
        }
        else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
        }
    } }; document.addEventListener('keydown', key); return () => { document.removeEventListener('keydown', key); document.body.style.overflow = old; previous?.isConnected && previous.focus(); }; }, []);
    return <div className="modal-backdrop" onClick={e => { if (e.target === e.currentTarget)
        onClose(); }}><div className={['modal', className].filter(Boolean).join(' ')} ref={ref} role="dialog" aria-modal="true" aria-label={title}><div className="modal-head"><h2>{title}</h2><IconButton icon="close" label="Close dialog" onClick={onClose}/></div><div className="modal-body">{children}</div>{actions && <div className="modal-foot">{actions}</div>}</div></div>;
}
export function downloadFile(name: string, contents: string, type = 'text/plain') { const url = URL.createObjectURL(new Blob([contents], { type })); const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
export function relativeTime(value?: string | null) { if (!value)
    return '—'; const milliseconds = Date.now() - new Date(value).getTime(); if (!Number.isFinite(milliseconds))
    return '—'; const minutes = Math.max(0, Math.floor(milliseconds / 60000)); return minutes < 1 ? 'Just now' : minutes < 60 ? `${minutes} min ago` : minutes < 1440 ? `${Math.floor(minutes / 60)} h ago` : new Date(value).toLocaleDateString(); }
export function elapsed(start?: string | null, end?: string | null) { if (!start)
    return '—'; const ms = new Date(end || Date.now()).getTime() - new Date(start).getTime(); if (!Number.isFinite(ms))
    return '—'; const min = Math.max(0, Math.floor(ms / 60000)); return min < 1 ? '<1 min' : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`; }
