import type {ConfigData} from './types';

export function computeProfiles(): {name:string;config:ConfigData}[] {
    let saved:{name:string;config:ConfigData}[]=[];
    try {const value=JSON.parse(localStorage.getItem('caddforge:compute-profiles')||'[]');if(Array.isArray(value))saved=value;} catch {}
    return [
        {name:'gpu',config:{backend:'slurm',slurm_cpus_per_task:8,slurm_time:'02:00:00',sbatch_options:['--gres=gpu:1','--mem=32G']}},
        {name:'cpu',config:{backend:'slurm',slurm_cpus_per_task:16,slurm_time:'04:00:00',sbatch_options:['--mem=64G']}},
        ...saved.filter(p=>p&&typeof p.name==='string'&&p.config&&typeof p.config==='object'),
    ];
}
