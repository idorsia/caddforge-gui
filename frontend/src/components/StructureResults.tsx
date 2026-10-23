import React, {useState} from 'react';
import {MolecularViewer} from './MolecularViewer';
import {Button} from './WorkbenchUI';
import type {Analysis} from '../lib/types';

/** Static structures use the shared renderer and load only on explicit request. */
export function StructureResults({structures}:{structures:NonNullable<Analysis['structures']>}) {
    const [selected,setSelected]=useState<number|null>(null);
    return <section className="panel" style={{marginBottom:20}}><div className="panel-head"><h3>Recorded structures</h3><div className="flex">{structures.map((item,index)=><Button key={item.url} onClick={()=>setSelected(index)}>View {item.label.toLowerCase()}</Button>)}{selected!==null&&<Button onClick={()=>setSelected(null)}>Close viewer</Button>}</div></div>
        {selected!==null&&structures[selected]&&<MolecularViewer structure={structures[selected]}/>}</section>;
}
