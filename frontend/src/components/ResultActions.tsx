import React, {useState} from 'react';
import {Button} from './WorkbenchUI';

/** Keep a growing set of compatible downstream tools compact. */
export function ResultActions({actions,busy,onAction}:{actions:{id:string;title:string}[];busy:boolean;onAction:(id:string)=>void}) {
    const [selected,setSelected]=useState('');
    if(actions.length<=3)return <>{actions.map(action=><Button key={action.id} kind="primary" disabled={busy} onClick={()=>onAction(action.id)}>{action.title}</Button>)}</>;
    return <div className="flex"><select aria-label="Continue with a compatible tool" value={selected} disabled={busy} onChange={e=>setSelected(e.target.value)}><option value="">Choose a tool…</option>{actions.map(action=><option key={action.id} value={action.id}>{action.title}</option>)}</select><Button kind="primary" disabled={busy||!actions.some(a=>a.id===selected)} onClick={()=>onAction(selected)}>Prepare setup</Button></div>;
}
