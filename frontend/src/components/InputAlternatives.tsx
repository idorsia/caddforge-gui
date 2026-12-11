import React from 'react';
import type {ConfigData, FieldError, Schema, ToolDescriptor} from '../lib/types';
import {AdvancedFields} from './SchemaForm';
import {Notice} from './WorkbenchUI';

type Choice = NonNullable<ToolDescriptor['input_choices']>[number];
export function selectedInputAlternative(choice: Choice, config: ConfigData): number {
    const present = choice.alternatives.flatMap((alternative, index) => {
        const value = config[alternative.fields[0]];
        return (Array.isArray(value) ? value.length > 0 : Boolean(value)) ? [index] : [];
    });
    if (present.length > 1) return -1;
    const saved = (config.__gui_input_choices as Record<string, {selected:number}> | undefined)?.[choice.id];
    return present[0] ?? saved?.selected ?? 0;
}
export function chooseInputAlternative(choice: Choice, config: ConfigData, index: number): ConfigData {
    const state = {...(config.__gui_input_choices as Record<string, {selected:number; values: Record<string,ConfigData>}> || {})};
    const previous = state[choice.id] || {selected: selectedInputAlternative(choice, config), values:{}};
    const values = {...previous.values};
    choice.alternatives.forEach((alternative, i) => {
        const active = Object.fromEntries(alternative.fields.filter(k => config[k] !== undefined).map(k => [k,config[k]]));
        if (Object.keys(active).length) values[String(i)] = {...values[String(i)], ...active};
    });
    const patch = Object.fromEntries(choice.alternatives.flatMap(a => a.fields).map(k => [k,undefined]));
    state[choice.id] = {selected:index, values};
    return {...patch, ...values[String(index)], __gui_input_choices:state};
}
export function InputAlternatives({choice, config, onChange, renderFields, properties, errors = []}: {
    choice: Choice; config: ConfigData; onChange:(patch:ConfigData)=>void; renderFields:(keys:string[])=>React.ReactNode;
    properties?: Record<string, Schema>;
    errors?: FieldError[];
}) {
    const selected = selectedInputAlternative(choice, config);
    const fields = choice.alternatives[selected]?.fields || [];
    const advanced = fields.filter(key => properties?.[key]?.['x-advanced']);
    return <section className="field full input-alternative"><h3>{choice.title}</h3>
        <div className="backend-cards" role="group" aria-label={choice.title}>
            {choice.alternatives.map((alternative,i) => <button key={alternative.title} type="button" className={`backend-card ${selected === i ? 'active' : ''}`} aria-pressed={selected === i} onClick={()=>onChange(chooseInputAlternative(choice,config,i))}>{alternative.title}</button>)}
        </div>
        {selected < 0 ? <Notice tone="error">Conflicting input alternatives were imported. Explicitly select the intended system before continuing.</Notice> : <>
            {choice.alternatives[selected].description && <p className="muted">{choice.alternatives[selected].description}</p>}
            <div className="fields">{renderFields(fields.filter(key => !advanced.includes(key)))}
                {advanced.length > 0 && <AdvancedFields label="Advanced options" hasError={errors.some(error => advanced.includes(String(error.loc[0])))}>{renderFields(advanced)}</AdvancedFields>}
            </div>
        </>}
    </section>;
}
