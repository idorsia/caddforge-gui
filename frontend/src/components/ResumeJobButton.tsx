import React, {useEffect, useRef, useState} from 'react';
import {apiGet, apiPost, JobDetail} from '../lib/api';
import {createIntentId} from '../lib/ids';
import {Button, Modal, Notice} from './WorkbenchUI';

type Plan = {tasks_total:number; task_offset:number; eligible:boolean; fingerprint:string; blockers:string[]; compute:Record<string,unknown>;
    tasks:{job_id:string;label:string;action:string;checkpoint?:string;advancement?:string;warnings:string[];blockers:string[]}[]};
export function ResumeJobButton({job, onResumed}: {job:JobDetail; onResumed:()=>void}) {
    const [open,setOpen] = useState(false), [plan,setPlan] = useState<Plan|null>(null), [error,setError] = useState(''), [busy,setBusy] = useState(false);
    const [taskOffset,setTaskOffset]=useState(0);
    const intent = useRef(createIntentId());
    const url = `/api/v1/jobs/${encodeURIComponent(job.job_id)}`;
    useEffect(()=>{
        if (!open) return;
        const controller = new AbortController();
        setError('');setPlan(null);
        void apiGet<Plan>(`${url}/resume-plan?limit=50&offset=${taskOffset}`, {signal:controller.signal}).then(value=>{
            if(controller.signal.aborted)return;
            setPlan(value);
            const key=`caddforge:resume:${url}:${value.fingerprint}`;
            try {intent.current=sessionStorage.getItem(key)||createIntentId();sessionStorage.setItem(key,intent.current);} catch {intent.current=createIntentId();}
        }).catch(e=>{if(!controller.signal.aborted)setError(e.message)});
        return ()=>controller.abort();
    },[open,url,taskOffset]);
    if (!job.resumable || job.metadata?.parent_job_id || !['FAILED','CANCELLED'].includes(job.status)) return null;
    const resume = async()=>{
        if(!plan)return;setBusy(true);setError('');
        try {await apiPost(`${url}/resume`, {body:JSON.stringify({idempotency_key:intent.current,fingerprint:plan.fingerprint})});setOpen(false);onResumed();}
        catch(e){setError(e instanceof Error?e.message:'Unable to resume. Reconcile status before retrying an uncertain submission.');}
        finally{setBusy(false);}
    };
    return <><Button icon="play" onClick={()=>{setTaskOffset(0);setOpen(true)}}>Resume workflow</Button>{open&&<Modal title="Review checkpoint resume" onClose={()=>{if(!busy)setOpen(false)}} actions={<><Button disabled={busy} onClick={()=>setOpen(false)}>Close</Button><Button kind="primary" disabled={busy||!plan?.eligible} onClick={()=>void resume()}>{busy?'Submitting…':'Resume workflow'}</Button></>}>
        <p>Continue the existing workflow, preserving completed tasks and earlier attempts. Scientific settings and original compute resources are retained.</p>
        {error&&<Notice tone="error">{error}</Notice>}
        {!plan&&!error&&<p>Inspecting recorded checkpoints and backend stop evidence…</p>}
        {plan&&<>{plan.blockers.map((b,i)=><Notice tone="error" key={i}>{b}</Notice>)}
            <div className="table-scroll"><table className="data-table"><thead><tr><th>Task</th><th>Recovery action</th><th>Recorded advancement</th></tr></thead><tbody>{plan.tasks.map(t=><tr key={`${t.job_id}:${t.label}:${t.action}`}><td>{t.label}</td><td>{t.action}{t.warnings.map((w,i)=><p className="muted small" key={i}>{w}</p>)}</td><td>{t.advancement||'—'}{t.checkpoint&&<p className="artifact-path">{t.checkpoint}</p>}</td></tr>)}</tbody></table></div><div className="flex"><span>Tasks {plan.task_offset+1}–{plan.task_offset+plan.tasks.length} of {plan.tasks_total}</span><Button disabled={busy||taskOffset===0} onClick={()=>setTaskOffset(v=>Math.max(0,v-50))}>Previous tasks</Button><Button disabled={busy||taskOffset+50>=plan.tasks_total} onClick={()=>setTaskOffset(v=>v+50)}>More tasks</Button></div>
            <details className="advanced"><summary>Original compute settings (read-only)</summary><pre className="code">{JSON.stringify(plan.compute,null,2)}</pre></details>
            <Notice>Checkpoint integrity and native engine/platform compatibility are verified by the worker before loading. No scientific fallback is performed.</Notice>
        </>}
    </Modal>}</>;
}
