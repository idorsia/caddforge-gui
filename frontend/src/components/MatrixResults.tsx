import React, {useState} from 'react';
import {downloadArtifact} from '../lib/api';
import type {MatrixPreview} from '../lib/types';
import {Button, Notice} from './WorkbenchUI';

/** Shared bounded heatmaps: inspect recorded cells without browser-side science. */
export function MatrixResults({matrices,onPage}:{matrices:MatrixPreview[];onPage:(row:number,column:number)=>void}) {
    const [error,setError]=useState(''),[inspected,setInspected]=useState('Focus or hover a cell to inspect its recorded value.');
    return <>{matrices.map((matrix,index)=>{
        const row=matrix.row_offset||0,column=matrix.column_offset||0;
        const values=matrix.values.flat().filter((v):v is number=>v!==null);
        const low=Math.min(...values),high=Math.max(...values);
        return <section key={index} className="panel" style={{marginBottom:20}}><div className="panel-head"><h3>{matrix.label}</h3><Button kind="sm" onClick={()=>void downloadArtifact(matrix.csv,`${matrix.label}.csv`).catch(e=>setError(e.message))}>Download complete CSV</Button></div>
            <div className="panel-body"><p className="muted small">Rows {row}–{row+matrix.rows.length-1}, columns {column}–{column+matrix.columns.length-1} · zero-based state indices. Hover or focus a cell for its exact recorded value. Colours scale to the visible tile.{matrix.adjacent_states && " Outlined cells connect adjacent λ states."}</p>
                <p className="small">{inspected}</p><div className="table-scroll"><table className="data-table matrix-table" onKeyDown={event=>{
                    const deltas:Record<string,[number,number]>={ArrowLeft:[0,-1],ArrowRight:[0,1],ArrowUp:[-1,0],ArrowDown:[1,0]};
                    const delta=deltas[event.key],cell=event.target as HTMLTableCellElement;
                    if(!delta||cell.dataset.row===undefined)return;
                    const target=event.currentTarget.querySelector<HTMLTableCellElement>(`td[data-row="${Number(cell.dataset.row)+delta[0]}"][data-column="${Number(cell.dataset.column)+delta[1]}"]`);
                    if(target){event.preventDefault();cell.tabIndex=-1;target.tabIndex=0;target.focus();}
                }}><thead><tr><th>State</th>{matrix.columns.map(c=><th key={c}>{c}</th>)}</tr></thead><tbody>{matrix.values.map((values,i)=><tr key={i}><th>{matrix.rows[i]}</th>{values.map((value,j)=>{const adjacent=matrix.adjacent_states && Math.abs(row+i-column-j)===1; const label=`Row ${matrix.rows[i]}, column ${matrix.columns[j]}${adjacent?' (adjacent states)':''}: ${value===null?'Unavailable':String(value)}`;return <td key={j} title={label} data-row={i} data-column={j} tabIndex={i===0&&j===0?0:-1} onFocus={()=>setInspected(label)} onMouseEnter={()=>setInspected(label)} aria-label={label} style={{minWidth:28,padding:4,boxShadow:adjacent?"inset 0 0 0 1.5px var(--accent)":undefined,background:value===null?'transparent':`rgba(69, 166, 156, ${0.1+0.8*(high===low?1:(value-low)/(high-low))})`,fontSize:10}}>{value===null?'—':value.toPrecision(2)}</td>})}</tr>)}</tbody></table></div>
                <div className="flex"><Button kind="sm" disabled={!row} onClick={()=>onPage(Math.max(0,row-64),column)}>Previous rows</Button><Button kind="sm" disabled={row+64>=(matrix.total_rows||0)} onClick={()=>onPage(row+64,column)}>More rows</Button><Button kind="sm" disabled={!column} onClick={()=>onPage(row,Math.max(0,column-64))}>Previous columns</Button><Button kind="sm" disabled={column+64>=(matrix.total_columns||0)} onClick={()=>onPage(row,column+64)}>More columns</Button></div>
            </div>{error&&<Notice tone="error">{error}</Notice>}</section>;
    })}</>;
}
